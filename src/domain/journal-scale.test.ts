// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cancelLine, cancelOrder, voidSale } from "./cancellations.ts";
import { closeSale } from "./checkout.ts";
import {
  acknowledgeCancellation,
  advancePreparation,
  sendComanda,
} from "./comanda.ts";
import { saveOrder } from "./commands.ts";
import { applyBatch, emptyState, replay } from "./journal.ts";
import type { CommandBatch, PosEvent, PosState } from "./journal.ts";
import {
  addModifierOption,
  createCategory,
  createModifierGroup,
  createProduct,
  menuFor,
  moveCategory,
  moveProduct,
  setProductGroups,
  setProductPrice,
  updateCategory,
  updateModifierOption,
} from "./menu.ts";
import { markReviewed } from "./reviews.ts";
import { registerDevice } from "./devices.ts";
import { configureTables } from "./tables.ts";
import { createUser, registerAdmin, updateUser } from "./users.ts";
import {
  admin,
  americano,
  brownie,
  catalog,
  fromNewerVersion,
  journalOf,
  latte,
  linesOf,
  luis,
  mesa,
  meta,
  mostrador,
  paidAccounts,
  sofi,
} from "./testing.ts";

const save =
  (id: string, orderId: string, lines: Parameters<typeof linesOf>) =>
  (state: PosState): CommandBatch =>
    saveOrder(state, meta(id, sofi, "10:00"), {
      orderId,
      header: orderId === "mesa" ? mesa(3) : mostrador,
      lines: linesOf(...lines),
    });

const send =
  (id: string, orderId: string, comandaId: string) =>
  (state: PosState): CommandBatch =>
    sendComanda(state, meta(id, sofi, "10:05"), { orderId, comandaId });

const charge =
  (id: string, orderId: string, tipCents: number) =>
  (state: PosState): CommandBatch =>
    closeSale(
      state,
      meta(id, luis, "10:30"),
      {
        orderId,
        tipCents,
        payment: { method: "cash", receivedCents: 100000 },
      },
      1600,
    );

const beforeCharging = replay(
  journalOf(emptyState(), [save("guardar-pagada", "pagada", [[latte, 2]])]),
);

