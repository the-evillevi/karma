import type { CommandBatch } from "../domain/journal.ts";
import { receiveBatch } from "../domain/sync.ts";
import type { SyncServer } from "./sync.ts";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function fakeServer(stored: readonly CommandBatch[] = []) {
  let log: readonly CommandBatch[] = structuredClone(stored);
  const devices: string[] = [];
  const pushed: string[] = [];
  let reachable = true;
  let losingAnswers = false;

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
        return received.result;
      }),
  };
  return {
    ...server,
    log: () => log,
    pushed,
    devices,
    setReachable: (next: boolean) => {
      reachable = next;
    },
    loseAnswers: (next: boolean) => {
      losingAnswers = next;
    },
  };
}
