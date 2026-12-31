import type { CommandBatch, PosState } from "../domain/journal.ts";
import { applyBatch, replay } from "../domain/journal.ts";
import type { ServerBatch } from "../domain/sync.ts";

export type BatchListener = (batch: CommandBatch, position: number) => void;

export type Receipt = {
  serverSeq: number;
  commandId: string;
  batch: CommandBatch | null;
};

export interface JournalStorage {
  load(): Promise<CommandBatch[]>;
  count(): Promise<number>;
  append(batch: CommandBatch): Promise<void>;
  subscribe(listener: BatchListener): () => void;
  exclusive<T>(task: () => Promise<T>): Promise<T>;
  acknowledge(commandId: string): Promise<void>;
  acknowledgedAmong(commandIds: readonly string[]): Promise<string[]>;
  sendInTurn(task: () => Promise<void>): Promise<void>;
  storeReceived(received: readonly ServerBatch[]): Promise<void>;
  receiptsAfter(serverSeq: number): Promise<Receipt[]>;
  lastReceived(): Promise<number>;
  subscribeToReceived(listener: () => void): () => void;
}

export class StorageWriteError extends Error {
  constructor(cause: unknown) {
    super("The operation could not be saved on this device", { cause });
    this.name = "StorageWriteError";
  }
}

export class StoreOutOfSyncError extends Error {
  constructor() {
    super("The store must be reloaded before another operation can be saved");
    this.name = "StoreOutOfSyncError";
  }
}

