import {
  UNKNOWN_DEVICE,
  folioLetterOf,
  registerDevice,
} from "../domain/devices.ts";
import type { Actor, CommandMeta } from "../domain/journal.ts";
import { accountActor, isKnownUser } from "../domain/users.ts";
import type { BusinessConnection } from "./business-account.ts";
import type { PosStore } from "./pos-store.ts";
import { syncPending } from "./sync.ts";
import type { SyncServer } from "./sync.ts";

const RETRY_MS = 30_000;

export type BackupOptions = {
  store: PosStore;
  business: BusinessConnection;
  server: SyncServer;
  metaFor: (actor: Actor) => CommandMeta;
};

export class Backup {
  private started = false;
  private sending: Promise<void> | null = null;
  private requested = false;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: BackupOptions) {}

  start(): () => void {
    const { store, business } = this.options;
    const send = () => void this.send();
    const unsubscribeStore = store.subscribe(send);
    const unsubscribeBusiness = business.subscribe(send);
    window.addEventListener("online", send);
    this.started = true;
    send();
    return () => {
      this.started = false;
      clearTimeout(this.retry);
      unsubscribeStore();
      unsubscribeBusiness();
      window.removeEventListener("online", send);
    };
  }

  send(): Promise<void> {
    this.requested = true;
    this.sending ??= this.sendWhileRequested().finally(() => {
      this.sending = null;
      this.retryLater();
    });
    return this.sending;
  }

  async connect(accountId: string): Promise<void> {
    await this.options.business.keepSession(accountId);
    await this.register();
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

  private async sendWhileRequested(): Promise<void> {
    const { store } = this.options;
    try {
      while (this.requested) {
        this.requested = false;
        if (store.hasPending()) {
          await store.sendInTurn(() => this.sendPending());
        }
      }
    } catch (error) {
      console.error(error);
    }
  }

  private async sendPending(): Promise<void> {
    if (!(await this.register())) return;
    const { store, server } = this.options;
    await syncPending({
      journal: store.pendingBatches(),
      acknowledged: new Set(),
      server,
      onAcknowledged: (commandId) => store.acknowledge(commandId),
    });
  }

  private retryLater(): void {
    clearTimeout(this.retry);
    if (!this.started || !this.options.store.hasPending()) return;
    this.retry = setTimeout(() => void this.send(), RETRY_MS);
  }
}
