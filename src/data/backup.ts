import type { Actor, CommandMeta } from "../domain/journal.ts";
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

  async connect(accountId: string): Promise<void> {
    await this.options.business.keepSession(accountId);
    throw new Error("not implemented");
  }

  register(): Promise<boolean> {
    throw new Error("not implemented");
  }
}
