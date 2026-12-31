// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "../domain/access.ts";
import { closeSale, closedSales } from "../domain/checkout.ts";
import { saveOrder } from "../domain/commands.ts";
import { UNKNOWN_DEVICE, folioLetterOf } from "../domain/devices.ts";
import { replay } from "../domain/journal.ts";
import type { CommandBatch } from "../domain/journal.ts";
import {
  admin,
  americano,
  capturedOn,
  catalog,
  linesOf,
  luis,
  meta,
  mostrador,
  paidAccounts,
  sofi,
} from "../domain/testing.ts";
import { Backup } from "./backup.ts";
import { fakeConnection } from "./fake-connection.ts";
import { fakeServer } from "./fake-server.ts";
import { PosStore, createMemoryStorage } from "./pos-store.ts";

const ACCOUNT = "cuenta-carlos";

const owner: User = {
  userId: ACCOUNT,
  name: "Carlos",
  role: "admin",
  pinDigest: "digest",
  active: true,
};

const ownerCreated: CommandBatch = {
  ...meta("crear-admin", admin),
  events: [{ type: "user-created", user: owner }],
};

async function device(
  deviceId: string,
  server = fakeServer(),
  journal: CommandBatch[] = [ownerCreated],
) {
  let operations = 0;
  const business = fakeConnection({ kept: null });
  const storage = createMemoryStorage(journal);
  const store = await PosStore.open(storage);
  const backup = new Backup({
    store,
    business,
    server,
    metaFor: (actor) => {
      operations += 1;
      return { ...meta(`${deviceId}-op-${operations}`, actor), deviceId };
    },
  });
  async function openAccount() {
    operations += 1;
    const id = `${deviceId}-cuenta-${operations}`;
    const state = await store.run((current) =>
      saveOrder(
        current,
        { ...meta(id, sofi), deviceId },
        { orderId: id, header: mostrador, lines: linesOf([americano]) },
      ),
    );
    return state.orders[id];
  }
  const newAccount = async () => (await openAccount()).folio;
  async function newSale() {
    const { orderId } = await openAccount();
    operations += 1;
    const id = `${deviceId}-cobro-${operations}`;
    await store.run((current) =>
      closeSale(
        current,
        { ...meta(id, luis), deviceId },
        {
          orderId,
          tipCents: 0,
          payment: { method: "cash", receivedCents: 5000 },
        },
        catalog.taxRateBps,
      ),
    );
  }
  async function reopen() {
    const reopened = await PosStore.open(storage);
    return new Backup({
      store: reopened,
      business,
      server,
      metaFor: (actor) => ({ ...meta("sin-usar", actor), deviceId }),
    });
  }
  return {
    store,
    storage,
    backup,
    business,
    server,
    newAccount,
    newSale,
    reopen,
  };
}

type Device = Awaited<ReturnType<typeof device>>;

async function connect({ business, backup }: Device) {
  await business.keepSession(ACCOUNT);
  await backup.register();
}

