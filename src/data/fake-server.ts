import type { CommandBatch } from "../domain/journal.ts";
import { receiveBatch } from "../domain/sync.ts";
import type { SyncServer } from "./sync.ts";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function fakeServer(
  stored: readonly CommandBatch[] = [],
  { pageSize = 200 }: { pageSize?: number } = {},
) {
  let log: readonly CommandBatch[] = structuredClone(stored);
  const devices: string[] = [];
  const pushed: string[] = [];
  const askedAfter: number[] = [];
  const listeners = new Set<(serverSeq: number) => void>();
  const listening = new Set<() => void>();
  let reachable = true;
  let losingAnswers = false;
  let announcing = true;

  async function answer<T>(work: () => T): Promise<T> {
    if (!reachable) throw new TypeError("Failed to fetch");
    const result = work();
    if (losingAnswers) throw new TypeError("Connection reset");
    return structuredClone(result);
  }

  const server: SyncServer = {
    registerDevice: (deviceId) =>
      answer(() => {
        if (!devices.includes(deviceId)) devices.push(deviceId);
        return LETTERS[devices.indexOf(deviceId)];
      }),
    push: (batch) =>
      answer(() => {
        pushed.push(batch.commandId);
        const received = receiveBatch(log, batch);
        log = received.log;
        if (received.result === "accepted" && announcing) {
          for (const listener of listeners) listener(log.length);
        }
        return received.result;
      }),
    batchesAfter: (serverSeq) =>
      answer(() => {
        askedAfter.push(serverSeq);
        const page = log.slice(serverSeq, serverSeq + pageSize);
        return {
          batches: page.map((batch, index) => ({
            serverSeq: serverSeq + index + 1,
            batch,
          })),
          hasMore: serverSeq + page.length < log.length,
        };
      }),
    subscribeToBatches: (onBatch, onListening) => {
      listeners.add(onBatch);
      listening.add(onListening);
      return () => {
        listeners.delete(onBatch);
        listening.delete(onListening);
      };
    },
  };
  return {
    ...server,
    log: () => log,
    pushed,
    devices,
    askedAfter,
    setReachable: (next: boolean) => {
      reachable = next;
    },
    loseAnswers: (next: boolean) => {
      losingAnswers = next;
    },
    setAnnouncing: (next: boolean) => {
      announcing = next;
    },
    resumeAnnouncing: () => {
      announcing = true;
      for (const onListening of listening) onListening();
    },
  };
}
