// @vitest-environment node
import { randomUUID } from "node:crypto";
import { addRxPlugin, createRxDatabase } from "rxdb";
import { RxDBDevModePlugin } from "rxdb/plugins/dev-mode";
import { getRxStorageMemory } from "rxdb/plugins/storage-memory";
import { wrappedValidateAjvStorage } from "rxdb/plugins/validate-ajv";
import { Observable } from "rxjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PosStore } from "./pos-store.ts";
import { closeSale } from "../domain/checkout.ts";
import { sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import { replay } from "../domain/journal.ts";
import type { CommandBatch, PosState } from "../domain/journal.ts";
import {
  americano,
  linesOf,
  luis,
  mesa,
  meta,
  paidAccounts,
} from "../domain/testing.ts";
import { createRxdbStorage } from "./rxdb-storage.ts";
import type { RxdbJournalStorage } from "./rxdb-storage.ts";
import { describeJournalStorage } from "./storage-contract.ts";

addRxPlugin(RxDBDevModePlugin);

const instances = new Set<RxdbJournalStorage>();

type MemoryEngine = ReturnType<typeof getRxStorageMemory>;

function hearingLate(engine: MemoryEngine) {
  let holding = false;
  const held: (() => void)[] = [];
  const late: MemoryEngine = {
    ...engine,
    createStorageInstance: async (params) => {
      const instance = await engine.createStorageInstance(params);
      const heard$ = instance.changeStream();
      const write = instance.bulkWrite.bind(instance);
      let writing = false;
      instance.bulkWrite = async (...input) => {
        writing = true;
        try {
          return await write(...input);
        } finally {
          writing = false;
        }
      };
      instance.changeStream = () =>
        new Observable((subscriber) =>
          heard$.subscribe((bulk) => {
            const deliver = () => subscriber.next(bulk);
            if (holding && !writing) held.push(deliver);
            else deliver();
          }),
        );
      return instance;
    },
  };
  return {
    engine: late,
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      for (const deliver of held.splice(0)) deliver();
    },
    pending: () => held.length,
  };
}

async function twoTabs() {
  const name = `tabs${randomUUID().replaceAll("-", "")}`;
  const memory = getRxStorageMemory();
  const late = hearingLate(memory);
  const open = async (engine: MemoryEngine) => {
    const storage = await createRxdbStorage({
      name,
      storage: wrappedValidateAjvStorage({ storage: engine }),
      ignoreDuplicate: true,
    });
    instances.add(storage);
    return storage;
  };
  const caja = await open(late.engine);
  const telefono = await open(memory);
  return { caja, telefono, late, reopen: () => open(memory) };
}

const saveAccount =
  (commandId: string, orderId: string) =>
  (state: PosState): CommandBatch =>
    saveOrder(state, meta(commandId, luis), {
      orderId,
      header: mesa(3),
      lines: linesOf([americano]),
    });

const charge =
  (commandId: string) =>
  (state: PosState): CommandBatch =>
    closeSale(
      state,
      meta(commandId, luis),
      {
        orderId: "o-1",
        tipCents: 0,
        payment: { method: "cash", receivedCents: 5000 },
      },
      1600,
    );

describe("a device that already had Karma", () => {
  const schemaBeforeBackup = {
    version: 0,
    primaryKey: "commandId",
    type: "object",
    properties: {
      commandId: { type: "string", maxLength: 100 },
      seq: {
        type: "integer",
        minimum: 0,
        maximum: 9007199254740991,
        multipleOf: 1,
      },
      at: { type: "string" },
      batch: { type: "object", additionalProperties: true },
    },
    required: ["commandId", "seq", "at", "batch"],
    indexes: ["seq"],
  };
  const tablesBeforeBackup: CommandBatch = {
    commandId: "mesas-1",
    at: "2026-12-20T09:15:00.000-06:00",
    actor: { userId: "cuenta-carlos", name: "Carlos", role: "admin" },
    deviceId: "dev-7f3a",
    events: [{ type: "tables-configured", count: 12 }],
  };

  it("[C] Se envía también lo capturado antes de este cambio", async () => {
    const name = `antes${randomUUID().replaceAll("-", "")}`;
    const storage = wrappedValidateAjvStorage({
      storage: getRxStorageMemory(),
    });
    const batches = [tablesBeforeBackup, ...paidAccounts(2)];
    const previous = await createRxDatabase({ name, storage });
    await previous.addCollections({
      command_batches: { schema: schemaBeforeBackup },
    });
    for (const [seq, batch] of batches.entries()) {
      const { commandId, at } = batch;
      await previous.command_batches.insert({ commandId, seq, at, batch });
    }
    await previous.close();

    const updated = await createRxdbStorage({ name, storage });
    instances.add(updated);
    const store = await PosStore.open(updated);
    expect(store.pendingBatches()).toEqual(batches);
    await store.acknowledge(batches[0].commandId);
    expect(store.pendingBatches()).toEqual(batches.slice(1));
    store.close();
  });
});