describe("EVL-208 [B] Registro del dispositivo", () => {
  it("[B] Cada dispositivo usa su propia letra", async () => {
    const server = fakeServer();
    const tablet = await device("tablet", server);
    const phone = await device("telefono", server);
    await connect(tablet);
    await connect(phone);
    expect(await phone.newAccount()).toBe("B-0001");
    expect(await tablet.newAccount()).toBe("A-0001");
  });

  it("[B] Iniciar sesión otra vez conserva la letra", async () => {
    const server = fakeServer();
    await server.registerDevice("tablet");
    const phone = await device("telefono", server);
    await connect(phone);
    await phone.newAccount();
    phone.business.closeSession();
    await connect(phone);
    expect(await phone.newAccount()).toBe("B-0002");
    const registrations = phone.store
      .pendingBatches()
      .flatMap(({ events }) => events)
      .filter(({ type }) => type === "device-registered");
    expect(registrations).toHaveLength(1);
  });

  it("[B] Dos dispositivos que se registran a la vez reciben letras distintas", async () => {
    const server = fakeServer();
    const phones = await Promise.all([
      device("telefono-1", server),
      device("telefono-2", server),
    ]);
    await Promise.all(phones.map(connect));
    const folios = await Promise.all(phones.map((phone) => phone.newAccount()));
    expect(folios.sort()).toEqual(["A-0001", "B-0001"]);
  });

  it("keeps the session and sells with the A when the registration does not arrive", async () => {
    const server = fakeServer();
    await server.registerDevice("tablet");
    const phone = await device("telefono", server);
    server.setReachable(false);
    await connect(phone);
    expect(phone.business.isConnected()).toBe(true);
    expect(await phone.newAccount()).toBe("A-0001");

    server.setReachable(true);
    expect(await phone.backup.register()).toBe(true);
    expect(await phone.newAccount()).toBe("B-0001");
  });

  it("registers nothing without a session or for an account it does not know", async () => {
    const phone = await device("telefono");
    expect(await phone.backup.register()).toBe(false);
    await phone.business.keepSession("otro-negocio");
    expect(await phone.backup.register()).toBe(false);
    expect(phone.server.devices).toEqual([]);
  });

  it("does not register a device that cannot be recognised", async () => {
    const phone = await device(UNKNOWN_DEVICE);
    await connect(phone);
    expect(phone.server.devices).toEqual([]);
    expect(folioLetterOf(phone.store.getState(), UNKNOWN_DEVICE)).toBeNull();
  });

  it("signs the registration with the business account", async () => {
    const phone = await device("telefono");
    await connect(phone);
    expect(phone.store.pendingBatches().at(-1)).toMatchObject({
      deviceId: "telefono",
      actor: { userId: ACCOUNT, name: "Carlos", role: "admin" },
      events: [
        { type: "device-registered", deviceId: "telefono", letter: "A" },
      ],
    });
  });
});

const idsOf = (batches: readonly CommandBatch[]) =>
  batches.map(({ commandId }) => commandId);

async function registeredDevice(server = fakeServer()) {
  const tablet = await device("tablet", server);
  await connect(tablet);
  await tablet.backup.send();
  server.pushed.length = 0;
  return tablet;
}

