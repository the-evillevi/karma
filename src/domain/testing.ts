import rawCatalog from "../../catalog/catalog.json";
import { findProduct, parseCatalog } from "./catalog.ts";
import type { Catalog, Product } from "./catalog.ts";
import { closeSale } from "./checkout.ts";
import { sendComanda } from "./comanda.ts";
import { saveOrder } from "./commands.ts";
import { applyBatch, emptyState, replay } from "./journal.ts";
import type {
  Actor,
  CommandBatch,
  CommandMeta,
  OrderHeader,
  PosEvent,
  PosState,
} from "./journal.ts";
import { addLine } from "./order.ts";
import type { LineModifier, OrderLine } from "./order.ts";

export const catalog = parseCatalog(rawCatalog);

export function product(sku: string): Product {
  const found = findProduct(catalog, sku);
  if (!found) throw new Error(`No product ${sku}`);
  return found;
}

export const americano = product("52000822146");
export const latte = product("52000822148");
export const brownie = product("52000822189");
export const teNegro = product("52000822180");

export const amareto: LineModifier = {
  groupId: "shot",
  groupName: "Shot de sabor",
  optionId: "amareto",
  name: "Amareto",
  priceDeltaCents: 1000,
};

export function withoutGroup(base: Catalog, groupId: string): Catalog {
  return {
    ...base,
    modifierGroups: base.modifierGroups.filter((group) => group.id !== groupId),
    products: base.products.map((item) => ({
      ...item,
      modifierGroupIds: item.modifierGroupIds.filter((id) => id !== groupId),
    })),
  };
}

export const admin: Actor = { userId: "u-admin", name: "Admin", role: "admin" };
export const luis: Actor = { userId: "u-luis", name: "Luis", role: "barra" };
export const sofi: Actor = { userId: "u-sofi", name: "Sofi", role: "mesero" };

const NO_CUSTOMER = { name: "", phone: "", address: "" };

export function mesa(table: number): OrderHeader {
  return { type: "mesa", table, customer: NO_CUSTOMER };
}

export const mostrador: OrderHeader = {
  type: "mostrador",
  table: null,
  customer: NO_CUSTOMER,
};

export function meta(
  commandId: string,
  actor: Actor,
  time = "10:00",
): CommandMeta {
  return {
    commandId,
    at: `2026-11-15T${time}:00.000-06:00`,
    actor,
    deviceId: "caja-1",
  };
}

export function linesOf(
  ...entries: [Product, number?, LineModifier[]?, string?][]
): OrderLine[] {
  return entries.reduce<OrderLine[]>(
    (lines, [item, quantity = 1, modifiers = [], note = ""], index) =>
      addLine(lines, item, {
        lineId: `l${index + 1}`,
        quantity,
        modifiers,
        note,
      }),
    [],
  );
}

export function recoger(name: string, phone: string): OrderHeader {
  return {
    type: "recoger",
    table: null,
    customer: { name, phone, address: "" },
  };
}

export function entrega(
  name: string,
  phone: string,
  address: string,
): OrderHeader {
  return { type: "entrega", table: null, customer: { name, phone, address } };
}

export function rejectionOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof Error && error.name === "CommandRejectedError") {
      return (error as Error & { reason: string }).reason;
    }
    throw error;
  }
  return "not rejected";
}

export function journalOf(
  start: PosState,
  steps: ((state: PosState) => CommandBatch)[],
): CommandBatch[] {
  let state = start;
  return steps.map((step) => {
    const batch = step(state);
    state = applyBatch(state, batch);
    return batch;
  });
}

export function capturedOn(
  deviceId: string,
  known: readonly CommandBatch[],
  ...steps: ((state: PosState) => CommandBatch)[]
): CommandBatch[] {
  return journalOf(
    replay(known),
    steps.map((step) => (state) => ({ ...step(state), deviceId })),
  );
}

export function fromNewerVersion(commandId: string): CommandBatch {
  const event = { type: "event-of-a-newer-version" } as unknown as PosEvent;
  return { ...meta(commandId, luis), events: [event] };
}

export function received(batches: readonly CommandBatch[]): CommandBatch[] {
  return JSON.parse(JSON.stringify(batches)) as CommandBatch[];
}

export function paidAccounts(count: number): CommandBatch[] {
  return Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    const orderId = `cuenta-${id}`;
    return journalOf({ ...emptyState(), lastFolioNumbers: { A: index } }, [
      (state) =>
        saveOrder(state, meta(`guardar-${id}`, luis), {
          orderId,
          header: mostrador,
          lines: linesOf([americano, 2], [latte, 1, [amareto]], [brownie]),
        }),
      (state) =>
        sendComanda(state, meta(`enviar-${id}`, luis), {
          orderId,
          comandaId: `comanda-${id}`,
        }),
      (state) =>
        closeSale(
          state,
          meta(`cobrar-${id}`, luis),
          {
            orderId,
            tipCents: 0,
            payment: { method: "cash", receivedCents: 100000 },
          },
          1600,
        ),
    ]);
  }).flat();
}