describe("a tab that hears late what another tab saved", () => {
  it("cannot charge an account the other tab already charged", async () => {
    const { caja, telefono, late } = await twoTabs();
    const first = await PosStore.open(caja);
    const second = await PosStore.open(telefono);
    await first.run(saveAccount("guardar", "o-1"));
    await vi.waitFor(() =>
      expect(second.getState().orders["o-1"]).toBeDefined(),
    );
    late.hold();
    await second.run(charge("cobro-1"));
    await expect(first.run(charge("cobro-2"))).rejects.toMatchObject({
      reason: "order-closed",
    });
    const stored = await telefono.load();
    expect(stored.map((batch) => batch.commandId)).toEqual([
      "guardar",
      "cobro-1",
    ]);
    first.close();
    second.close();
  });

  it("keeps the order of the journal, so Karma opens again", async () => {
    const { caja, telefono, late, reopen } = await twoTabs();
    const first = await PosStore.open(caja);
    const second = await PosStore.open(telefono);
    late.hold();
    await second.run(saveAccount("b-1", "o-1"));
    await first.run(saveAccount("a-1", "o-2"));
    await vi.waitFor(() => expect(late.pending()).toBeGreaterThan(0));
    late.release();
    expect(await caja.count()).toBe(2);
    await first.run(saveAccount("z-guardar", "o-3"));
    await second.run((state) =>
      sendComanda(state, meta("m-enviar", luis), {
        orderId: "o-3",
        comandaId: "c-3",
      }),
    );
    const again = await reopen();
    expect((await again.load()).map((batch) => batch.commandId)).toEqual([
      "b-1",
      "a-1",
      "z-guardar",
      "m-enviar",
    ]);
    const reopened = await PosStore.open(again);
    expect(reopened.getState()).toEqual(second.getState());
    expect(
      Object.values(reopened.getState().orders).map((order) => order.folio),
    ).toEqual(["A-0001", "A-0002", "A-0003"]);
    for (const store of [first, second, reopened]) store.close();
  });
});

it("concurrent appends replay in the order they were applied live", async () => {
  vi.stubGlobal("navigator", undefined);
  const name = `ordered${randomUUID().replaceAll("-", "")}`;
  const engine = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const a = await createRxdbStorage({ name, storage: engine });
  const b = await createRxdbStorage({
    name,
    storage: engine,
    ignoreDuplicate: true,
  });
  instances.add(a);
  instances.add(b);
  const left = await PosStore.open(a);
  const right = await PosStore.open(b);
  try {
    await left.run((state) =>
      saveOrder(state, meta("seed", luis), {
        orderId: "o",
        header: mesa(3),
        lines: linesOf([americano]),
      }),
    );
    await Promise.all([
      left.run((state) =>
        saveOrder(state, meta("z", luis), {
          orderId: "o",
          header: mesa(3),
          lines: linesOf([americano, 2]),
        }),
      ),
      right.run((state) =>
        saveOrder(state, meta("a", luis), {
          orderId: "o",
          header: mesa(3),
          lines: linesOf([americano, 3]),
        }),
      ),
    ]);
    const loaded = await a.load();
    expect(loaded.map((batch) => batch.commandId)).toEqual(["seed", "z", "a"]);
    await vi.waitFor(() => expect(right.getState()).toEqual(left.getState()));
    expect(replay(loaded)).toEqual(left.getState());
    expect(replay(loaded)).toEqual(right.getState());
  } finally {
    left.close();
    right.close();
    vi.unstubAllGlobals();
  }
});

it("saves an operation without reading the ones already stored", async () => {
  const memory = getRxStorageMemory();
  const reads = vi.fn();
  const engine: typeof memory = {
    ...memory,
    createStorageInstance: async (params) => {
      const instance = await memory.createStorageInstance(params);
      if (params.collectionName !== "command_batches") return instance;
      const query = instance.query.bind(instance);
      instance.query = (prepared) => {
        reads();
        return query(prepared);
      };
      return instance;
    },
  };
  const storage = await createRxdbStorage({
    name: `reads${randomUUID().replaceAll("-", "")}`,
    storage: wrappedValidateAjvStorage({ storage: engine }),
  });
  instances.add(storage);
  const journal = paidAccounts(2);
  for (const batch of journal) await storage.append(batch);
  expect(reads).not.toHaveBeenCalled();
  expect(await storage.load()).toEqual(journal);
  expect(reads).toHaveBeenCalledTimes(1);
});

afterEach(async () => {
  await Promise.all([...instances].map((instance) => instance.close()));
  instances.clear();
});

describeJournalStorage("rxdb (memory engine)", async () => {
  const name = `journal${randomUUID().replaceAll("-", "")}`;
  const engine = wrappedValidateAjvStorage({ storage: getRxStorageMemory() });
  const opened: RxdbJournalStorage[] = [];
  async function open(ignoreDuplicate = false) {
    const instance = await createRxdbStorage({
      name,
      storage: engine,
      ignoreDuplicate,
    });
    opened.push(instance);
    instances.add(instance);
    return instance;
  }
  const storage = await open();
  return {
    storage,
    reopen: async () => {
      await storage.close();
      return open();
    },
    secondTab: () => open(true),
    cleanup: async () => {
      await Promise.all(opened.map((instance) => instance.close()));
      for (const instance of opened) instances.delete(instance);
    },
  };
});
