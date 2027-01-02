import {
  UNKNOWN_DEVICE,
  folioLetterOf,
  registerDevice,
} from "../domain/devices.ts";
import type { Actor, CommandMeta } from "../domain/journal.ts";
import { accountActor, isKnownUser, mayConnect } from "../domain/users.ts";
import { AccountSignInError } from "./business-account.ts";
import type { BusinessConnection } from "./business-account.ts";
import type { PosStore } from "./pos-store.ts";
import { syncPending } from "./sync.ts";
import type { SyncServer } from "./sync.ts";

const ASK_AGAIN_MS = 30_000;
const RETRY_MS = [1000, 2000, 5000, 10_000];

export type BackupOptions = {
  store: PosStore;
  business: BusinessConnection;
  server: SyncServer;
  metaFor: (actor: Actor) => CommandMeta;
};

export class Backup {
  private started = false;
  private syncing: Promise<void> | null = null;
  private requested = false;
  private mustAsk = false;
  private registered = false;
  private announced = 0;
  private failures = 0;
  private next: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: BackupOptions) {}

  start(): () => void {
    const { store, business, server } = this.options;
    const ask = () => void this.sync();
    const askAfresh = () => {
      this.failures = 0;
      ask();
    };
    const unsubscribeStore = store.subscribe(() => void this.syncIfNeeded());
    const unsubscribeBusiness = business.subscribe(ask);
    const unsubscribeServer = server.subscribeToBatches((serverSeq) => {
      this.announced = Math.max(this.announced, serverSeq);
      void this.syncIfNeeded();
    }, askAfresh);
    window.addEventListener("online", askAfresh);
    window.addEventListener("visibilitychange", askAfresh);
    this.started = true;
    ask();
    return () => {
      this.started = false;
      clearTimeout(this.next);
      unsubscribeStore();
      unsubscribeBusiness();
      unsubscribeServer();
      window.removeEventListener("online", askAfresh);
      window.removeEventListener("visibilitychange", askAfresh);
    };
  }

  sync(): Promise<void> {
    this.mustAsk = true;
    return this.syncIfNeeded();
  }

  async catchUp(): Promise<void> {
    const { store, business, server } = this.options;
    const accountId = await business.accountId();
    const { users } = store.getState();
    if (!accountId) throw new AccountSignInError("unavailable");
    if (!mayConnect(users, accountId)) {
      throw new AccountSignInError("other-account");
    }
    let hasMore = true;
    while (hasMore) {
      const page = await server.batchesAfter(store.receivedUpTo());
      await store.receive(page.batches);
      hasMore = page.hasMore;
    }
  }

  async register(): Promise<boolean> {
    const { store, business, server, metaFor } = this.options;
    const accountId = await business.accountId();
    if (!accountId || !isKnownUser(store.getState().users, accountId)) {
      return false;
    }
    const meta = metaFor(accountActor(store.getState(), accountId));
    if (meta.deviceId === UNKNOWN_DEVICE) return false;
    if (folioLetterOf(store.getState(), meta.deviceId)) return true;
    try {
      const letter = await server.registerDevice(meta.deviceId);
      await store.run((state) => registerDevice(state, meta, { letter }));
      return true;
    } catch {
      return false;
    }
  }

  private syncIfNeeded(): Promise<void> {
    this.requested = true;
    this.syncing ??= this.syncWhileRequested().finally(() => {
      this.syncing = null;
      this.askLater();
    });
    return this.syncing;
  }

  private async syncWhileRequested(): Promise<void> {
    while (this.requested) {
      this.requested = false;
      try {
        await this.sendAndReceive();
      } catch (error) {
        console.error(error);
      }
    }
  }

  private async sendAndReceive(): Promise<void> {
    const { store, business } = this.options;
    if (!(await business.accountId())) return;
    if (!store.hasPending() && !this.isBehind() && this.registered) return;
    await store.sendInTurn(async () => {
      if (store.hasPending()) await this.sendPending();
      if (this.isBehind()) await this.askForMissing();
      this.registered = await this.register();
    });
  }

  private async askForMissing(): Promise<void> {
    this.mustAsk = false;
    try {
      await this.catchUp();
    } catch (error) {
      this.mustAsk = true;
      throw error;
    }
  }

  private isBehind(): boolean {
    return this.mustAsk || this.announced > this.options.store.receivedUpTo();
  }

  private async sendPending(): Promise<void> {
    if (!(await this.register())) return;
    const { store, server } = this.options;
    await syncPending({
      journal: await store.unsentBatches(),
      acknowledged: new Set(),
      server,
      onAcknowledged: (commandId) => store.acknowledge(commandId),
    });
  }

  private askLater(): void {
    clearTimeout(this.next);
    if (!this.started) return;
    const isUpToDate = !this.options.store.hasPending() && !this.isBehind();
    const wait = isUpToDate ? undefined : RETRY_MS[this.failures];
    this.failures = isUpToDate ? 0 : this.failures + 1;
    this.next = setTimeout(() => void this.sync(), wait ?? ASK_AGAIN_MS);
  }
}
