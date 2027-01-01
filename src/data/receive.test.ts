// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findUserByPinDigest } from "../domain/access.ts";
import type { User } from "../domain/access.ts";
import { openOrders } from "../domain/accounts.ts";
import { closedSales } from "../domain/checkout.ts";
import { kitchenComandas, sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import type { CommandBatch, CommandMeta, PosState } from "../domain/journal.ts";
import { replay } from "../domain/journal.ts";
import { findProduct } from "../domain/catalog.ts";
import { menuFor, setProductPrice } from "../domain/menu.ts";
import { orderTotals } from "../domain/order.ts";
import {
  admin,
  americano,
  catalog,
  fromNewerVersion,
  latte,
  linesOf,
  luis,
  mesa,
  meta,
  paidAccounts,
  sofi,
} from "../domain/testing.ts";
import { fakeServer } from "./fake-server.ts";
import { PosStore, createMemoryStorage } from "./pos-store.ts";
import type { JournalStorage } from "./pos-store.ts";
import {
  ACCOUNT,
  connect,
  device,
  owner,
  ownerCreated,
  registeredDevice,
} from "./testing.ts";

const HALF_MINUTE = 30_000;
const stops: (() => void)[] = [];

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.useFakeTimers();
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const settled = () => vi.advanceTimersByTimeAsync(0);

async function online(deviceId: string, server: ReturnType<typeof fakeServer>) {
  const connected = await device(deviceId, server);
  await connect(connected);
  stops.push(connected.backup.start());
  await settled();
  return connected;
}

const saveMesa3 =
  (item = americano) =>
  (state: PosState, own: CommandMeta) =>
    saveOrder(state, own, {
      orderId: "mesa-3",
      header: mesa(3),
      lines: linesOf([item]),
    });

const priceOfLatte = (state: PosState) =>
  findProduct(menuFor(catalog, state.menu), latte.id)?.priceCents;

const latteAt = (priceCents: number) => (state: PosState, own: CommandMeta) =>
  setProductPrice(state, own, { productId: latte.id, priceCents }, catalog);

const totalOf = (state: PosState, orderId: string) =>
  orderTotals(state.orders[orderId].lines, catalog.taxRateBps).totalCents;

describe("EVL-209 [A] Recibir operaciones de otros dispositivos", () => {
  it("[A] Una cuenta abierta en un teléfono aparece en la tablet", async () => {
    const server = fakeServer();
    const tablet = await online("tablet", server);
    const phone = await online("telefono", server);
    await phone.capture(sofi, saveMesa3());
    await settled();
    const [account, ...others] = openOrders(tablet.store.getState());
    expect(others).toEqual([]);
    expect(account).toMatchObject({ header: mesa(3), openedBy: sofi });
    expect(totalOf(tablet.store.getState(), "mesa-3")).toBe(5000);
  });

  it("[A] Una comanda enviada desde un teléfono aparece en Cocina", async () => {
    const server = fakeServer();
    const tablet = await online("tablet", server);
    const phone = await online("telefono", server);
    await phone.capture(sofi, saveMesa3(latte));
    await phone.capture(sofi, (state, own) =>
      sendComanda(state, own, { orderId: "mesa-3", comandaId: "c-1" }),
    );
    await settled();
    expect(kitchenComandas(tablet.store.getState())).toMatchObject([
      { header: mesa(3), status: "queued", lines: [{ name: latte.name }] },
    ]);
  });

  it("[A] Al reconectar llega sólo lo que faltaba", async () => {
    const server = fakeServer(paidAccounts(4).slice(0, 10));
    const tablet = await device("tablet", server, []);
    await tablet.business.keepSession(ACCOUNT);
    await tablet.backup.catchUp();
    expect(tablet.store.receivedUpTo()).toBe(10);

    server.setReachable(false);
    await expect(tablet.backup.catchUp()).rejects.toThrow();
    server.setReachable(true);
    for (const batch of paidAccounts(5).slice(10, 13)) await server.push(batch);
    server.askedAfter.length = 0;
    await tablet.backup.catchUp();
    await tablet.backup.catchUp();
    expect(server.askedAfter).toEqual([10, 13]);
    expect(tablet.store.receivedUpTo()).toBe(13);
    expect(tablet.store.getState()).toEqual(replay(server.log()));
  });

  it("[A] Recibir mi propia operación no la duplica", async () => {
    const tablet = await registeredDevice();
    await tablet.newSale();
    const shown = tablet.store.getState();
    const redrawn = vi.fn();
    tablet.store.subscribe(redrawn);
    await tablet.backup.catchUp();
    expect(tablet.store.receivedUpTo()).toBe(tablet.server.log().length);
    expect(tablet.store.getState()).toEqual(shown);
    expect(redrawn).not.toHaveBeenCalled();
    const [sale, ...others] = closedSales(tablet.store.getState());
    expect(sale.sale?.settlement.netCents).toBe(5000);
    expect(others).toEqual([]);

    await tablet.reopen();
    const reopened = await PosStore.open(tablet.storage);
    expect(closedSales(reopened.getState())).toHaveLength(1);
  });

  it("[A] Lo pendiente se conserva al recibir operaciones ajenas", async () => {
    const server = fakeServer();
    const tablet = await registeredDevice(server);
    const phone = await registeredDevice(server, "telefono");
    await tablet.newSale();
    const pending = tablet.store.pendingBatches();
    expect(pending).toHaveLength(2);
    await phone.capture(sofi, saveMesa3());
    await phone.backup.sync();

    server.push = async () => {
      throw new TypeError("Failed to fetch");
    };
    await tablet.backup.catchUp();
    expect(openOrders(tablet.store.getState())).toMatchObject([
      { header: mesa(3) },
    ]);
    expect(closedSales(tablet.store.getState())).toHaveLength(1);
    expect(tablet.store.pendingBatches()).toEqual(pending);
  });

  it("[A] El orden lo decide el servidor, no el reloj", async () => {
    const server = fakeServer();
    const tablet = await registeredDevice(server);
    const phone = await registeredDevice(server, "telefono");
    await tablet.capture(admin, latteAt(7000));
    await phone.capture(admin, (state, own) => ({
      ...latteAt(6800)(state, own),
      at: "2026-11-15T10:10:00.000-06:00",
    }));
    await phone.backup.sync();
    await tablet.backup.sync();
    await phone.backup.sync();
    for (const { store } of [tablet, phone]) {
      expect(priceOfLatte(store.getState())).toBe(7000);
    }
    expect(phone.store.getState()).toEqual(tablet.store.getState());
  });

  it("[A] Un cambio de precio de otro dispositivo no toca lo ya capturado", async () => {
    const server = fakeServer();
    const tablet = await registeredDevice(server);
    const phone = await registeredDevice(server, "telefono");
    await phone.capture(sofi, saveMesa3(latte));
    await tablet.capture(admin, latteAt(7000));
    await tablet.backup.sync();
    await phone.backup.sync();
    expect(priceOfLatte(phone.store.getState())).toBe(7000);
    expect(totalOf(phone.store.getState(), "mesa-3")).toBe(6500);
  });

  it("[A] Sin avisos en tiempo real también se pone al día", async () => {
    const server = fakeServer();
    server.setAnnouncing(false);
    const tablet = await online("tablet", server);
    const phone = await online("telefono", server);
    await phone.capture(sofi, saveMesa3());
    await settled();
    expect(server.log().at(-1)?.deviceId).toBe("telefono");
    expect(openOrders(tablet.store.getState())).toEqual([]);
    await vi.advanceTimersByTimeAsync(HALF_MINUTE);
    expect(openOrders(tablet.store.getState())).toHaveLength(1);
  });

  it("[A] Un fallo al recibir no impide vender", async () => {
    const server = fakeServer();
    const tablet = await online("tablet", server);
    server.batchesAfter = async () => {
      throw new TypeError("Failed to fetch");
    };
    server.push = async () => {
      throw new TypeError("Failed to fetch");
    };
    await tablet.newSale();
    await vi.advanceTimersByTimeAsync(HALF_MINUTE);
    const [sale] = closedSales(tablet.store.getState());
    expect(sale.sale?.settlement.netCents).toBe(5000);
    expect(tablet.store.pendingBatches()).toHaveLength(2);
    expect(tablet.store.getProblem()).toBeNull();
  });
});

describe("EVL-209 [A] Dos dispositivos que se cruzan", () => {
  it("reaches the same verdict on both when they charge the same account", async () => {
    const server = fakeServer();
    const tablet = await registeredDevice(server);
    const phone = await registeredDevice(server, "telefono");
    const { orderId } = await tablet.openAccount();
    await tablet.backup.sync();
    await phone.backup.sync();
    await phone.charge(orderId);
    await tablet.charge(orderId);
    expect(tablet.store.getState().held).toEqual([]);
    await phone.backup.sync();
    await tablet.backup.sync();
    await phone.backup.sync();
    for (const { store } of [tablet, phone]) {
      const state = store.getState();
      expect(state.orders[orderId].sale?.paymentId).toMatch(/^telefono/);
      expect(state.held).toMatchObject([{ batch: { deviceId: "tablet" } }]);
    }
    expect(phone.store.getState()).toEqual(tablet.store.getState());
  });

  it("gives each device its own folios after receiving those of the others", async () => {
    const server = fakeServer();
    const tablet = await registeredDevice(server);
    const phone = await registeredDevice(server, "telefono");
    for (let count = 0; count < 3; count += 1) await tablet.newAccount();
    await tablet.backup.sync();
    await phone.backup.sync();
    expect(await phone.newAccount()).toBe("B-0001");
    await phone.backup.sync();
    await tablet.backup.sync();
    expect(await tablet.newAccount()).toBe("A-0004");
  });
});

describe("EVL-209 [A] Lo que se guarda al recibir", () => {
  it("asks page by page and continues where it stopped", async () => {
    const server = fakeServer(paidAccounts(3), { pageSize: 4 });
    const tablet = await device("tablet", server, []);
    await tablet.business.keepSession(ACCOUNT);
    const { batchesAfter } = server;
    server.batchesAfter = async (serverSeq) => {
      if (serverSeq === 4) throw new TypeError("Failed to fetch");
      return batchesAfter(serverSeq);
    };
    await expect(tablet.backup.catchUp()).rejects.toThrow();
    expect(tablet.store.receivedUpTo()).toBe(4);

    const reopened = await PosStore.open(tablet.storage);
    expect(reopened.receivedUpTo()).toBe(4);
    server.batchesAfter = batchesAfter;
    await tablet.backup.catchUp();
    expect(server.askedAfter).toEqual([0, 4, 8]);
    expect(closedSales(tablet.store.getState())).toHaveLength(3);
  });

  it("does not send again an operation it received back without its confirmation", async () => {
    const tablet = await registeredDevice();
    await tablet.newAccount();
    tablet.server.loseAnswers(true);
    await tablet.backup.sync();
    expect(tablet.store.hasPending()).toBe(true);
    tablet.server.loseAnswers(false);
    const page = await tablet.server.batchesAfter(tablet.store.receivedUpTo());
    await tablet.store.receive(page.batches);
    expect(tablet.store.hasPending()).toBe(false);

    const reopened = await PosStore.open(tablet.storage);
    expect(reopened.hasPending()).toBe(false);
  });

  it("stores nothing it cannot read and goes on selling", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [first, second] = paidAccounts(1);
    const server = fakeServer([
      ownerCreated,
      first,
      fromNewerVersion("nueva"),
      second,
    ]);
    const tablet = await device("tablet", server);
    await tablet.business.keepSession(ACCOUNT);
    await expect(tablet.backup.catchUp()).rejects.toThrow();
    expect(tablet.store.receivedUpTo()).toBe(2);
    expect(tablet.store.getProblem()).toBeNull();
    await tablet.newSale();
    expect(closedSales(tablet.store.getState())).toHaveLength(1);
    const reopened = await PosStore.open(tablet.storage);
    expect(closedSales(reopened.getState())).toHaveLength(1);
  });

  it("keeps its own operation when the server has another with the same identifier", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const foreign: CommandBatch = {
      ...meta("tablet-op-2", luis),
      events: [{ type: "tables-configured", count: 3 }],
    };
    const server = fakeServer([ownerCreated, foreign]);
    const tablet = await device("tablet", server);
    await connect(tablet);
    await tablet.capture(luis, saveMesa3());
    expect(tablet.store.pendingBatches().at(-1)?.commandId).toBe("tablet-op-2");
    await expect(tablet.backup.catchUp()).rejects.toThrow();
    expect(openOrders(tablet.store.getState())).toHaveLength(1);
    expect(tablet.store.hasPending()).toBe(true);
    expect(tablet.store.receivedUpTo()).toBe(1);
  });

  it("receives nothing without a session or from another business", async () => {
    const server = fakeServer(paidAccounts(1));
    const tablet = await device("tablet", server);
    await expect(tablet.backup.catchUp()).rejects.toThrow();
    await tablet.business.keepSession("otro-negocio");
    await expect(tablet.backup.catchUp()).rejects.toThrow();
    expect(server.askedAfter).toEqual([]);
    expect(closedSales(tablet.store.getState())).toEqual([]);
  });

  it("asks again when Karma comes back to the screen", async () => {
    const server = fakeServer();
    server.setAnnouncing(false);
    const tablet = await online("tablet", server);
    const phone = await registeredDevice(server, "telefono");
    await phone.capture(sofi, saveMesa3());
    await phone.backup.sync();
    expect(openOrders(tablet.store.getState())).toEqual([]);
    window.dispatchEvent(new Event("visibilitychange"));
    await settled();
    expect(openOrders(tablet.store.getState())).toHaveLength(1);
  });

  async function saleMissedWhileOffline() {
    const server = fakeServer();
    const tablet = await online("tablet", server);
    const phone = await registeredDevice(server, "telefono");
    server.setAnnouncing(false);
    await phone.capture(sofi, saveMesa3());
    await phone.backup.sync();
    server.setReachable(false);
    await vi.advanceTimersByTimeAsync(HALF_MINUTE * 4);
    expect(openOrders(tablet.store.getState())).toEqual([]);
    return { server, tablet };
  }

  it("asks again within seconds when the network is announced before it answers", async () => {
    const { server, tablet } = await saleMissedWhileOffline();
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(2000);
    server.setReachable(true);
    expect(openOrders(tablet.store.getState())).toEqual([]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(openOrders(tablet.store.getState())).toHaveLength(1);
  });

  it("asks for what it missed when the live notices return", async () => {
    const { server, tablet } = await saleMissedWhileOffline();
    server.setReachable(true);
    server.resumeAnnouncing();
    await settled();
    expect(openOrders(tablet.store.getState())).toHaveLength(1);
  });

  it("asks once for each operation, own or foreign", async () => {
    const server = fakeServer();
    const tablet = await online("tablet", server);
    server.askedAfter.length = 0;
    await tablet.newAccount();
    await settled();
    expect(server.askedAfter).toHaveLength(1);
    await server.push(paidAccounts(1)[0]);
    await settled();
    expect(server.askedAfter).toHaveLength(2);
  });
});

