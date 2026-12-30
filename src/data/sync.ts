import type { CommandBatch } from "../domain/journal.ts";
import { nextToSync } from "../domain/sync.ts";
import type { PushResult } from "../domain/sync.ts";

export interface SyncServer {
  registerDevice(deviceId: string): Promise<string>;
  push(batch: CommandBatch): Promise<PushResult>;
}

export type SyncReport = {
  acknowledged: string[];
  stoppedBy: "network" | "conflict" | null;
  conflictId: string | null;
  remaining: number;
};

async function pushOrFail(
  server: SyncServer,
  batch: CommandBatch,
): Promise<PushResult | "network"> {
  try {
    return await server.push(structuredClone(batch));
  } catch {
    return "network";
  }
}

export async function syncPending(input: {
  journal: readonly CommandBatch[];
  acknowledged: ReadonlySet<string>;
  server: SyncServer;
  onAcknowledged?: (commandId: string) => Promise<void>;
}): Promise<SyncReport> {
  const pending = nextToSync(input.journal, input.acknowledged);
  const acknowledged: string[] = [];
  for (const batch of pending) {
    const result = await pushOrFail(input.server, batch);
    if (result === "network" || result === "conflict") {
      return {
        acknowledged,
        stoppedBy: result,
        conflictId: result === "conflict" ? batch.commandId : null,
        remaining: pending.length - acknowledged.length,
      };
    }
    await input.onAcknowledged?.(batch.commandId);
    acknowledged.push(batch.commandId);
  }
  return { acknowledged, stoppedBy: null, conflictId: null, remaining: 0 };
}