const aDayOfWork: ((state: PosState) => CommandBatch)[] = [
  (state) => configureTables(state, meta("mesas", admin), { count: 12 }),
  (state) => {
    const batch = registerDevice(state, meta("registrar", admin), {
      letter: "A",
    });
    if (!batch) throw new Error("The device was already registered");
    return batch;
  },
  (state) =>
    registerAdmin(state, meta("alta-admin", admin), { pinDigest: "h-7391" }),
  (state) =>
    createUser(state, meta("alta-sofi", admin), {
      userId: sofi.userId,
      name: sofi.name,
      role: sofi.role,
      pinDigest: "h-4821",
    }),
  (state) =>
    updateUser(state, meta("cambiar-sofi", admin), {
      userId: sofi.userId,
      pinDigest: "h-5555",
    }),
  save("guardar-mesa", "mesa", [[americano, 2], [brownie]]),
  send("enviar-mesa", "mesa", "comanda-mesa"),
  (state) =>
    advancePreparation(state, meta("preparar", sofi, "10:06"), {
      comandaId: "comanda-mesa",
      to: "preparing",
    }),
  save("agregar-mesa", "mesa", [[americano, 3], [brownie]]),
  send("enviar-mesa-2", "mesa", "comanda-mesa-2"),
  (state) =>
    cancelLine(state, meta("quitar-uno", admin, "10:10"), {
      orderId: "mesa",
      lineId: "l1",
      quantity: 1,
      reason: "Se equivocó",
    }),
  save("guardar-pagada", "pagada", [[latte, 2]]),
  send("enviar-pagada", "pagada", "comanda-pagada"),
  charge("cobrar-pagada", "pagada", 500),
  save("guardar-anulada", "anulada", [[americano]]),
  charge("cobrar-anulada", "anulada", 0),
  (state) =>
    voidSale(state, meta("anular", admin, "10:40"), {
      orderId: "anulada",
      refundMethod: "cash",
      reason: "Cobro doble",
    }),
  save("guardar-cancelada", "cancelada", [[brownie, 2]]),
  send("enviar-cancelada", "cancelada", "comanda-cancelada"),
  (state) =>
    cancelOrder(state, meta("cancelar", admin, "10:45"), {
      orderId: "cancelada",
      reason: "El cliente se fue",
    }),
  (state) =>
    acknowledgeCancellation(state, meta("enterado", sofi, "10:46"), {
      comandaId: "comanda-cancelada",
      cancellationId: state.comandas["comanda-cancelada"].cancellationId,
    }),
  () => charge("cobro-tarde", "pagada", 0)(beforeCharging),
  (state) =>
    markReviewed(state, meta("revisar", admin, "10:50"), {
      operationId: "cobro-tarde",
      reason: "Se devolvió",
    }),
  (state) =>
    setProductPrice(
      state,
      meta("precio", admin),
      { productId: americano.id, priceCents: 9900 },
      catalog,
    ),
  (state) =>
    createCategory(
      state,
      meta("categoria", admin),
      { categoryId: "temporada", name: "Temporada" },
      catalog,
    ),
  (state) =>
    updateCategory(
      state,
      meta("renombrar", admin),
      { categoryId: "temporada", name: "De temporada" },
      catalog,
    ),
  (state) =>
    moveCategory(
      state,
      meta("subir", admin),
      { categoryId: "temporada", direction: "up" },
      catalog,
    ),
  (state) =>
    createProduct(
      state,
      meta("producto", admin),
      {
        sku: "900",
        name: "Ponche",
        categoryId: "temporada",
        priceCents: 6000,
      },
      catalog,
    ),
  (state) =>
    moveProduct(
      state,
      meta("bajar", admin),
      { productId: americano.id, direction: "down" },
      catalog,
    ),
  (state) =>
    createModifierGroup(
      state,
      meta("grupo", admin),
      {
        groupId: "canela",
        name: "Canela",
        min: 0,
        max: 1,
        options: [{ optionId: "poca", name: "Poca", priceDeltaCents: 0 }],
      },
      catalog,
    ),
  (state) =>
    addModifierOption(
      state,
      meta("opcion", admin),
      {
        groupId: "canela",
        optionId: "mucha",
        name: "Mucha",
        priceDeltaCents: 300,
      },
      catalog,
    ),
  (state) =>
    updateModifierOption(
      state,
      meta("cambiar-opcion", admin),
      { groupId: "canela", optionId: "mucha", priceDeltaCents: 500 },
      catalog,
    ),
  (state) =>
    setProductGroups(
      state,
      meta("asignar", admin),
      { productId: "900", groupIds: ["canela"] },
      catalog,
    ),
];

const EVERY_EVENT: Record<PosEvent["type"], true> = {
  "order-saved": true,
  "comanda-sent": true,
  "preparation-advanced": true,
  "sale-closed": true,
  "order-cancelled": true,
  "line-cancelled": true,
  "cancellation-acknowledged": true,
  "sale-voided": true,
  "operation-reviewed": true,
  "tables-configured": true,
  "product-updated": true,
  "product-created": true,
  "category-created": true,
  "category-updated": true,
  "categories-reordered": true,
  "products-reordered": true,
  "modifier-option-updated": true,
  "modifier-option-added": true,
  "modifier-group-created": true,
  "product-groups-set": true,
  "device-registered": true,
  "user-created": true,
  "user-updated": true,
};

function frozen<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

