import {
  UNKNOWN_DEVICE,
  folioLetterOf,
  registerDevice,
} from "../domain/devices.ts";
import type { Actor, CommandMeta } from "../domain/journal.ts";
import { accountActor, isKnownUser } from "../domain/users.ts";
import type { BusinessConnection } from "./business-account.ts";
import type { PosStore } from "./pos-store.ts";
import type { SyncServer } from "./sync.ts";

export type BackupOptions = {
  store: PosStore;
  business: BusinessConnection;
  server: SyncServer;
  metaFor: (actor: Actor) => CommandMeta;
};

export class Backup {
  constructor(private readonly options: BackupOptions) {}

  start(): () => void {
    throw new Error("not implemented");
  }

  send(): Promise<void> {
    throw new Error("not implemented");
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
}
