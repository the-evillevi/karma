import type { CommandBatch } from "../domain/journal.ts";
import { nextToSync } from "../domain/sync.ts";
import type { PushResult, ServerBatch } from "../domain/sync.ts";

export type ServerPage = { batches: ServerBatch[]; hasMore: boolean };

export interface SyncServer {
  registerDevice(deviceId: string): Promise<string>;
  push(batch: CommandBatch): Promise<PushResult>;
  batchesAfter(serverSeq: number): Promise<ServerPage>;
  subscribeToBatches(
    onBatch: (serverSeq: number) => void,
    onListening: () => void,
  ): () => void;
}

export type SyncReport = {
  acknowledged: string[];
  stoppedBy: "network" | "conflict" | null;
  conflictId: string | null;
  remaining: number;
};

async function pushOrFail(
  server: Pick<SyncServer, "push">,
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
  server: Pick<SyncServer, "push">;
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
