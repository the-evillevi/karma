import type { CommandBatch, PosState } from "../domain/journal.ts";
import {
  JournalConflictError,
  applyBatch,
  batchFingerprint,
  emptyState,
  replay,
} from "../domain/journal.ts";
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

export function receiptsOf(
  received: readonly ServerBatch[],
  ownCommandIds: ReadonlySet<string>,
): Receipt[] {
  return received.map(({ serverSeq, batch }) => ({
    serverSeq,
    commandId: batch.commandId,
    batch: ownCommandIds.has(batch.commandId) ? null : batch,
  }));
}

export function createMemoryStorage(
  initial: readonly CommandBatch[] = [],
): JournalStorage {
  const batches = structuredClone([...initial]);
  const listeners = new Set<BatchListener>();
  const acknowledged = new Set<string>();
  const receipts: Receipt[] = [];
  const receiptListeners = new Set<() => void>();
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
    storeReceived: async (received) => {
      const own = new Set(batches.map(({ commandId }) => commandId));
      const known = new Set(receipts.map(({ serverSeq }) => serverSeq));
      const unseen = received.filter(({ serverSeq }) => !known.has(serverSeq));
      if (unseen.length === 0) return;
      receipts.push(...structuredClone(receiptsOf(unseen, own)));
      for (const listener of receiptListeners) listener();
    },
    receiptsAfter: async (serverSeq) =>
      structuredClone(
        receipts.filter((receipt) => receipt.serverSeq > serverSeq),
      ),
    lastReceived: async () => receipts.at(-1)?.serverSeq ?? 0,
    subscribeToReceived: (listener) => {
      receiptListeners.add(listener);
      return () => {
        receiptListeners.delete(listener);
      };
    },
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

type Confirmed = { state: PosState; upTo: number };

type Confirmation = {
  confirmed: Confirmed;
  accepted: readonly ServerBatch[];
  failure: Error | null;
};

const NOTHING_CONFIRMED: Confirmed = { state: emptyState(), upTo: 0 };

function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause));
}

function confirmAll(
  { state, upTo }: Confirmed,
  received: readonly ServerBatch[],
): Confirmed {
  return {
    state: replay(
      received.map(({ batch }) => batch),
      state,
    ),
    upTo: received.at(-1)?.serverSeq ?? upTo,
  };
}

function withBatches(
  receipts: readonly Receipt[],
  own: readonly CommandBatch[],
): ServerBatch[] {
  const ownById = new Map(own.map((batch) => [batch.commandId, batch]));
  return receipts.map(({ serverSeq, commandId, batch }) => {
    const content = batch ?? ownById.get(commandId);
    if (!content) throw new Error(`Received ${commandId} without its content`);
    return { serverSeq, batch: content };
  });
}

type HeardBatch = { batch: CommandBatch; position: number };

export class PosStore {
  private readonly listeners = new Set<() => void>();
  private batches: CommandBatch[] = [];
  private readonly acknowledged = new Set<string>();
  private confirmed = NOTHING_CONFIRMED;
  private state: PosState = emptyState();
  private problem: Error | null = null;
  private recovery: Promise<void> | null = null;
  private buffered: HeardBatch[] = [];
  private unsubscribeStorage: () => void = () => {};
  private unsubscribeReceived: () => void = () => {};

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
      await store.loadJournal();
      loaded = true;
      store.unsubscribeReceived = storage.subscribeToReceived(() =>
        store.hearReceived(),
      );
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
    return this.confirmed.upTo;
  }

  receive(received: readonly ServerBatch[]): Promise<void> {
    return this.storage.exclusive(async () => {
      await this.catchUp();
      const unseen = structuredClone(
        received.filter(({ serverSeq }) => serverSeq > this.confirmed.upTo),
      );
      const { confirmed, accepted, failure } = this.confirm(unseen);
      if (accepted.length > 0) {
        try {
          await this.storage.storeReceived(accepted);
        } catch (cause) {
          throw new StorageWriteError(cause);
        }
        await this.recovered();
        if (this.problem) throw new StoreOutOfSyncError();
        this.settle(confirmed, accepted);
      }
      if (failure) throw failure;
    });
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
    this.unsubscribeReceived();
  }

  private unconfirmed(): CommandBatch[] {
    return this.unreceived().filter(
      ({ commandId }) => !this.acknowledged.has(commandId),
    );
  }

  private unreceived(): CommandBatch[] {
    return this.batches.filter(
      (batch) => !isKnown(this.confirmed.state, batch),
    );
  }

  private confirm(received: readonly ServerBatch[]): Confirmation {
    try {
      this.requireSameContent(received);
      const confirmed = confirmAll(this.confirmed, received);
      return { confirmed, accepted: received, failure: null };
    } catch {
      return this.confirmUntilFailure(received);
    }
  }

  private confirmUntilFailure(received: readonly ServerBatch[]): Confirmation {
    let { confirmed } = this;
    for (const [index, next] of received.entries()) {
      try {
        this.requireSameContent([next]);
        confirmed = confirmAll(confirmed, [next]);
      } catch (cause) {
        const failure = asError(cause);
        return { confirmed, accepted: received.slice(0, index), failure };
      }
    }
    return { confirmed, accepted: received, failure: null };
  }

  private requireSameContent(received: readonly ServerBatch[]): void {
    for (const { batch } of received) {
      if (
        isKnown(this.state, batch) &&
        this.state.applied[batch.commandId] !== batchFingerprint(batch)
      ) {
        throw new JournalConflictError(batch.commandId);
      }
    }
  }

  private settle(confirmed: Confirmed, received: readonly ServerBatch[]): void {
    if (confirmed.upTo <= this.confirmed.upTo) return;
    const waiting = this.unreceived();
    const alreadyShown = received.every(
      ({ batch }, index) => waiting[index]?.commandId === batch.commandId,
    );
    if (alreadyShown) {
      this.confirmed = confirmed;
      return;
    }
    const next = replay(
      waiting.filter((batch) => !isKnown(confirmed.state, batch)),
      confirmed.state,
    );
    this.confirmed = confirmed;
    this.state = next;
    this.notify();
  }

  private hearReceived(): void {
    this.refresh().catch(() => {});
  }

  private async loadJournal(): Promise<void> {
    const receipts = await this.storage.receiptsAfter(0);
    const batches = this.uniqueBatches(await this.storage.load());
    const confirmed = confirmAll(
      NOTHING_CONFIRMED,
      withBatches(receipts, batches),
    );
    this.state = replay(
      batches.filter((batch) => !isKnown(confirmed.state, batch)),
      confirmed.state,
    );
    this.confirmed = confirmed;
    this.batches = batches;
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
    await this.settleUnheardReceipts();
    return this.state;
  }

  private async settleUnheardReceipts(): Promise<void> {
    const { upTo } = this.confirmed;
    if ((await this.storage.lastReceived()) === upTo) return;
    const received = withBatches(
      await this.storage.receiptsAfter(upTo),
      this.batches,
    );
    this.settle(confirmAll(this.confirmed, received), received);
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
      await this.loadJournal();
      while (this.buffered.length > 0) {
        const unseen = this.buffered
          .splice(0)
          .filter(({ batch }) => !isKnown(this.state, batch));
        const inTurn = unseen.every(
          ({ position }, index) => position === this.batches.length + index,
        );
        if (inTurn) {
          const heard = unseen.map(({ batch }) => batch);
          this.state = replay(heard, this.state);
          this.batches.push(...heard);
        } else {
          await this.loadJournal();
        }
      }
    } catch (cause) {
      this.problem = asError(cause);
    }
    this.recovery = null;
    this.notify();
  }
}
