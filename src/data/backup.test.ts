// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { User } from "../domain/access.ts";
import { saveOrder } from "../domain/commands.ts";
import { UNKNOWN_DEVICE, folioLetterOf } from "../domain/devices.ts";
import type { CommandBatch } from "../domain/journal.ts";
import {
  admin,
  americano,
  linesOf,
  meta,
  mostrador,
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
  const store = await PosStore.open(createMemoryStorage(journal));
  const backup = new Backup({
    store,
    business,
    server,
    metaFor: (actor) => {
      operations += 1;
      return { ...meta(`${deviceId}-op-${operations}`, actor), deviceId };
    },
  });
  async function newAccount() {
    operations += 1;
    const id = `${deviceId}-cuenta-${operations}`;
    const state = await store.run((current) =>
      saveOrder(
        current,
        { ...meta(id, sofi), deviceId },
        { orderId: id, header: mostrador, lines: linesOf([americano]) },
      ),
    );
    return state.orders[id].folio;
  }
  return { store, backup, business, server, newAccount };
}

describe("EVL-208 [B] Registro del dispositivo", () => {
  it("[B] Cada dispositivo usa su propia letra", async () => {
    const server = fakeServer();
    const tablet = await device("tablet", server);
    const phone = await device("telefono", server);
    await tablet.backup.connect(ACCOUNT);
    await phone.backup.connect(ACCOUNT);
    expect(await phone.newAccount()).toBe("B-0001");
    expect(await tablet.newAccount()).toBe("A-0001");
  });

  it("[B] Iniciar sesión otra vez conserva la letra", async () => {
    const server = fakeServer();
    await server.registerDevice("tablet");
    const phone = await device("telefono", server);
    await phone.backup.connect(ACCOUNT);
    await phone.newAccount();
    phone.business.closeSession();
    await phone.backup.connect(ACCOUNT);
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
    await Promise.all(phones.map(({ backup }) => backup.connect(ACCOUNT)));
    const folios = await Promise.all(phones.map((phone) => phone.newAccount()));
    expect(folios.sort()).toEqual(["A-0001", "B-0001"]);
  });

  it("keeps the session and sells with the A when the registration does not arrive", async () => {
    const server = fakeServer();
    await server.registerDevice("tablet");
    const phone = await device("telefono", server);
    server.setReachable(false);
    await phone.backup.connect(ACCOUNT);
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
    await phone.backup.connect(ACCOUNT);
    expect(phone.server.devices).toEqual([]);
    expect(folioLetterOf(phone.store.getState(), UNKNOWN_DEVICE)).toBeNull();
  });

  it("signs the registration with the business account", async () => {
    const phone = await device("telefono");
    await phone.backup.connect(ACCOUNT);
    expect(phone.store.pendingBatches().at(-1)).toMatchObject({
      deviceId: "telefono",
      actor: { userId: ACCOUNT, name: "Carlos", role: "admin" },
      events: [
        { type: "device-registered", deviceId: "telefono", letter: "A" },
      ],
    });
  });
});
