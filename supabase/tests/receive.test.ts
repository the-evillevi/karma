// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Backup } from "../../src/data/backup.ts";
import { PosStore, createMemoryStorage } from "../../src/data/pos-store.ts";
import { connectSupabase } from "../../src/data/supabase-connection.ts";
import { replay } from "../../src/domain/journal.ts";
import { admin, meta, paidAccounts } from "../../src/domain/testing.ts";
import {
  database,
  newAccount,
  operationsOf,
  publishableKey,
  push,
  receive,
  sameSession,
  url,
  withoutSession,
} from "./server.ts";
import type { TestAccount } from "./server.ts";

const LIVE_NOTICE_MS = 20_000;

afterAll(() => database.end());
beforeEach(() => window.localStorage.clear());

const sales = paidAccounts(4);

async function accountWithSales() {
  const account = await newAccount();
  for (const batch of sales) await push(account.client, batch);
  return account;
}

async function connected({ id, email, password }: TestAccount) {
  const business = connectSupabase({ url, publishableKey });
  await business.authenticate(email, password);
  await business.keepSession(id);
  return business;
}

async function pageAfter(account: TestAccount, after: number, size?: number) {
  const page = await receive(account.client, after, size);
  if (typeof page === "string") throw new Error(page);
  return page;
}

describe("EVL-209 [A] Recibir desde un Supabase real", () => {
  it("[A] Al reconectar llega sólo lo que faltaba", async () => {
    const carlos = await accountWithSales();
    const stored = await operationsOf(carlos);
    const missing = await pageAfter(carlos, stored[9].server_seq as number);
    expect(missing).toEqual({
      batches: stored.slice(10).map(({ server_seq, batch }) => ({
        serverSeq: server_seq as number,
        batch: batch as unknown,
      })),
      hasMore: false,
    });
    expect(await pageAfter(carlos, missing.batches[1].serverSeq)).toEqual({
      batches: [],
      hasMore: false,
    });
  });

  it("says when there is another page", async () => {
    const carlos = await accountWithSales();
    const first = await pageAfter(carlos, 0, 11);
    expect(first.batches.map(({ batch }) => batch)).toEqual(sales.slice(0, 11));
    expect(first.hasMore).toBe(true);
    const last = await pageAfter(carlos, first.batches[10].serverSeq, 1);
    expect(last.batches.map(({ batch }) => batch)).toEqual(sales.slice(11));
    expect(last.hasMore).toBe(false);
  });

  it("gives nothing to another business, without a session or after closing it", async () => {
    const carlos = await accountWithSales();
    expect(await receive((await newAccount()).client, 0)).toEqual({
      batches: [],
      hasMore: false,
    });
    expect(await receive(withoutSession(), 0)).toBe("refused 42501");
    const lost = await sameSession(carlos);
    await database`delete from auth.sessions where user_id = ${carlos.id}`;
    expect(await receive(lost, 0)).toBe("refused PT401");
  });

  it("fills a new device with everything the business has", async () => {
    const carlos = await accountWithSales();
    const business = await connected(carlos);
    const store = await PosStore.open(createMemoryStorage());
    const backup = new Backup({
      store,
      business,
      server: business,
      metaFor: (actor) => meta("sin-usar", actor),
    });
    await backup.catchUp();
    expect(store.getState()).toEqual(replay(sales));
  });
});

describe("EVL-209 [A] Avisos en tiempo real", () => {
  it("hears an operation of its business, and not those of another", async () => {
    const [carlos, other] = [await newAccount(), await newAccount()];
    const business = await connected(carlos);
    const heard = vi.fn();
    const listening = vi.fn();
    const stop = business.subscribeToBatches(heard, listening);
    const change = (index: number) => ({
      ...meta(`cambio-${index}`, admin),
      events: [{ type: "tables-configured" as const, count: index }],
    });
    let sent = 0;
    await vi.waitFor(
      async () => {
        sent += 1;
        await push(other.client, change(sent));
        await push(carlos.client, change(sent));
        expect(heard).toHaveBeenCalled();
      },
      { timeout: LIVE_NOTICE_MS, interval: 1000 },
    );
    stop();
    expect(listening).toHaveBeenCalled();
    const own = (await operationsOf(carlos)).map(
      ({ server_seq }) => server_seq as number,
    );
    for (const [serverSeq] of heard.mock.calls) {
      expect(own).toContain(serverSeq);
    }
  });

  it("refuses to announce to anyone without a session or from another business", async () => {
    const carlos = await newAccount();
    const other = await newAccount();
    const topic = `operations:${carlos.id}`;
    const joining = (client: SupabaseClient) =>
      new Promise<string>((resolve) => {
        void client.realtime
          .setAuth()
          .then(() =>
            client
              .channel(topic, { config: { private: true } })
              .subscribe((status) => resolve(status)),
          );
      });
    expect(await joining(carlos.client)).toBe("SUBSCRIBED");
    expect(await joining(other.client)).toBe("CHANNEL_ERROR");
    expect(await joining(withoutSession())).toBe("CHANNEL_ERROR");
    await Promise.all(
      [carlos, other].map(({ client }) => client.removeAllChannels()),
    );
  });
});