export function createMemoryStorage(
  initial: readonly CommandBatch[] = [],
): JournalStorage {
  const batches = structuredClone([...initial]);
  const listeners = new Set<BatchListener>();
  const acknowledged = new Set<string>();
  let queue = Promise.resolve();
  let sending = false;
  return {
    exclusive<T>(task: () => Promise<T>): Promise<T> {
      const result = queue.then(task);
      queue = result.then(
        () => {},
        () => {},
      );
      return result;
    },
    acknowledge: async (commandId) => {
      acknowledged.add(commandId);
    },
    acknowledgedAmong: async (commandIds) =>
      commandIds.filter((commandId) => acknowledged.has(commandId)),
    sendInTurn: async (task) => {
      if (sending) return;
      sending = true;
      try {
        await task();
      } finally {
        sending = false;
      }
    },
    storeReceived: async () => {
      throw new Error("not implemented");
    },
    receiptsAfter: async () => [],
    lastReceived: async () => 0,
    subscribeToReceived: () => () => {},
    load: async () => structuredClone(batches),
    count: async () => batches.length,
    append: async (batch) => {
      if (batches.some((stored) => stored.commandId === batch.commandId))
        return;
      const snapshot = structuredClone(batch);
      const position = batches.push(snapshot) - 1;
      for (const listener of listeners) {
        listener(structuredClone(snapshot), position);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

function isKnown(state: PosState, { commandId }: CommandBatch): boolean {
  return Object.hasOwn(state.applied, commandId);
}

type HeardBatch = { batch: CommandBatch; position: number };

export class PosStore {
  private readonly listeners = new Set<() => void>();
  private batches: CommandBatch[] = [];
  private readonly acknowledged = new Set<string>();
  private state: PosState = replay([]);
  private problem: Error | null = null;
  private recovery: Promise<void> | null = null;
  private buffered: HeardBatch[] = [];
  private unsubscribeStorage: () => void = () => {};

  private constructor(private readonly storage: JournalStorage) {}

  static async open(storage: JournalStorage): Promise<PosStore> {
    const store = new PosStore(storage);
    const buffer: HeardBatch[] = [];
    let loaded = false;
    store.unsubscribeStorage = storage.subscribe((batch, position) => {
      const heard = { batch: structuredClone(batch), position };
      if (!loaded) buffer.push(heard);
      else store.hear(heard);
    });
    try {
      const batches = await storage.load();
      store.state = replay(batches);
      store.batches = store.uniqueBatches(batches);
      loaded = true;
      for (const heard of buffer) store.hear(heard);
      await store.recovered();
      await store.hearAcknowledged(store.batches);
      return store;
    } catch (error) {
      store.close();
      throw error;
    }
  }

  getState(): PosState {
    return this.state;
  }

  getProblem(): Error | null {
    return this.problem;
  }

  pendingBatches(): CommandBatch[] {
    return structuredClone(this.unconfirmed());
  }

  hasPending(): boolean {
    return this.unconfirmed().length > 0;
  }

  async acknowledge(commandId: string): Promise<void> {
    await this.storage.acknowledge(commandId);
    this.acknowledged.add(commandId);
  }

  sendInTurn(task: () => Promise<void>): Promise<void> {
    return this.storage.sendInTurn(task);
  }

  async unsentBatches(): Promise<CommandBatch[]> {
    const known = structuredClone(this.unconfirmed());
    await this.hearAcknowledged(known);
    return known.filter(({ commandId }) => !this.acknowledged.has(commandId));
  }

  async commit(batch: CommandBatch): Promise<void> {
    await this.run(() => batch);
  }

  receivedUpTo(): number {
    throw new Error("not implemented");
  }

  async receive(received: readonly ServerBatch[]): Promise<void> {
    throw new Error(`not implemented: ${received.length}`);
  }

  refresh(): Promise<PosState> {
    return this.storage.exclusive(() => this.catchUp());
  }

  run(decide: (state: PosState) => CommandBatch | null): Promise<PosState> {
    return this.storage.exclusive(async () => {
      await this.catchUp();
      const decision = decide(this.state);
      if (decision === null) return this.state;
      const snapshot = structuredClone(decision);
      const before = this.state;
      const candidate = applyBatch(before, snapshot);
      if (candidate === before) return this.state;
      try {
        await this.storage.append(snapshot);
      } catch (cause) {
        throw new StorageWriteError(cause);
      }
      await this.recovered();
      if (this.problem) throw new StoreOutOfSyncError();
      this.publish(
        snapshot,
        this.state === before ? candidate : applyBatch(this.state, snapshot),
      );
      return this.state;
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  close(): void {
    this.unsubscribeStorage();
  }

  private unconfirmed(): CommandBatch[] {
    return this.batches.filter(
      ({ commandId }) => !this.acknowledged.has(commandId),
    );
  }

  private async hearAcknowledged(
    batches: readonly CommandBatch[],
  ): Promise<void> {
    const pending = batches.map(({ commandId }) => commandId);
    for (const commandId of await this.storage.acknowledgedAmong(pending)) {
      this.acknowledged.add(commandId);
    }
  }

  private async catchUp(): Promise<PosState> {
    await this.recovered();
    if (this.problem) throw new StoreOutOfSyncError();
    await this.applyUnheardBatches();
    await this.recovered();
    if (this.problem) throw new StoreOutOfSyncError();
    return this.state;
  }

  private async applyUnheardBatches(): Promise<void> {
    if ((await this.storage.count()) === this.batches.length) return;
    for (const [position, batch] of (await this.storage.load()).entries()) {
      if (!isKnown(this.state, batch)) this.hear({ batch, position });
    }
  }

  private publish(batch: CommandBatch, next: PosState): void {
    if (next === this.state) return;
    this.batches.push(structuredClone(batch));
    this.state = next;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private uniqueBatches(batches: readonly CommandBatch[]): CommandBatch[] {
    return [
      ...new Map(batches.map((batch) => [batch.commandId, batch])).values(),
    ];
  }

  private hear(heard: HeardBatch): void {
    if (this.problem) return;
    if (this.recovery) {
      this.buffered.push(heard);
      return;
    }
    const { batch, position } = heard;
    const inTurn =
      isKnown(this.state, batch) || position === this.batches.length;
    if (!inTurn) {
      this.recover();
      return;
    }
    try {
      this.publish(batch, applyBatch(this.state, batch));
    } catch {
      this.recover();
    }
  }

  private recover(): void {
    this.recovery = this.resync();
  }

  private async recovered(): Promise<void> {
    while (this.recovery) await this.recovery;
  }

  private async resync(): Promise<void> {
    try {
      let batches = this.uniqueBatches(await this.storage.load());
      let next = replay(batches);
      while (this.buffered.length > 0) {
        const unseen = this.buffered
          .splice(0)
          .filter(({ batch }) => !isKnown(next, batch));
        const inTurn = unseen.every(
          ({ position }, index) => position === batches.length + index,
        );
        if (inTurn) {
          const heard = unseen.map(({ batch }) => batch);
          next = heard.reduce(applyBatch, next);
          batches.push(...heard);
        } else {
          batches = this.uniqueBatches(await this.storage.load());
          next = replay(batches);
        }
      }
      this.state = next;
      this.batches = batches;
    } catch (cause) {
      this.problem = cause instanceof Error ? cause : new Error(String(cause));
    }
    this.recovery = null;
    this.notify();
  }
}
