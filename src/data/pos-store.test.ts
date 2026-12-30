// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { saveOrder } from "../domain/commands.ts";
import { closeSale } from "../domain/checkout.ts";
import { cancelOrder } from "../domain/cancellations.ts";
import { advancePreparation, sendComanda } from "../domain/comanda.ts";
import { applyBatch, emptyState, replay } from "../domain/journal.ts";
import type {
  CommandBatch,
  PosState,
  PreparationStatus,
} from "../domain/journal.ts";
import {
  admin,
  americano,
  brownie,
  capturedOn,
  fromNewerVersion,
  journalOf,
  linesOf,
  luis,
  mesa,
  meta,
  mostrador,
  paidAccounts,
} from "../domain/testing.ts";
import {
  PosStore,
  StorageWriteError,
  StoreOutOfSyncError,
  createMemoryStorage,
} from "./pos-store.ts";
import type { JournalStorage } from "./pos-store.ts";

function mesa3(store: PosStore, commandId = "op-1"): CommandBatch {
  return saveOrder(store.getState(), meta(commandId, luis, "10:05"), {
    orderId: "o-1",
    header: mesa(3),
    lines: linesOf([americano]),
  });
}

describe("EVL-126 [A] Guardar en el dispositivo", () => {
  it("two tabs cannot both close the same account", async () => {
    const storage = createMemoryStorage();
    const first = await PosStore.open(storage);
    const second = await PosStore.open(storage);
    await first.commit(mesa3(first));
    const input = {
      orderId: "o-1",
      tipCents: 0,
      payment: { method: "cash" as const, receivedCents: 5000 },
    };
    const results = await Promise.allSettled([
      first.run((state) =>
        closeSale(state, meta("close-1", luis), input, 1600),
      ),
      second.run((state) =>
        closeSale(state, meta("close-2", luis), input, 1600),
      ),
    ]);
    expect(results[0].status).toBe("fulfilled");
    expect(results[1]).toMatchObject({
      status: "rejected",
      reason: { reason: "order-closed" },
    });
    expect(
      (await storage.load()).filter((batch) =>
        batch.events.some((event) => event.type === "sale-closed"),
      ),
    ).toHaveLength(1);
    first.close();
    second.close();
  });

  it("open does not miss a batch appended while loading", async () => {
    const backing = createMemoryStorage();
    let release!: () => void;
    let captured!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const loaded = new Promise<void>((resolve) => {
      captured = resolve;
    });
    const storage: JournalStorage = {
      ...backing,
      load: async () => {
        const rows = await backing.load();
        captured();
        await gate;
        return rows;
      },
    };
    const opening = PosStore.open(storage);
    await loaded;
    const batch = saveOrder(emptyState(), meta("during-open", luis), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf([americano]),
    });
    await backing.append(batch);
    release();
    const store = await opening;
    expect(store.getState().orders["o-1"].folio).toBe("A-0001");
    expect(store.pendingBatches()).toEqual([batch]);
    store.close();
  });

  it("an invalid incoming batch triggers a resync instead of being skipped", async () => {
    const seed = saveOrder(emptyState(), meta("seed", luis), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf([americano]),
    });
    const invalid = fromNewerVersion("invalid-delivery");
    let deliver!: (batch: CommandBatch, position: number) => void;
    const backing = createMemoryStorage();
    const load = vi.fn(() => backing.load());
    const storage: JournalStorage = {
      ...backing,
      load,
      subscribe: (listener) => {
        deliver = listener;
        return () => {};
      },
    };
    const store = await PosStore.open(storage);
    const listener = vi.fn();
    store.subscribe(listener);
    await backing.append(seed);
    expect(() => deliver(invalid, 0)).not.toThrow();
    await vi.waitFor(() =>
      expect(store.getState()).toEqual(applyBatch(emptyState(), seed)),
    );
    expect(load).toHaveBeenCalledTimes(2);
    expect(store.getProblem()).toBeNull();
    expect(store.pendingBatches()).toEqual([seed]);
    expect(listener).toHaveBeenCalledTimes(1);
    store.close();
  });

  it("reports a problem when the journal cannot be replayed", async () => {
    const backing = createMemoryStorage();
    let deliver!: (batch: CommandBatch, position: number) => void;
    const storage: JournalStorage = {
      ...backing,
      subscribe: (listener) => {
        deliver = listener;
        return () => {};
      },
    };
    const store = await PosStore.open(storage);
    const before = store.getState();
    const listener = vi.fn();
    store.subscribe(listener);
    const invalid = fromNewerVersion("invalid");
    await backing.append(invalid);
    expect(() => deliver(invalid, 0)).not.toThrow();
    await vi.waitFor(() => expect(store.getProblem()).toBeInstanceOf(Error));
    expect(store.getState()).toBe(before);
    expect(listener).toHaveBeenCalledTimes(1);
    const decide = vi.fn(() => mesa3(store));
    await expect(store.run(decide)).rejects.toBeInstanceOf(StoreOutOfSyncError);
    await expect(store.commit(mesa3(store))).rejects.toBeInstanceOf(
      StoreOutOfSyncError,
    );
    expect(decide).not.toHaveBeenCalled();
    expect(await backing.load()).toEqual([invalid]);
    store.close();
  });

  it("[A] Una cuenta abierta sobrevive a recargar", async () => {
    const storage = createMemoryStorage();
    const first = await PosStore.open(storage);
    await first.commit(mesa3(first));
    const saved = first.getState();
    first.close();

    const reopened = await PosStore.open(storage);
    expect(reopened.getState()).toEqual(saved);
    expect(reopened.getState().orders["o-1"]).toMatchObject({
      folio: "A-0001",
      header: mesa(3),
    });
  });

  it("[A] Las operaciones pendientes conservan actor y hora", async () => {
    const storage = createMemoryStorage();
    const first = await PosStore.open(storage);
    await first.commit(mesa3(first, "op-123"));
    first.close();

    const reopened = await PosStore.open(storage);
    expect(reopened.pendingBatches()).toHaveLength(1);
    expect(reopened.pendingBatches()[0]).toMatchObject({
      commandId: "op-123",
      at: "2026-11-15T10:05:00.000-06:00",
      actor: { name: "Luis", role: "barra" },
    });
  });

  it("[A] Un fallo de guardado no se reporta como éxito", async () => {
    const failing: JournalStorage = {
      ...createMemoryStorage(),
      exclusive: (task) => task(),
      load: async () => [],
      count: async () => 0,
      append: async () => {
        throw new Error("QuotaExceededError");
      },
      subscribe: () => () => {},
    };
    const store = await PosStore.open(failing);
    const listener = vi.fn();
    store.subscribe(listener);

    await expect(store.commit(mesa3(store))).rejects.toBeInstanceOf(
      StorageWriteError,
    );
    expect(store.getState()).toEqual(emptyState());
    expect(store.pendingBatches()).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies subscribers after each committed change", async () => {
    const store = await PosStore.open(createMemoryStorage());
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    await store.commit(mesa3(store));
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    await store.commit(
      saveOrder(store.getState(), meta("op-2", luis), {
        orderId: "o-2",
        header: mostrador,
        lines: linesOf([brownie]),
      }),
    );
    expect(listener).toHaveBeenCalledTimes(1);
    expect(Object.keys(store.getState().orders)).toEqual(["o-1", "o-2"]);
  });

  it("commits a retried command once", async () => {
    const storage = createMemoryStorage();
    const store = await PosStore.open(storage);
    const batch = mesa3(store);
    await store.commit(batch);
    await store.commit(batch);
    expect(store.pendingBatches()).toHaveLength(1);
    expect(await storage.load()).toHaveLength(1);
  });

  it("follows batches appended from another tab", async () => {
    const storage = createMemoryStorage();
    const caja = await PosStore.open(storage);
    const cocina = await PosStore.open(storage);
    const listener = vi.fn();
    cocina.subscribe(listener);

    await caja.commit(mesa3(caja));

    expect(cocina.getState()).toEqual(caja.getState());
    expect(listener).toHaveBeenCalledTimes(1);
    cocina.close();
    await caja.commit(
      saveOrder(caja.getState(), meta("op-2", luis), {
        orderId: "o-2",
        header: mostrador,
        lines: linesOf([brownie]),
      }),
    );
    expect(Object.keys(cocina.getState().orders)).toEqual(["o-1"]);
  });

  it("returns copies from memory storage, like a real database", async () => {
    const storage = createMemoryStorage();
    const store = await PosStore.open(storage);
    const batch = mesa3(store);
    await store.commit(batch);
    const [loaded] = await storage.load();
    expect(loaded).toEqual(batch);
    expect(loaded).not.toBe(batch);
  });
});

