import type { CommandBatch } from "./journal.ts";

export type PushResult = "accepted" | "duplicate" | "conflict";

export function receiveBatch(
  log: readonly CommandBatch[],
  batch: CommandBatch,
): { log: readonly CommandBatch[]; result: PushResult } {
  void log;
  void batch;
  throw new Error("not implemented");
}

export function nextToSync(
  journal: readonly CommandBatch[],
  acknowledged: ReadonlySet<string>,
): CommandBatch[] {
  void journal;
  void acknowledged;
  throw new Error("not implemented");
}