describe("EVL-209 [B] Un solo equipo", () => {
  const NO_ONE: CommandBatch[] = [];

  const createdOn = (deviceId: string, user: User): CommandBatch => ({
    ...meta(`${deviceId}-crear-${user.userId}`, admin),
    deviceId,
    events: [{ type: "user-created", user }],
  });

  it("[B] Carlos configurado en dos dispositivos queda como un solo Admin", async () => {
    const server = fakeServer();
    const tablet = await device("tablet", server, [
      createdOn("tablet", { ...owner, pinDigest: "7391" }),
    ]);
    const phone = await device("telefono", server, [
      createdOn("telefono", { ...owner, pinDigest: "8264" }),
    ]);
    await connect(tablet);
    await connect(phone);
    await tablet.backup.sync();
    await phone.backup.sync();
    await tablet.backup.sync();
    for (const { store } of [tablet, phone]) {
      expect(store.getState().users).toEqual([{ ...owner, pinDigest: "8264" }]);
    }
  });

  it("[B] La misma persona creada en dos dispositivos no se une sola", async () => {
    const server = fakeServer();
    const tablet = await registeredDevice(server);
    const phone = await registeredDevice(server, "telefono");
    const sofiOn = (deviceId: string): User => ({
      userId: `sofi-${deviceId}`,
      name: "Sofi",
      role: "mesero",
      pinDigest: "4821",
      active: true,
    });
    await phone.store.commit(createdOn("telefono", sofiOn("telefono")));
    await tablet.store.commit(createdOn("tablet", sofiOn("tablet")));
    await tablet.backup.sync();
    await phone.backup.sync();
    await tablet.backup.sync();
    for (const { store } of [tablet, phone]) {
      const { users } = store.getState();
      expect(users.map(({ userId }) => userId)).toEqual([
        ACCOUNT,
        "sofi-tablet",
        "sofi-telefono",
      ]);
      expect(findUserByPinDigest(users, "4821")?.userId).toBe("sofi-tablet");
    }
  });

  it("gives a new device its own letter although it has nothing to send", async () => {
    const server = fakeServer();
    const tablet = await registeredDevice(server);
    await tablet.newSale();
    await tablet.backup.sync();
    const phone = await device("telefono", server, NO_ONE);
    stops.push(phone.backup.start());
    await phone.business.keepSession(ACCOUNT);
    await settled();
    expect(phone.store.getState().users).toEqual([owner]);
    expect(await phone.newAccount()).toBe("B-0001");
    await settled();
    expect(server.devices).toEqual(["tablet", "telefono"]);
    expect(phone.store.hasPending()).toBe(false);
  });
});

