import type { User } from "../domain/access.ts";
import { closeSale } from "../domain/checkout.ts";
import { saveOrder } from "../domain/commands.ts";
import type {
  Actor,
  CommandBatch,
  CommandMeta,
  PosState,
} from "../domain/journal.ts";
import {
  admin,
  americano,
  catalog,
  linesOf,
  luis,
  meta,
  mostrador,
  sofi,
} from "../domain/testing.ts";
import { Backup } from "./backup.ts";
import { fakeConnection } from "./fake-connection.ts";
import { fakeServer } from "./fake-server.ts";
import { PosStore, createMemoryStorage } from "./pos-store.ts";

export const ACCOUNT = "cuenta-carlos";

export const owner: User = {
  userId: ACCOUNT,
  name: "Carlos",
  role: "admin",
  pinDigest: "digest",
  active: true,
};

export const ownerCreated: CommandBatch = {
  ...meta("crear-admin", admin),
  events: [{ type: "user-created", user: owner }],
};

export async function device(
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
  async function charge(orderId: string) {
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
  async function newSale() {
    const { orderId } = await openAccount();
    await charge(orderId);
  }
  const capture = (
    actor: Actor,
    decide: (state: PosState, meta: CommandMeta) => CommandBatch,
  ) => {
    operations += 1;
    const own = { ...meta(`${deviceId}-op-${operations}`, actor), deviceId };
    return store.run((state) => decide(state, own));
  };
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
    openAccount,
    charge,
    newAccount,
    newSale,
    capture,
    reopen,
  };
}

export type Device = Awaited<ReturnType<typeof device>>;

export async function connect({ business, backup }: Device) {
  await business.keepSession(ACCOUNT);
  await backup.register();
}

export async function registeredDevice(
  server = fakeServer(),
  deviceId = "tablet",
) {
  const tablet = await device(deviceId, server);
  await connect(tablet);
  await tablet.backup.sync();
  server.pushed.length = 0;
  return tablet;
}
