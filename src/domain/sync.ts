import { batchFingerprint } from "./journal.ts";
import type { CommandBatch } from "./journal.ts";

export type ServerBatch = { serverSeq: number; batch: CommandBatch };

export type PushResult = "accepted" | "duplicate" | "conflict";

export function receiveBatch(
  log: readonly CommandBatch[],
  batch: CommandBatch,
): { log: readonly CommandBatch[]; result: PushResult } {
  const stored = log.find(({ commandId }) => commandId === batch.commandId);
  if (!stored) {
    return { log: [...log, structuredClone(batch)], result: "accepted" };
  }
  const identical = batchFingerprint(stored) === batchFingerprint(batch);
  return { log, result: identical ? "duplicate" : "conflict" };
}

export function nextToSync(
  journal: readonly CommandBatch[],
  acknowledged: ReadonlySet<string>,
): CommandBatch[] {
  return journal.filter(({ commandId }) => !acknowledged.has(commandId));
}