describe("EVL-209 [A] Dos pestañas", () => {
  async function twoTabs(change: Partial<JournalStorage> = {}) {
    const storage = createMemoryStorage([ownerCreated]);
    const first = await PosStore.open(storage);
    const second = await PosStore.open({ ...storage, ...change });
    return { first, second };
  }

  const received = () =>
    paidAccounts(1).map((batch, index) => ({ serverSeq: index + 1, batch }));

  it("shows in one tab what the other received", async () => {
    const { first, second } = await twoTabs();
    await first.receive(received());
    await settled();
    expect(closedSales(second.getState())).toHaveLength(1);
    expect(second.receivedUpTo()).toBe(3);
    expect(second.getState()).toEqual(first.getState());
  });

  it("decides on what another tab received even before hearing about it", async () => {
    const { first, second } = await twoTabs({
      subscribeToReceived: () => () => {},
    });
    await first.receive(received());
    expect(closedSales(second.getState())).toEqual([]);
    const state = await second.run((current) =>
      saveOrder(current, meta("propia", luis), {
        orderId: "propia",
        header: mesa(4),
        lines: linesOf([americano]),
      }),
    );
    expect(closedSales(state)).toHaveLength(1);
    expect(state.orders.propia.folio).toBe("A-0002");
  });

  it("puts in place what the other tab saved and received back", async () => {
    const { first, second } = await twoTabs({
      subscribe: () => () => {},
      subscribeToReceived: () => () => {},
    });
    const own = saveOrder(first.getState(), meta("propia", luis), {
      orderId: "propia",
      header: mesa(4),
      lines: linesOf([americano]),
    });
    await first.commit(own);
    await first.receive([
      { serverSeq: 1, batch: paidAccounts(1)[0] },
      { serverSeq: 2, batch: own },
    ]);
    await second.refresh();
    expect(second.getState()).toEqual(first.getState());
    expect(Object.keys(second.getState().orders)).toEqual([
      "cuenta-1",
      "propia",
    ]);
    expect(second.hasPending()).toBe(true);
  });
});

it("opens and receives quickly with months of sales from every device", async () => {
  vi.useRealTimers();
  const storage = createMemoryStorage([ownerCreated]);
  const store = await PosStore.open(storage);
  const months = paidAccounts(1200).map((batch, index) => ({
    serverSeq: index + 1,
    batch,
  }));
  await store.receive(months);
  const start = performance.now();
  await store.receive([
    {
      serverSeq: 9000,
      batch: saveOrder(replay([]), meta("ajena", sofi), {
        orderId: "ajena",
        header: mesa(3),
        lines: linesOf([americano]),
      }),
    },
  ]);
  expect(performance.now() - start).toBeLessThan(500);
  const opening = performance.now();
  const reopened = await PosStore.open(storage);
  expect(performance.now() - opening).toBeLessThan(2500);
  expect(Object.keys(reopened.getState().orders)).toHaveLength(1201);
});
