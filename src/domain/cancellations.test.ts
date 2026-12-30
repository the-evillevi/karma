// @vitest-environment node
import { describe, expect, it } from "vitest";
import { openOrders } from "./accounts.ts";
import {
  cancelLine,
  cancelOrder,
  unservedQuantity,
  voidSale,
} from "./cancellations.ts";
import { closeSale, closedSales } from "./checkout.ts";
import {
  PREPARATION_LABELS,
  acknowledgeCancellation,
  advancePreparation,
  kitchenComandas,
  nextPreparationStatus,
  pendingComandas,
  sendComanda,
} from "./comanda.ts";
import { saveOrder } from "./commands.ts";
import { applyBatch, emptyState, replay } from "./journal.ts";
import type { CommandBatch, PosState, PreparationStatus } from "./journal.ts";
import { orderTotals } from "./order.ts";
import type { OrderLine } from "./order.ts";
import {
  admin,
  amareto,
  americano,
  brownie,
  catalog,
  latte,
  linesOf,
  luis,
  mesa,
  meta,
  mostrador,
  rejectionOf,
  sofi,
} from "./testing.ts";

const IVA = catalog.taxRateBps;

function journalOf(...steps: ((state: PosState) => CommandBatch)[]): {
  state: PosState;
  batches: CommandBatch[];
} {
  const batches: CommandBatch[] = [];
  let state = emptyState();
  for (const step of steps) {
    const batch = step(state);
    batches.push(batch);
    state = applyBatch(state, batch);
  }
  return { state, batches };
}

const save =
  (commandId: string, lines: OrderLine[], orderId = "o-1") =>
  (state: PosState) =>
    saveOrder(state, meta(commandId, sofi), {
      orderId,
      header: mesa(3),
      lines,
    });

const send =
  (comandaId: string, orderId = "o-1") =>
  (state: PosState) =>
    sendComanda(state, meta(`send-${comandaId}`, sofi, "10:05"), {
      orderId,
      comandaId,
    });

const advance =
  (comandaId: string, to: PreparationStatus) => (state: PosState) =>
    advancePreparation(state, meta(`${comandaId}-${to}`, luis, "10:10"), {
      comandaId,
      to,
    });

const cancel =
  (reason = "El cliente se fue", commandId = "op-300") =>
  (state: PosState) =>
    cancelOrder(state, meta(commandId, admin, "10:30"), {
      orderId: "o-1",
      reason,
    });

const mesa3Lines = () => linesOf([latte, 1, [amareto]], [brownie]);