describe("EVL-208 [C] Envío de operaciones", () => {
  it("[C] Sólo el acuse del servidor marca sincronizado", async () => {
    const tablet = await registeredDevice();
    await tablet.newSale();
    const [save, charge] = tablet.store.pendingBatches();
    const { push } = tablet.server;
    tablet.server.push = async (batch) => {
      if (batch.commandId === charge.commandId) throw new TypeError("offline");
      return push(batch);
    };
    await tablet.backup.send();
    expect(tablet.store.pendingBatches()).toEqual([charge]);
    expect(
      await tablet.storage.acknowledgedAmong([
        save.commandId,
        charge.commandId,
      ]),
    ).toEqual([save.commandId]);
  });

  it("[C] Reconectar envía cada operación una sola vez", async () => {
    const tablet = await registeredDevice();
    tablet.server.setReachable(false);
    for (let sale = 0; sale < 5; sale += 1) await tablet.newSale();
    await tablet.backup.send();
    expect(tablet.store.pendingBatches()).toHaveLength(10);

    tablet.server.setReachable(true);
    await Promise.all([tablet.backup.send(), tablet.backup.send()]);
    expect(closedSales(replay(tablet.server.log()))).toHaveLength(5);
    expect(tablet.store.pendingBatches()).toEqual([]);
    expect(tablet.store.hasPending()).toBe(false);
    expect(new Set(tablet.server.pushed).size).toBe(10);
    expect(tablet.server.pushed).toHaveLength(10);
  });

  it("[C] Un acuse perdido no duplica la venta", async () => {
    const tablet = await registeredDevice();
    await tablet.newSale();
    tablet.server.loseAnswers(true);
    await tablet.backup.send();
    await tablet.backup.send();
    expect(tablet.store.pendingBatches()).toHaveLength(2);

    tablet.server.loseAnswers(false);
    await tablet.backup.send();
    expect(tablet.store.pendingBatches()).toEqual([]);
    const [sale, ...others] = closedSales(replay(tablet.server.log()));
    expect(sale.sale?.settlement.netCents).toBe(5000);
    expect(others).toEqual([]);
  });

  it("[C] Reabrir no reenvía lo confirmado", async () => {
    const tablet = await registeredDevice();
    for (let sale = 0; sale < 5; sale += 1) await tablet.newSale();
    await tablet.backup.send();
    await tablet.newAccount();
    const [pending] = tablet.store.pendingBatches();
    tablet.server.pushed.length = 0;

    const reopened = await tablet.reopen();
    await reopened.send();
    expect(tablet.server.pushed).toEqual([pending.commandId]);
  });

  it("[C] Se envía también lo capturado antes de este cambio", async () => {
    const sales = paidAccounts(12);
    const known = [ownerCreated, ...sales];
    const open = capturedOn(
      "tablet",
      known,
      ...["13", "14"].map(
        (id) => (state: ReturnType<typeof replay>) =>
          saveOrder(state, meta(`guardar-${id}`, luis, "11:30"), {
            orderId: `cuenta-${id}`,
            header: mostrador,
            lines: linesOf([americano]),
          }),
      ),
    );
    const before = [...known, ...open];
    const tablet = await device("tablet", fakeServer(), before);
    await connect(tablet);
    await tablet.backup.send();

    expect(tablet.server.log().slice(0, before.length)).toEqual(before);
    const uploaded = replay(tablet.server.log());
    expect(closedSales(uploaded)).toHaveLength(12);
    expect(Object.values(uploaded.orders).map(({ folio }) => folio)).toEqual(
      Array.from(
        { length: 14 },
        (_, index) => `A-${String(index + 1).padStart(4, "0")}`,
      ),
    );
    expect(uploaded).toEqual(tablet.store.getState());
  });

  it("[C] Enviar no detiene la venta", async () => {
    vi.stubGlobal("window", new EventTarget());
    const tablet = await registeredDevice();
    tablet.server.push = () => new Promise(() => {});
    const stop = tablet.backup.start();
    await tablet.newSale();
    await tablet.newSale();
    expect(closedSales(tablet.store.getState())).toHaveLength(2);
    expect(tablet.store.pendingBatches()).toHaveLength(4);
    stop();
  });

  it("[C] Un identificador repetido con otro contenido detiene el envío", async () => {
    const tablet = await registeredDevice();
    const save = (orderId: string, commandId: string) =>
      tablet.store.run((state) =>
        saveOrder(
          state,
          { ...meta(commandId, sofi), deviceId: "tablet" },
          { orderId, header: mostrador, lines: linesOf([americano]) },
        ),
      );
    const foreign: CommandBatch = {
      ...meta("op-123", luis, "09:00"),
      events: [{ type: "tables-configured", count: 3 }],
    };
    await tablet.server.push(foreign);
    await save("o-1", "op-123");
    await save("o-2", "op-124");
    await tablet.backup.send();

    expect(tablet.server.log().at(-1)).toEqual(foreign);
    expect(idsOf(tablet.store.pendingBatches())).toEqual(["op-123", "op-124"]);
    expect(tablet.server.pushed).not.toContain("op-124");
  });

  it("sends nothing without a session or before the device has its letter", async () => {
    const tablet = await device("tablet");
    await tablet.newAccount();
    await tablet.backup.send();
    expect(tablet.server.pushed).toEqual([]);

    await tablet.business.keepSession(ACCOUNT);
    tablet.server.registerDevice = async () => {
      throw new TypeError("Failed to fetch");
    };
    await tablet.backup.send();
    expect(tablet.server.pushed).toEqual([]);
  });

  it("does not send what another tab already confirmed", async () => {
    const tablet = await registeredDevice();
    const otherTab = await tablet.reopen();
    await tablet.newSale();
    await tablet.backup.send();
    await otherTab.send();
    expect(tablet.server.pushed).toHaveLength(2);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EVL-208 [C] Dos pestañas", () => {
  it("does not send what the other tab confirmed while this one hears late", async () => {
    const tablet = await registeredDevice();
    const held: (() => void)[] = [];
    let late = false;
    const store = await PosStore.open({
      ...tablet.storage,
      subscribe: (listener) =>
        tablet.storage.subscribe((...heard) => {
          if (late) held.push(() => listener(...heard));
          else listener(...heard);
        }),
    });
    const otherTab = new Backup({
      store,
      server: tablet.server,
      business: {
        ...tablet.business,
        accountId: async () => {
          for (const hear of held.splice(0)) hear();
          return ACCOUNT;
        },
      },
      metaFor: (actor) => ({ ...meta("sin-usar", actor), deviceId: "tablet" }),
    });
    await tablet.newAccount();
    late = true;
    await tablet.newAccount();
    await tablet.backup.send();
    expect(store.hasPending()).toBe(true);
    await otherTab.send();
    expect(tablet.server.pushed).toHaveLength(2);
    expect(store.hasPending()).toBe(false);
  });
});

describe("EVL-208 [C] Cuándo se envía", () => {
  const HALF_MINUTE = 30_000;
  let stop = () => {};

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  async function startedDevice() {
    const browser = new EventTarget();
    vi.stubGlobal("window", browser);
    const tablet = await registeredDevice();
    vi.useFakeTimers();
    return { ...tablet, browser };
  }

  const settled = () => vi.advanceTimersByTimeAsync(0);

  it("sends on opening and after each operation", async () => {
    const tablet = await startedDevice();
    await tablet.newAccount();
    stop = tablet.backup.start();
    await settled();
    expect(tablet.store.hasPending()).toBe(false);
    await tablet.newSale();
    await settled();
    expect(tablet.store.hasPending()).toBe(false);
  });

  it("sends as soon as the network or the session returns", async () => {
    const tablet = await startedDevice();
    stop = tablet.backup.start();
    tablet.server.setReachable(false);
    await tablet.newAccount();
    await settled();
    expect(tablet.store.hasPending()).toBe(true);
    tablet.server.setReachable(true);
    tablet.browser.dispatchEvent(new Event("online"));
    await settled();
    expect(tablet.store.hasPending()).toBe(false);

    tablet.business.closeSession();
    await tablet.newAccount();
    await settled();
    expect(tablet.store.hasPending()).toBe(true);
    await tablet.business.keepSession(ACCOUNT);
    await settled();
    expect(tablet.store.hasPending()).toBe(false);
  });

  it("tries every 30 seconds only while something is pending", async () => {
    const tablet = await startedDevice();
    stop = tablet.backup.start();
    tablet.server.setReachable(false);
    await tablet.newAccount();
    await vi.advanceTimersByTimeAsync(HALF_MINUTE * 2);
    expect(tablet.store.hasPending()).toBe(true);
    tablet.server.setReachable(true);
    await vi.advanceTimersByTimeAsync(HALF_MINUTE - 1000);
    expect(tablet.store.hasPending()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tablet.store.hasPending()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("checks the session on opening even with nothing to send", async () => {
    const tablet = await startedDevice();
    expect(tablet.store.hasPending()).toBe(false);
    const accountId = vi.spyOn(tablet.business, "accountId");
    stop = tablet.backup.start();
    await settled();
    expect(accountId).toHaveBeenCalled();
  });

  it("stops sending when it is told to", async () => {
    const tablet = await startedDevice();
    tablet.backup.start()();
    await settled();
    await tablet.newAccount();
    tablet.browser.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(HALF_MINUTE * 2);
    expect(tablet.store.hasPending()).toBe(true);
  });
});