describe("EVL-206 [A] Operaciones en revisión en el dispositivo", () => {
  function deliveringByHand(backing: JournalStorage) {
    let deliver!: (batch: CommandBatch, position: number) => void;
    const storage: JournalStorage = {
      ...backing,
      subscribe: (listener) => {
        deliver = listener;
        return () => {};
      },
    };
    return {
      storage,
      deliver: (batch: CommandBatch, position: number) =>
        deliver(batch, position),
    };
  }

  const mesa3Of = (state: PosState, commandId: string) =>
    saveOrder(state, meta(commandId, luis), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf([americano]),
    });

  const advance =
    (commandId: string, to: PreparationStatus) => (state: PosState) =>
      advancePreparation(state, meta(commandId, luis), {
        comandaId: "c-1",
        to,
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

  it("does not hold an operation only because another tab heard it out of order", async () => {
    const backing = createMemoryStorage();
    const caja = await PosStore.open(backing);
    const { storage, deliver } = deliveringByHand(backing);
    const cocina = await PosStore.open(storage);
    await caja.commit(mesa3(caja));
    const [saved] = await backing.load();
    await caja.run(charge("cobro"));
    const [, charged] = await backing.load();

    deliver(charged, 1);
    deliver(saved, 0);

    await vi.waitFor(() =>
      expect(cocina.getState().orders["o-1"]?.status).toBe("paid"),
    );
    expect(cocina.getState()).toEqual(caja.getState());
    expect(cocina.getState().held).toEqual([]);
    caja.close();
    cocina.close();
  });

  it("does not hold what it hears out of order while it catches up", async () => {
    const backing = createMemoryStorage();
    const { storage, deliver } = deliveringByHand(backing);
    const [saved, charged] = journalOf(emptyState(), [
      (state) =>
        saveOrder(state, meta("abrir", luis), {
          orderId: "o-1",
          header: mesa(3),
          lines: linesOf([americano]),
        }),
      charge("cobro"),
    ]);
    const orphan = fromNewerVersion("ilegible");
    let loads = 0;
    const store = await PosStore.open({
      ...storage,
      load: async () => {
        const rows = await backing.load();
        loads += 1;
        if (loads === 2) {
          await backing.append(saved);
          await backing.append(charged);
          deliver(charged, 1);
          deliver(saved, 0);
        }
        return rows;
      },
    });
    deliver(orphan, 0);
    await vi.waitFor(() =>
      expect(store.getState().orders["o-1"]?.status).toBe("paid"),
    );
    expect(store.getState().held).toEqual([]);
    expect(store.pendingBatches()).toEqual([saved, charged]);
    expect(store.getProblem()).toBeNull();
    store.close();
  });

  it("applies what it hears in the order it was stored", async () => {
    const known = journalOf(emptyState(), [
      (state) => mesa3Of(state, "abrir"),
      (state) =>
        sendComanda(state, meta("envio", luis), {
          orderId: "o-1",
          comandaId: "c-1",
        }),
      advance("1", "preparing"),
      advance("2", "ready"),
    ]);
    const [served] = capturedOn("cocina", known, advance("3", "served"));
    const [cancelled] = capturedOn("caja", known, (state) =>
      cancelOrder(state, meta("cancelar", admin), {
        orderId: "o-1",
        reason: "Se fue",
      }),
    );
    for (const [first, second] of [
      [served, cancelled],
      [cancelled, served],
    ]) {
      const backing = createMemoryStorage(known);
      const { storage, deliver } = deliveringByHand(backing);
      const tab = await PosStore.open(storage);
      await backing.append(first);
      await backing.append(second);
      deliver(second, 5);
      deliver(first, 4);
      await tab.refresh();
      expect(tab.getState()).toEqual(replay([...known, first, second]));
      expect(tab.pendingBatches()).toEqual([...known, first, second]);
      tab.close();
    }
  });

  it("does not miss what it hears just as it finishes reloading", async () => {
    const backing = createMemoryStorage();
    const { storage, deliver } = deliveringByHand(backing);
    const tab = await PosStore.open(storage);
    const batches = journalOf(emptyState(), [
      (state) => mesa3Of(state, "abrir"),
      (state) =>
        sendComanda(state, meta("envio", luis), {
          orderId: "o-1",
          comandaId: "c-1",
        }),
      charge("cobro"),
    ]);
    const heardAfterReload = new Promise<void>((resolve) => {
      const stop = tab.subscribe(() => {
        stop();
        queueMicrotask(() => {
          void backing.append(batches[2]);
          deliver(batches[2], 2);
          resolve();
        });
      });
    });
    await backing.append(batches[0]);
    await backing.append(batches[1]);
    deliver(batches[1], 1);
    await heardAfterReload;
    await vi.waitFor(() =>
      expect(tab.getState().orders["o-1"].status).toBe("paid"),
    );
    expect(tab.pendingBatches()).toEqual(batches);
    tab.close();
  });

  it("records nothing when the decision finds nothing to do", async () => {
    const storage = createMemoryStorage();
    const store = await PosStore.open(storage);
    const before = store.getState();
    expect(await store.run(() => null)).toBe(before);
    expect(await storage.load()).toEqual([]);
    store.close();
  });

  it("keeps a held operation after closing and opening Karma", async () => {
    const backing = createMemoryStorage();
    const store = await PosStore.open(backing);
    await store.commit(mesa3(store));
    const known = store.getState();
    await store.run(charge("cobro-1"));
    const second = charge("cobro-2")(known);
    await store.commit(second);
    expect(store.getState().held).toMatchObject([
      { batch: { commandId: "cobro-2" }, orderId: "o-1" },
    ]);
    expect(store.getState().orders["o-1"].sale?.paymentId).toBe("cobro-1");
    store.close();

    const reopened = await PosStore.open(backing);
    expect(reopened.getState()).toEqual(store.getState());
    expect(reopened.pendingBatches()).toContainEqual(second);
    reopened.close();
  });
});

describe("EVL-207 [A] Abrir y guardar rápido con meses de ventas", () => {
  it("[A] Abrir con muchas ventas no hace esperar", async () => {
    const storage = createMemoryStorage(paidAccounts(1200));
    const start = performance.now();
    const store = await PosStore.open(storage);
    const elapsed = performance.now() - start;
    expect(Object.keys(store.getState().orders)).toHaveLength(1200);
    expect(store.getState().lastFolioNumbers).toEqual({ A: 1200 });
    expect(elapsed).toBeLessThan(2000);
    store.close();
  });

  it("[A] Guardar no se hace más lento con las ventas", async () => {
    const backing = createMemoryStorage(paidAccounts(1200));
    const load = vi.fn(() => backing.load());
    const store = await PosStore.open({ ...backing, load });
    load.mockClear();
    const start = performance.now();
    await store.run((state) =>
      saveOrder(state, meta("nueva", luis), {
        orderId: "nueva",
        header: mesa(3),
        lines: linesOf([americano]),
      }),
    );
    expect(performance.now() - start).toBeLessThan(500);
    expect(load).not.toHaveBeenCalled();
    expect(store.getState().orders.nueva.folio).toBe("A-1201");
    expect(await backing.load()).toHaveLength(3601);
    store.close();
  });

  it("decides on what another tab saved even before hearing about it", async () => {
    const backing = createMemoryStorage();
    const deaf = await PosStore.open({ ...backing, subscribe: () => () => {} });
    const other = await PosStore.open(backing);
    await other.commit(mesa3(other));
    const state = await deaf.run((current) =>
      saveOrder(current, meta("op-2", luis), {
        orderId: "o-2",
        header: mesa(4),
        lines: linesOf([brownie]),
      }),
    );
    expect(state.orders["o-1"].folio).toBe("A-0001");
    expect(state.orders["o-2"].folio).toBe("A-0002");
    deaf.close();
    other.close();
  });
});