describe("EVL-125 [A] Cancelar una cuenta abierta", () => {
  it("[A] Admin cancela una cuenta abierta con motivo", () => {
    const { state: open } = journalOf(save("save", mesa3Lines()));
    expect(orderTotals(open.orders["o-1"].lines, IVA).totalCents).toBe(11300);

    const state = applyBatch(open, cancel("  El cliente se fue ")(open));

    expect(openOrders(state)).toEqual([]);
    expect(state.orders["o-1"]).toMatchObject({
      folio: "A-0001",
      status: "void",
      lines: mesa3Lines(),
      sale: null,
      cancellation: {
        at: "2026-11-15T10:30:00.000-06:00",
        by: admin,
        reason: "El cliente se fue",
      },
    });
  });

  it("[A] Cancelar la cuenta cancela sus comandas pendientes en cocina", () => {
    const { state } = journalOf(
      save("save-1", linesOf([americano])),
      send("c-americano"),
      advance("c-americano", "preparing"),
      advance("c-americano", "ready"),
      advance("c-americano", "served"),
      save("save-2", linesOf([americano], [latte, 2])),
      send("c-lattes"),
      advance("c-lattes", "preparing"),
      cancel(),
    );

    expect(state.comandas["c-lattes"].status).toBe("cancelled");
    expect(PREPARATION_LABELS.cancelled).toBe("Cancelada");
    expect(state.comandas["c-lattes"].statusHistory.at(-1)).toEqual({
      status: "cancelled",
      at: "2026-11-15T10:30:00.000-06:00",
    });
    expect(state.comandas["c-americano"].status).toBe("served");
    expect(kitchenComandas(state).map((item) => item.comandaId)).toEqual([
      "c-lattes",
    ]);
    expect(pendingComandas(state)).toEqual([]);
    expect(nextPreparationStatus("cancelled")).toBeNull();
    for (const to of ["queued", "preparing", "ready", "served"] as const) {
      expect(rejectionOf(() => advance("c-lattes", to)(state))).toBe(
        "comanda-cancelled",
      );
    }
  });

  it.each(["queued", "preparing", "ready"] as const)(
    "[A] Cancelar la cuenta cancela sus comandas pendientes en cocina: %s",
    (status) => {
      const path = (["preparing", "ready"] as const).slice(
        0,
        ["queued", "preparing", "ready"].indexOf(status),
      );
      const { state: before } = journalOf(
        save("save", linesOf([latte])),
        send("c-1"),
        ...path.map((to) => advance("c-1", to)),
      );
      expect(before.comandas["c-1"].status).toBe(status);
      const after = applyBatch(before, cancel()(before));
      expect(after.comandas["c-1"].status).toBe("cancelled");
    },
  );

  it("leaves the comandas of other accounts alone", () => {
    const { state } = journalOf(
      save("save-1", linesOf([latte])),
      send("c-1"),
      save("save-2", linesOf([latte]), "o-2"),
      send("c-2", "o-2"),
      cancel(),
    );
    expect(state.comandas["c-2"].status).toBe("queued");
    expect(state.orders["o-2"].status).toBe("open");
  });

  it("[A] Sin motivo no se cancela", () => {
    const { state } = journalOf(save("save", mesa3Lines()));
    expect(rejectionOf(() => cancel("")(state))).toBe("reason-required");
    expect(rejectionOf(() => cancel("   ")(state))).toBe("reason-required");
    expect(state.orders["o-1"].status).toBe("open");
  });

  it("[A] Barra y Mesero no cancelan", () => {
    const { state } = journalOf(save("save", mesa3Lines()));
    for (const actor of [luis, sofi]) {
      expect(
        rejectionOf(() =>
          cancelOrder(state, meta("op-300", actor), {
            orderId: "o-1",
            reason: "El cliente se fue",
          }),
        ),
      ).toBe("not-allowed");
    }
    expect(state.orders["o-1"].status).toBe("open");
  });

  it("[A] Una cuenta cancelada no se cobra ni se edita", () => {
    const { state } = journalOf(save("save", mesa3Lines()), cancel());
    const attempts = [
      save("edit", linesOf([americano])),
      send("c-1"),
      (current: PosState) =>
        closeSale(
          current,
          meta("charge", luis),
          {
            orderId: "o-1",
            tipCents: 0,
            payment: { method: "cash", receivedCents: 11300 },
          },
          IVA,
        ),
      cancel("Otra vez", "op-301"),
    ];
    for (const attempt of attempts) {
      expect(rejectionOf(() => attempt(state))).toBe("order-cancelled");
    }
  });

  it("[A] Reintentar la cancelación no la duplica", () => {
    const { state, batches } = journalOf(
      save("save", linesOf([latte])),
      send("c-1"),
      cancel(),
    );
    const retry = batches[batches.length - 1];
    expect(retry.commandId).toBe("op-300");
    expect(applyBatch(state, structuredClone(retry))).toEqual(state);
    expect(replay([...batches, structuredClone(retry)])).toEqual(state);
  });

  const acknowledge =
    (commandId = "op-320", actor = sofi) =>
    (state: PosState) =>
      acknowledgeCancellation(state, meta(commandId, actor, "10:35"), {
        comandaId: "c-1",
        cancellationId: Object.hasOwn(state.comandas, "c-1")
          ? state.comandas["c-1"].cancellationId
          : null,
      });

  it("[A] Cocina confirma una comanda cancelada", () => {
    const { state: before } = journalOf(
      save("save", linesOf([latte])),
      send("c-1"),
      cancel(),
    );
    expect(kitchenComandas(before)).toHaveLength(1);

    const batch = acknowledge()(before);
    const after = applyBatch(before, batch);

    expect(kitchenComandas(after)).toEqual([]);
    expect(after.comandas["c-1"]).toMatchObject({
      status: "cancelled",
      acknowledged: { at: "2026-11-15T10:35:00.000-06:00", by: sofi },
    });
    expect(after.orders).toEqual(before.orders);
    expect(applyBatch(after, structuredClone(batch))).toEqual(after);
    expect(rejectionOf(() => acknowledge("op-321")(after))).toBe(
      "already-acknowledged",
    );
  });

  it("only acknowledges cancelled comandas, with any role", () => {
    const { state } = journalOf(save("save", linesOf([latte])), send("c-1"));
    expect(rejectionOf(() => acknowledge()(state))).toBe(
      "comanda-not-cancelled",
    );
    expect(rejectionOf(() => acknowledge()(emptyState()))).toBe(
      "unknown-comanda",
    );
    const cancelled = applyBatch(state, cancel()(state));
    for (const actor of [admin, luis, sofi]) {
      expect(rejectionOf(() => acknowledge("op", actor)(cancelled))).toBe(
        "not rejected",
      );
    }
  });

  it("refuses unknown, charged or meanwhile changed accounts", () => {
    const { state } = journalOf(save("save", linesOf([americano])));
    expect(rejectionOf(() => cancel()(emptyState()))).toBe("unknown-order");

    const edited = applyBatch(state, save("edit", mesa3Lines())(state));
    expect(
      rejectionOf(() =>
        cancelOrder(edited, meta("op-300", admin), {
          orderId: "o-1",
          expectedVersion: "save",
          reason: "El cliente se fue",
        }),
      ),
    ).toBe("account-changed");

    const paid = applyBatch(
      state,
      closeSale(
        state,
        meta("charge", luis),
        {
          orderId: "o-1",
          tipCents: 0,
          payment: { method: "cash", receivedCents: 5000 },
        },
        IVA,
      ),
    );
    expect(rejectionOf(() => cancel()(paid))).toBe("order-closed");
  });
});

