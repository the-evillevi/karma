import type { CommandBatch, CommandMeta, PosState } from "./journal.ts";

export const UNKNOWN_DEVICE = "dev-unknown";

export function folioLetterOf(
  _state: PosState,
  _deviceId: string,
): string | null {
  throw new Error("not implemented");
}

export function registerDevice(
  _state: PosState,
  _meta: CommandMeta,
  _input: { letter: string },
): CommandBatch | null {
  throw new Error("not implemented");
}
