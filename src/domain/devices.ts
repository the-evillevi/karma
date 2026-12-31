import { can } from "./access.ts";
import { CommandRejectedError } from "./commands.ts";
import type { CommandBatch, CommandMeta, PosState } from "./journal.ts";

export const UNKNOWN_DEVICE = "dev-unknown";

export function folioLetterOf(
  state: PosState,
  deviceId: string,
): string | null {
  return Object.hasOwn(state.folioLetters, deviceId)
    ? state.folioLetters[deviceId]
    : null;
}

export function registerDevice(
  state: PosState,
  meta: CommandMeta,
  { letter }: { letter: string },
): CommandBatch | null {
  if (!can(meta.actor.role, "connect-device")) {
    throw new CommandRejectedError("not-allowed", "connect-device");
  }
  const { deviceId } = meta;
  if (folioLetterOf(state, deviceId) === letter) return null;
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [{ type: "device-registered", deviceId, letter }],
  };
}