const cancelLatte =
  (quantity = 1, commandId = "op-310") =>
  (state: PosState) =>
    cancelLine(state, meta(commandId, admin, "10:30"), {
      orderId: "o-1",
      lineId: "l1",
      quantity,
      reason: "Pedido por error",
    });

describe("voiding the sale that was reviewed", () => {
  it("refuses to void a payment that replaced the one on screen", () => {
    const { state } = journalOf(save("save", linesOf([americano])));
    const paid = applyBatch(
      state,
      closeSale(
        state,
        meta("efectivo", luis),
        {
          orderId: "o-1",
          tipCents: 0,
          payment: { method: "cash", receivedCents: 5000 },
        },
        IVA,
      ),
    );
    const annul = (expectedPaymentId: string) =>
      rejectionOf(() =>
        voidSale(paid, meta("anular", admin), {
          orderId: "o-1",
          expectedPaymentId,
          refundMethod: "card",
          reason: "Se equivocó",
        }),
      );
    expect(annul("tarjeta")).toBe("account-changed");
    expect(annul("efectivo")).toBe("not rejected");
  });
});

describe("EVL-125 [B] Cancelar partidas enviadas a cocina", () => {
  const twoLattes = () =>
    journalOf(save("save", linesOf([latte, 2])), send("c-1")).state;

  it("[B] Admin quita una partida ya enviada a cocina", () => {
    const before = twoLattes();
    expect(orderTotals(before.orders["o-1"].lines, IVA).totalCents).toBe(13000);

    const order = applyBatch(before, cancelLatte()(before)).orders["o-1"];

    expect(order.status).toBe("open");
    expect(order.lines).toEqual(linesOf([latte]));
    expect(orderTotals(order.lines, IVA).totalCents).toBe(6500);
    expect(order.sentQuantities).toEqual({ l1: 1 });
    expect(order.version).toBe("op-310");
    expect(order.cancelledLines).toEqual([
      {
        line: linesOf([latte])[0],
        header: mesa(3),
        at: "2026-11-15T10:30:00.000-06:00",
        by: admin,
        reason: "Pedido por error",
      },
    ]);
  });

  it("[B] Cocina se entera de la cancelación", () => {
    const before = twoLattes();
    const comanda = applyBatch(before, cancelLatte()(before)).comandas["c-1"];
    expect(comanda.status).toBe("queued");
    expect(comanda.lines[0].quantity).toBe(2);
    expect(comanda.cancelledQuantities).toEqual({ l1: 1 });
  });

  it("cancels the comanda once nothing in it is left to prepare", () => {
    const { state } = journalOf(
      save("save-1", linesOf([latte, 2])),
      send("c-1"),
      save("save-2", linesOf([latte, 2], [brownie])),
      cancelLatte(1, "op-1"),
      cancelLatte(1, "op-2"),
    );
    expect(state.comandas["c-1"].status).toBe("cancelled");
    expect(state.comandas["c-1"].cancelledQuantities).toEqual({ l1: 2 });
    expect(state.orders["o-1"].lines.map((line) => line.name)).toEqual([
      "Brownie",
    ]);
    expect(state.orders["o-1"].sentQuantities).toEqual({});
    expect(pendingComandas(state)).toEqual([]);
  });

  it("takes the cancelled units from the comanda with the least progress", () => {
    const { state } = journalOf(
      save("save-1", linesOf([latte])),
      send("c-old"),
      advance("c-old", "preparing"),
      save("save-2", linesOf([latte, 3])),
      send("c-new"),
      cancelLatte(1, "op-1"),
    );
    expect(state.comandas["c-new"].cancelledQuantities).toEqual({ l1: 1 });
    expect(state.comandas["c-old"].cancelledQuantities).toEqual({});

    const next = applyBatch(state, cancelLatte(1, "op-2")(state));
    expect(next.comandas["c-new"].status).toBe("cancelled");
    expect(next.comandas["c-old"].status).toBe("preparing");
  });

  it("corrects the account for served units without touching their comanda", () => {
    const { state } = journalOf(
      save("save", linesOf([latte, 2])),
      send("c-1"),
      advance("c-1", "preparing"),
      advance("c-1", "ready"),
      advance("c-1", "served"),
      cancelLatte(),
    );
    expect(state.orders["o-1"].lines[0].quantity).toBe(1);
    expect(state.comandas["c-1"].status).toBe("served");
    expect(state.comandas["c-1"].cancelledQuantities).toEqual({});
  });

  it("lets the account be saved, sent and charged after the cancellation", () => {
    const { state } = journalOf(
      save("save-1", linesOf([latte, 2])),
      send("c-1"),
      cancelLatte(),
      save("save-2", linesOf([latte, 2])),
      send("c-2"),
    );
    expect(state.comandas["c-2"].lines[0].quantity).toBe(1);
    expect(state.orders["o-1"].sentQuantities).toEqual({ l1: 2 });
    expect(state.orders["o-1"].cancelledLines).toHaveLength(1);

    const paid = applyBatch(
      state,
      closeSale(
        state,
        meta("charge", luis, "10:40"),
        {
          orderId: "o-1",
          tipCents: 0,
          payment: { method: "cash", receivedCents: 13000 },
        },
        IVA,
      ),
    );
    expect(paid.orders["o-1"]).toMatchObject({
      status: "paid",
      sale: { totals: { totalCents: 13000 }, settlement: { netCents: 13000 } },
    });
  });

  it("counts only the units the kitchen has not served yet", () => {
    const { state } = journalOf(
      save("save-1", linesOf([latte])),
      send("c-1"),
      advance("c-1", "preparing"),
      advance("c-1", "ready"),
      advance("c-1", "served"),
      save("save-2", linesOf([latte, 3])),
      send("c-2"),
    );
    expect(unservedQuantity(state, "o-1", "l1")).toBe(2);
    const next = applyBatch(state, cancelLatte()(state));
    expect(unservedQuantity(next, "o-1", "l1")).toBe(1);
    expect(unservedQuantity(next, "o-1", "missing")).toBe(0);
    expect(unservedQuantity(next, "missing", "l1")).toBe(0);
  });

  it("applies the same rules as cancelling the account", () => {
    const state = twoLattes();
    const attempt = (
      input: Partial<Parameters<typeof cancelLine>[2]>,
      actor = admin,
      current = state,
    ) =>
      rejectionOf(() =>
        cancelLine(current, meta("op-310", actor), {
          orderId: "o-1",
          lineId: "l1",
          quantity: 1,
          reason: "Pedido por error",
          ...input,
        }),
      );
    expect(attempt({}, luis)).toBe("not-allowed");
    expect(attempt({}, sofi)).toBe("not-allowed");
    expect(attempt({ reason: " " })).toBe("reason-required");
    expect(attempt({ expectedVersion: "otra" })).toBe("account-changed");
    for (const quantity of [0, -1, 0.5, 3, NaN]) {
      expect(attempt({ quantity })).toBe("invalid-cancel-quantity");
    }
    expect(attempt({ lineId: "missing" })).toBe("invalid-cancel-quantity");
    expect(attempt({ quantity: 2 })).toBe("last-line");
    expect(attempt({}, admin, applyBatch(state, cancel()(state)))).toBe(
      "order-cancelled",
    );
  });

  it("does not cancel the line twice when the operation is retried", () => {
    const { state, batches } = journalOf(
      save("save", linesOf([latte, 2])),
      send("c-1"),
      cancelLatte(),
    );
    expect(replay([...batches, structuredClone(batches[2])])).toEqual(state);
  });
});

