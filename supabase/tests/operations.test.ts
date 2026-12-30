import { afterAll, describe, expect, it } from "vitest";
import type { CommandBatch } from "../../src/domain/journal.ts";
import { meta, luis, paidAccounts } from "../../src/domain/testing.ts";
import {
  claimsOf,
  database,
  newAccount,
  operationsOf,
  push,
  register,
  storedOperations,
  sameSession,
  withoutSession,
} from "./server.ts";

const NOT_ALLOWED = "42501";

afterAll(() => database.end());

function operations(count: number): CommandBatch[] {
  return paidAccounts(count).slice(0, count);
}

async function accountWith(count: number) {
  const account = await newAccount();
  for (const batch of operations(count)) {
    expect(await push(account.client, batch)).toBe("accepted");
  }
  return account;
}

describe("EVL-208 [A] Permisos en Supabase", () => {
  it("[A] Sólo la cuenta del negocio lee sus operaciones", async () => {
    const carlos = await accountWith(5);
    const other = await newAccount();
    expect(await operationsOf(carlos)).toHaveLength(5);

    expect(await operationsOf(other)).toEqual([]);
    const stranger = await withoutSession().from("command_batches").select();
    expect(stranger.data).toBeNull();
    expect(stranger.error?.code).toBe(NOT_ALLOWED);
  });

  it("[A] Nadie cambia ni borra una operación enviada", async () => {
    const carlos = await accountWith(1);
    const before = await operationsOf(carlos);
    const table = () => carlos.client.from("command_batches");
    const attempts = [
      await table().update({ device_id: "otra" }).eq("account_id", carlos.id),
      await table().delete().eq("account_id", carlos.id),
      await table().insert({ command_id: "x", device_id: "x", batch: {} }),
    ];
    expect(attempts.map(({ error }) => error?.code)).toEqual([
      NOT_ALLOWED,
      NOT_ALLOWED,
      NOT_ALLOWED,
    ]);
    expect(await operationsOf(carlos)).toEqual(before);
  });

  it("refuses to store or register anything without a session", async () => {
    const [batch] = operations(1);
    expect(await push(withoutSession(), batch)).toBe(`refused ${NOT_ALLOWED}`);
    expect(await register(withoutSession(), "caja-1")).toBe(
      `refused ${NOT_ALLOWED}`,
    );
  });

  it("refuses a session closed from Supabase, although its token has not expired", async () => {
    const carlos = await accountWith(2);
    const lost = await sameSession(carlos);
    expect(await operationsOf({ ...carlos, client: lost })).toHaveLength(2);
    await database`delete from auth.sessions where user_id = ${carlos.id}`;

    expect(await operationsOf({ ...carlos, client: lost })).toEqual([]);
    const devices = await lost.from("devices").select();
    expect(devices.data).toEqual([]);
    expect(await push(lost, operations(3)[2])).toBe("refused PT401");
    expect(await register(lost, "tablet")).toBe("refused PT401");
    expect(await storedOperations(carlos)).toBe(2);
  });

  it("keeps the same operation of two accounts apart", async () => {
    const [batch] = operations(1);
    const [carlos, other] = [await newAccount(), await newAccount()];
    expect(await push(carlos.client, batch)).toBe("accepted");
    expect(await push(other.client, { ...batch, deviceId: "otra" })).toBe(
      "accepted",
    );
    expect((await operationsOf(carlos)).map((row) => row.batch)).toEqual([
      batch,
    ]);
  });
});

