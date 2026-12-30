// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Backup } from "../../src/data/backup.ts";
import { PosStore, createMemoryStorage } from "../../src/data/pos-store.ts";
import { connectSupabase } from "../../src/data/supabase-connection.ts";
import type { CommandBatch } from "../../src/domain/journal.ts";
import { admin, meta, paidAccounts } from "../../src/domain/testing.ts";
import {
  database,
  newAccount,
  operationsOf,
  publishableKey,
  url,
} from "./server.ts";
import type { TestAccount } from "./server.ts";

afterAll(() => database.end());
beforeEach(() => window.localStorage.clear());

const sales = paidAccounts(12);

async function openKarma(
  account: TestAccount,
  storage = createMemoryStorage([ownerOf(account), ...sales]),
) {
  const business = connectSupabase({ url, publishableKey });
  const store = await PosStore.open(storage);
  const backup = new Backup({
    store,
    business,
    server: business,
    metaFor: (actor) => ({ ...meta("registro", actor), deviceId: "tablet" }),
  });
  return { business, store, backup, storage };
}

function ownerOf({ id }: TestAccount): CommandBatch {
  return {
    ...meta("crear-admin", admin),
    events: [
      {
        type: "user-created",
        user: {
          userId: id,
          name: "Carlos",
          role: "admin",
          pinDigest: "digest",
          active: true,
        },
      },
    ],
  };
}

describe("EVL-208 Karma con un Supabase real", () => {
  it("[C] Se envía también lo capturado antes de este cambio", async () => {
    const carlos = await newAccount();
    const karma = await openKarma(carlos);
    const { accountId } = await karma.business.authenticate(
      carlos.email,
      carlos.password,
    );
    await karma.backup.connect(accountId);
    await karma.backup.send();

    expect(karma.store.pendingBatches()).toEqual([]);
    expect((await operationsOf(carlos)).map(({ batch }) => batch)).toEqual(
      await karma.storage.load(),
    );
    expect(karma.store.getState().folioLetters).toEqual({ tablet: "A" });
  });

  it("[A] La sesión permanece al reabrir Karma", async () => {
    const carlos = await newAccount();
    const karma = await openKarma(carlos);
    await karma.business.authenticate(carlos.email, carlos.password);
    await karma.business.keepSession(carlos.id);

    const reopened = await openKarma(carlos, karma.storage);
    await reopened.backup.send();
    expect(reopened.store.hasPending()).toBe(false);
    expect(await operationsOf(carlos)).toHaveLength(sales.length + 2);
  });

  it("[A] Sin sesión válida se sigue vendiendo", async () => {
    const carlos = await newAccount();
    const karma = await openKarma(carlos);
    await karma.business.authenticate(carlos.email, carlos.password);
    await karma.business.keepSession(carlos.id);
    await carlos.client.auth.signOut({ scope: "global" });
    const key = "karma.session.v1";
    const session = JSON.parse(window.localStorage.getItem(key) ?? "{}");
    window.localStorage.setItem(
      key,
      JSON.stringify({ ...session, expires_at: 1 }),
    );

    await karma.backup.send();
    expect(karma.business.isConnected()).toBe(false);
    expect(karma.store.hasPending()).toBe(true);
    expect(await operationsOf(await newAccount())).toEqual([]);
  });
});