const sell =
  (orderId: string, method: "cash" | "card" = "cash", tipCents = 0) =>
  (state: PosState): CommandBatch =>
    closeSale(
      state,
      meta(`pay-${orderId}`, luis, "10:20"),
      {
        orderId,
        tipCents,
        payment: { method, receivedCents: 5000 + tipCents },
      },
      IVA,
    );

const saveAmericano = (orderId: string) => (state: PosState) =>
  saveOrder(state, meta(`save-${orderId}`, sofi), {
    orderId,
    header: mostrador,
    lines: linesOf([americano]),
  });

const annul =
  (commandId = "op-400", refundMethod: "cash" | "card" | "transfer" = "cash") =>
  (state: PosState) =>
    voidSale(state, meta(commandId, admin, "11:00"), {
      orderId: "o-2",
      refundMethod,
      reason: "Cobro duplicado",
    });

describe("EVL-125 [C] Anular una venta cerrada", () => {
  const twoSales = () =>
    journalOf(
      saveAmericano("o-1"),
      sell("o-1"),
      saveAmericano("o-2"),
      sell("o-2"),
    ).state;

  it("[C] Admin anula una venta cerrada", () => {
    const before = twoSales();
    const after = applyBatch(before, annul()(before));
    const order = after.orders["o-2"];

    expect(order.folio).toBe("A-0002");
    expect(order.status).toBe("void");
    expect(order.sale).toEqual(before.orders["o-2"].sale);
    expect(order.lines).toEqual(before.orders["o-2"].lines);
    expect(order.saleVoid).toEqual({
      paymentId: "pay-o-2",
      amountCents: 5000,
      refundMethod: "cash",
      reason: "Cobro duplicado",
      by: admin,
      at: "2026-11-15T11:00:00.000-06:00",
    });
    expect(order.sale?.paymentId).toBe("pay-o-2");
    expect(closedSales(after).map((sale) => sale.folio)).toEqual([
      "A-0002",
      "A-0001",
    ]);
    expect(after.orders["o-1"]).toEqual(before.orders["o-1"]);
  });

  it("[C] Una venta anulada no se anula dos veces", () => {
    const before = twoSales();
    const once = applyBatch(before, annul()(before));
    expect(rejectionOf(() => annul("op-401")(once))).toBe("sale-voided");
    expect(applyBatch(once, annul()(before))).toEqual(once);
  });

  it("refunds by any payment method and leaves the tip out", () => {
    const { state } = journalOf(
      saveAmericano("o-2"),
      sell("o-2", "card", 500),
      annul("op-400", "transfer"),
    );
    expect(state.orders["o-2"].sale?.settlement).toMatchObject({
      method: "card",
      netCents: 5500,
    });
    expect(state.orders["o-2"].saleVoid).toMatchObject({
      amountCents: 5000,
      refundMethod: "transfer",
    });
  });

  it("leaves the kitchen alone: payment and preparation are independent", () => {
    const { state } = journalOf(
      saveAmericano("o-2"),
      send("c-1", "o-2"),
      sell("o-2"),
      annul(),
    );
    expect(state.comandas["c-1"].status).toBe("queued");
  });

  it("requires Admin, a reason and a sale that was charged", () => {
    const state = twoSales();
    for (const actor of [luis, sofi]) {
      expect(
        rejectionOf(() =>
          voidSale(state, meta("op-400", actor), {
            orderId: "o-2",
            refundMethod: "cash",
            reason: "Cobro duplicado",
          }),
        ),
      ).toBe("not-allowed");
    }
    expect(
      rejectionOf(() =>
        voidSale(state, meta("op-400", admin), {
          orderId: "o-2",
          refundMethod: "cash",
          reason: "  ",
        }),
      ),
    ).toBe("reason-required");
    const { state: open } = journalOf(saveAmericano("o-2"));
    expect(rejectionOf(() => annul()(open))).toBe("sale-not-closed");
    expect(rejectionOf(() => annul()(emptyState()))).toBe("unknown-order");
    const { state: cancelled } = journalOf(
      save("save", linesOf([americano]), "o-2"),
      (current) =>
        cancelOrder(current, meta("cancel", admin), {
          orderId: "o-2",
          reason: "El cliente se fue",
        }),
    );
    expect(rejectionOf(() => annul()(cancelled))).toBe("order-cancelled");
  });

  it("does not reopen the account", () => {
    const before = twoSales();
    const state = applyBatch(before, annul()(before));
    expect(openOrders(state)).toEqual([]);
    for (const attempt of [
      saveAmericano("o-2"),
      sell("o-2"),
      send("c-1", "o-2"),
    ]) {
      expect(rejectionOf(() => attempt(state))).toBe("sale-voided");
    }
  });
});