describe("EVL-208 [B] Letras en Supabase", () => {
  it("[B] Cada dispositivo usa su propia letra", async () => {
    const { client } = await newAccount();
    expect(await register(client, "tablet")).toBe("A");
    expect(await register(client, "telefono")).toBe("B");
    const other = await newAccount();
    expect(await register(other.client, "tablet")).toBe("A");
  });

  it("[B] Iniciar sesión otra vez conserva la letra", async () => {
    const { client } = await newAccount();
    for (const device of ["tablet", "telefono", "cocina"]) {
      await register(client, device);
    }
    expect(await register(client, "telefono")).toBe("B");
  });

  it("[B] Dos dispositivos que se registran a la vez reciben letras distintas", async () => {
    const { client } = await newAccount();
    const letters = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        register(client, `telefono-${index}`),
      ),
    );
    expect([...letters].sort()).toEqual([..."ABCDEFGH"]);
  });

  it("goes on to two letters after the Z", async () => {
    const letters = await database`
      select public.folio_letter(n) as letter
      from unnest(array[1, 26, 27, 52, 53, 702, 703]) as n`;
    expect(letters.map(({ letter }) => letter)).toEqual([
      "A",
      "Z",
      "AA",
      "AZ",
      "BA",
      "ZZ",
      "AAA",
    ]);
  });

  it("does not register a device that cannot be recognised", async () => {
    const { client } = await newAccount();
    expect(await register(client, "dev-unknown")).toMatch(/^refused/);
    expect(await register(client, "")).toMatch(/^refused/);
    expect(await register(client, "tablet")).toBe("A");
  });
});

describe("EVL-208 [C] Envíos en Supabase", () => {
  it("[C] Un acuse perdido no duplica la venta", async () => {
    const carlos = await accountWith(3);
    const sale = operations(3)[2];
    expect(sale.events[0].type).toBe("sale-closed");
    const reordered = Object.fromEntries(
      Object.entries(sale).reverse(),
    ) as CommandBatch;
    expect(await push(carlos.client, sale)).toBe("duplicate");
    expect(await push(carlos.client, reordered)).toBe("duplicate");
    expect((await operationsOf(carlos)).map((row) => row.batch)).toEqual(
      operations(3),
    );
  });

  it("[C] Un identificador repetido con otro contenido detiene el envío", async () => {
    const carlos = await newAccount();
    const [first, second] = operations(2);
    const original = { ...first, commandId: "op-123" };
    expect(await push(carlos.client, original)).toBe("accepted");
    expect(await push(carlos.client, { ...second, commandId: "op-123" })).toBe(
      "conflict",
    );
    expect((await operationsOf(carlos)).map((row) => row.batch)).toEqual([
      original,
    ]);
  });

  it("stores an operation sent twice at the same time only once", async () => {
    const carlos = await newAccount();
    const [batch] = operations(1);
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => push(carlos.client, batch)),
    );
    expect(answers.filter((answer) => answer === "accepted")).toHaveLength(1);
    expect(answers.filter((answer) => answer === "duplicate")).toHaveLength(5);
    expect(await operationsOf(carlos)).toHaveLength(1);
  });

  it("shows two sends at once in the order of their numbers", async () => {
    const carlos = await newAccount();
    const [first, second] = operations(2);
    let finishFirst!: () => void;
    const held = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    let firstStored!: () => void;
    const stored = new Promise<void>((resolve) => {
      firstStored = resolve;
    });
    const claims = await claimsOf(carlos);
    const slow = database.begin(async (sql) => {
      await sql`select set_config('request.jwt.claims', ${claims}, true)`;
      await sql`set local role authenticated`;
      await sql`select public.push_batch(${sql.json(
        first as unknown as Parameters<typeof sql.json>[0],
      )})`;
      firstStored();
      await held;
    });
    await stored;
    let secondAnswered = false;
    const quick = push(carlos.client, second).then((answer) => {
      secondAnswered = true;
      return answer;
    });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(secondAnswered).toBe(false);
    expect(await operationsOf(carlos)).toEqual([]);

    finishFirst();
    await slow;
    expect(await quick).toBe("accepted");
    expect((await operationsOf(carlos)).map((row) => row.command_id)).toEqual([
      first.commandId,
      second.commandId,
    ]);
  });

  it("does not make one account wait for another", async () => {
    const [carlos, other] = [await newAccount(), await newAccount()];
    const [batch] = operations(1);
    await database.begin(async (sql) => {
      await sql`select pg_advisory_xact_lock(hashtextextended(${carlos.id}, 0))`;
      expect(await push(other.client, batch)).toBe("accepted");
    });
  });

  it("refuses an operation without an identifier or a device", async () => {
    const { client } = await newAccount();
    const { commandId, ...anonymous } = meta("op-1", luis);
    expect(commandId).toBe("op-1");
    expect(
      await push(client, {
        ...anonymous,
        events: [],
      } as unknown as CommandBatch),
    ).toMatch(/^refused/);
  });
});
