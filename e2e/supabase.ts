import type { BrowserContext, Route } from "@playwright/test";
import type { CommandBatch } from "../src/domain/journal.ts";
import { receiveBatch } from "../src/domain/sync.ts";

export const SUPABASE_URL = "https://karma.supabase.test";
export const AUTHORIZED_DEVICE = "test-results/authorized-device.json";
export const AUTHORIZED_PREVIEW = "test-results/authorized-preview.json";
export const PREVIEW_SITE = "http://localhost:4174";
export const NEW_DEVICE = { cookies: [], origins: [] };

export const BUSINESS = {
  email: "carlos@ejemplo.com",
  password: "clave-de-prueba",
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export async function fakeSupabase(
  context: BrowserContext,
  { devices = [] }: { devices?: string[] } = {},
) {
  let log: readonly CommandBatch[] = [];
  let reachable = true;
  const pushed: string[] = [];

  const answerTo = async (route: Route, status: number, json: unknown) =>
    route.fulfill({
      status,
      headers: { "access-control-allow-origin": "*" },
      json,
    });

  await context.route(`${SUPABASE_URL}/auth/v1/token**`, async (route) => {
    const { email, password } = route.request().postDataJSON() as {
      email?: string;
      password?: string;
    };
    const accepted = email === BUSINESS.email && password === BUSINESS.password;
    await answerTo(
      route,
      accepted ? 200 : 400,
      accepted
        ? {
            access_token: "e30.e30.e30",
            token_type: "bearer",
            expires_in: 3600,
            refresh_token: "prueba",
            user: { id: "cuenta-carlos", email },
          }
        : { error_code: "invalid_credentials", msg: "Invalid credentials" },
    );
  });

  await context.route(`${SUPABASE_URL}/rest/v1/rpc/*`, async (route) => {
    if (!reachable) {
      await route.abort("internetdisconnected");
      return;
    }
    const input = route.request().postDataJSON() as {
      device_id?: string;
      batch?: CommandBatch;
    };
    if (input.batch) {
      pushed.push(input.batch.commandId);
      const received = receiveBatch(log, input.batch);
      log = received.log;
      await answerTo(route, 200, received.result);
      return;
    }
    const deviceId = input.device_id ?? "";
    if (!devices.includes(deviceId)) devices.push(deviceId);
    await answerTo(route, 200, LETTERS[devices.indexOf(deviceId)]);
  });

  return {
    log: () => log,
    pushed,
    setReachable: (next: boolean) => {
      reachable = next;
    },
  };
}