describe("EVL-207 [A] Abrir y guardar rápido con meses de ventas", () => {
  it("replays 1,200 paid accounts well within the time to open", () => {
    const journal = paidAccounts(1200);
    const start = performance.now();
    const state = replay(journal);
    const elapsed = performance.now() - start;
    expect(Object.keys(state.orders)).toHaveLength(1200);
    expect(state.lastFolioNumbers).toEqual({ A: 1200 });
    expect(elapsed).toBeLessThan(2000);
  });

  it("[A] Abrir más rápido no cambia ningún dato", () => {
    const journal = journalOf(emptyState(), aDayOfWork);
    expect(
      new Set(journal.flatMap((batch) => batch.events.map((e) => e.type))),
    ).toEqual(new Set(Object.keys(EVERY_EVENT)));
    const state = replay(JSON.parse(JSON.stringify(journal)) as CommandBatch[]);
    expect(state).toEqual(journal.reduce(applyBatch, emptyState()));
    expect(
      Object.values(state.orders).map((order) => ({
        folio: order.folio,
        status: order.status,
        quantities: order.lines.map((line) => line.quantity),
        sent: order.sentQuantities,
        totalCents: order.sale?.totals.totalCents,
        tipCents: order.sale?.tipCents,
        refundCents: order.saleVoid?.amountCents,
        reason: order.cancellation?.reason,
        cancelled: order.cancelledLines.map((entry) => entry.line.quantity),
      })),
    ).toEqual([
      {
        folio: "A-0001",
        status: "open",
        quantities: [2, 1],
        sent: { l1: 2, l2: 1 },
        cancelled: [1],
      },
      {
        folio: "A-0002",
        status: "paid",
        quantities: [2],
        sent: { l1: 2 },
        totalCents: 2 * latte.priceCents,
        tipCents: 500,
        cancelled: [],
      },
      {
        folio: "A-0003",
        status: "void",
        quantities: [1],
        sent: {},
        totalCents: americano.priceCents,
        tipCents: 0,
        refundCents: americano.priceCents,
        cancelled: [],
      },
      {
        folio: "A-0004",
        status: "void",
        quantities: [2],
        sent: { l1: 2 },
        reason: "El cliente se fue",
        cancelled: [],
      },
    ]);
    expect(
      Object.values(state.comandas).map((comanda) => [
        comanda.comandaId,
        comanda.status,
        comanda.statusHistory.map((entry) => entry.status),
        comanda.cancelledQuantities,
        comanda.acknowledged?.by.name,
      ]),
    ).toEqual([
      ["comanda-mesa", "preparing", ["queued", "preparing"], {}, undefined],
      [
        "comanda-mesa-2",
        "cancelled",
        ["queued", "cancelled"],
        { l1: 1 },
        undefined,
      ],
      ["comanda-pagada", "queued", ["queued"], {}, undefined],
      ["comanda-cancelada", "cancelled", ["queued", "cancelled"], {}, "Sofi"],
    ]);
    expect(
      state.held.map(({ batch, review }) => [batch.commandId, review?.reason]),
    ).toEqual([["cobro-tarde", "Se devolvió"]]);
    const menu = menuFor(catalog, state.menu);
    const priceOf = (id: string) =>
      menu.products.find((item) => item.id === id)?.priceCents;
    expect(priceOf(americano.id)).toBe(9900);
    expect(priceOf("900")).toBe(6000);
    expect(state.tableCount).toBe(12);
  });

  it("keeps every earlier state intact while the journal grows", () => {
    const journal = journalOf(emptyState(), aDayOfWork);
    let state = frozen(emptyState());
    for (const batch of journal)
      state = frozen(applyBatch(state, frozen(batch)));
    expect(state).toEqual(replay(journal));
  });

  it("does not copy the accounts and comandas an operation leaves alone", () => {
    const before = replay(paidAccounts(2));
    const after = applyBatch(
      before,
      save("nueva", "o-3", [[americano]])(before),
    );
    expect(after.orders["cuenta-1"]).toBe(before.orders["cuenta-1"]);
    expect(after.comandas["comanda-2"]).toBe(before.comandas["comanda-2"]);
    expect(Object.hasOwn(before.orders, "o-3")).toBe(false);
  });

  it("keeps an operation on a comanda it does not know for review", () => {
    const events: PosEvent[] = [
      { type: "cancellation-acknowledged", comandaId: "otra" },
      { type: "preparation-advanced", comandaId: "otra", status: "ready" },
    ];
    for (const event of events) {
      const batch = { ...meta("op-1", sofi), events: [event] };
      const state = applyBatch(emptyState(), batch);
      expect(state).toEqual(replay([batch]));
      expect(state.comandas).toEqual({});
      expect(state.held).toEqual([
        { batch, orderId: null, account: null, review: null },
      ]);
    }
  });

  it("refuses an operation it does not understand", () => {
    const batch = fromNewerVersion("op-1");
    expect(() => applyBatch(emptyState(), batch)).toThrow();
    expect(() => replay([batch])).toThrow();
  });
});
