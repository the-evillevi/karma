import { UNKNOWN_DEVICE } from "../domain/devices.ts";
import type { Actor, CommandMeta } from "../domain/journal.ts";
import { localIso } from "./clock.ts";
import { newId } from "./ids.ts";

const DEVICE_KEY = "karma.device.v1";

function deviceId(): string {
  try {
    const stored = window.localStorage.getItem(DEVICE_KEY);
    if (stored) return stored;
    const created = `dev-${newId()}`;
    window.localStorage.setItem(DEVICE_KEY, created);
    return created;
  } catch {
    return UNKNOWN_DEVICE;
  }
}

export function commandMeta({ userId, name, role }: Actor): CommandMeta {
  return {
    commandId: newId(),
    at: localIso(),
    actor: { userId, name, role },
    deviceId: deviceId(),
  };
}
