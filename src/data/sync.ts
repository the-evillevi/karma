import type { CommandBatch } from "../domain/journal.ts";
import type { PushResult } from "../domain/sync.ts";

export interface SyncServer {
  push(batch: CommandBatch): Promise<PushResult>;
}

export type SyncReport = {
  acknowledged: string[];
  stoppedBy: "network" | "conflict" | null;
  conflictId: string | null;
  remaining: number;
};

export async function syncPending(input: {
  journal: readonly CommandBatch[];
  acknowledged: ReadonlySet<string>;
  server: SyncServer;
}): Promise<SyncReport> {
  void input;
  throw new Error("not implemented");
}
