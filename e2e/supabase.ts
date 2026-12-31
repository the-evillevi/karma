import { readFile } from "node:fs/promises";
import type { BrowserContext, Route } from "@playwright/test";
import type { CommandBatch } from "../src/domain/journal.ts";
import { receiveBatch } from "../src/domain/sync.ts";

export const SUPABASE_URL = "https://karma.supabase.test";
export const AUTHORIZED_DEVICE = "test-results/authorized-device.json";
export const AUTHORIZED_PREVIEW = "test-results/authorized-preview.json";
export const AUTHORIZED_BUSINESS = "test-results/authorized-business.json";
export const PREVIEW_SITE = "http://localhost:4174";
export const NEW_DEVICE = { cookies: [], origins: [] };

export const BUSINESS = {
  email: "carlos@ejemplo.com",
  password: "clave-de-prueba",
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

type Business = {
  log: readonly CommandBatch[];
  devices: string[];
  announce: Set<(serverSeq: number) => void>;
};

export function newBusiness(
  log: readonly CommandBatch[] = [],
  devices: string[] = [],
): Business {
  return { log, devices, announce: new Set() };
}

export async function authorizedBusiness(): Promise<Business> {
  const saved = await readFile(AUTHORIZED_BUSINESS, "utf8");
  const { log, devices } = JSON.parse(saved) as Business;
  return newBusiness(log, devices);
}

export async function fakeSupabase(
  context: BrowserContext,
  business: Business = newBusiness(),
) {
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

  const answers: Record<string, (input: never) => unknown> = {
    push_batch: ({ batch }: { batch: CommandBatch }) => {
      pushed.push(batch.commandId);
      const received = receiveBatch(business.log, batch);
      business.log = received.log;
      if (received.result === "accepted") {
        for (const announce of business.announce) announce(business.log.length);
      }
      return received.result;
    },
    batches_after: (input: { after_seq: number; page_size: number }) => {
      const start = input.after_seq;
      const page = business.log.slice(start, start + input.page_size);
      return {
        batches: page.map((batch, index) => ({
          serverSeq: start + index + 1,
          batch,
        })),
        hasMore: start + page.length < business.log.length,
      };
    },
    register_device: ({ device_id: deviceId }: { device_id: string }) => {
      const { devices } = business;
      if (!devices.includes(deviceId)) devices.push(deviceId);
      return LETTERS[devices.indexOf(deviceId)];
    },
  };

  await context.route(`${SUPABASE_URL}/rest/v1/rpc/*`, async (route) => {
    if (!reachable) {
      await route.abort("internetdisconnected");
      return;
    }
    const name = new URL(route.request().url()).pathname.split("/").at(-1);
    await answerTo(
      route,
      200,
      answers[name ?? ""](route.request().postDataJSON() as never),
    );
  });

  await context.routeWebSocket(
    `${SUPABASE_URL.replace("https", "wss")}/realtime/v1/**`,
    (socket) => {
      let topic: string | undefined;
      const announce = (serverSeq: number) => {
        if (!topic || !reachable) return;
        const message = {
          type: "broadcast",
          event: "batch-stored",
          payload: { serverSeq },
        };
        socket.send(JSON.stringify([null, null, topic, "broadcast", message]));
      };
      business.announce.add(announce);
      socket.onClose(() => {
        business.announce.delete(announce);
      });
      socket.onMessage((data) => {
        const [joinRef, ref, about, event] = JSON.parse(
          String(data),
        ) as string[];
        if (event === "phx_join") topic = about;
        const accepted = { status: "ok", response: {} };
        socket.send(
          JSON.stringify([joinRef, ref, about, "phx_reply", accepted]),
        );
      });
    },
  );

  return {
    log: () => business.log,
    devices: business.devices,
    pushed,
    setReachable: (next: boolean) => {
      reachable = next;
    },
  };
}
