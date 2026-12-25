// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cancelLine, cancelOrder, voidSale } from "./cancellations.ts";
import { closeSale } from "./checkout.ts";
import { sendComanda } from "./comanda.ts";
import { saveOrder } from "./commands.ts";
import { applyBatch, emptyState } from "./journal.ts";
import type { CommandMeta, PosState } from "./journal.ts";
import type { PaymentInput } from "./payment.ts";
import { dayCorrections, daySummary } from "./sales.ts";
import type { Product } from "./catalog.ts";
import {
  admin,
  amareto,
  americano,
  brownie,
  catalog,
  latte,
  linesOf,
  luis,
  meta,
  mostrador,
  sofi,
} from "./testing.ts";

function sale(
  state: PosState,
  orderId: string,
  item: Product,
  closing: CommandMeta,
  payment: PaymentInput,
  tipCents = 0,
): PosState {
  const open = applyBatch(
    state,
    saveOrder(
      state,
      { ...closing, commandId: `save-${orderId}`, actor: sofi },
      {
        orderId,
        header: mostrador,
        lines: linesOf([item]),
      },
    ),
  );
  return applyBatch(
    open,
    closeSale(
      open,
      closing,
      { orderId, tipCents, payment },
      catalog.taxRateBps,
    ),
  );
}

describe("EVL-130 [A] Ventas de hoy", () => {
  it("[A] La lista muestra las ventas cerradas hoy con sus totales", () => {
    let state = emptyState();
    state = sale(state, "o-1", americano, meta("c-1", luis, "09:10"), {
      method: "cash",
      receivedCents: 10000,
    });
    state = sale(
      state,
      "o-2",
      brownie,
      meta("c-2", luis, "11:30"),
      { method: "card", receivedCents: 4300 },
      500,
    );
    state = sale(state, "o-3", americano, meta("c-3", luis, "13:45"), {
      method: "transfer",
      receivedCents: 5000,
    });

    const summary = daySummary(state, "2026-11-15");
    expect(summary.count).toBe(3);
    expect(summary.salesCents).toBe(13800);
    expect(summary.tipsCents).toBe(500);
    expect(summary.byMethod).toEqual({
      cash: 5000,
      card: 4300,
      transfer: 5000,
    });
    expect(summary.sales.map((order) => order.folio)).toEqual([
      "A-0003",
      "A-0002",
      "A-0001",
    ]);
  });

  it("[A] Las ventas de otros días y las cuentas abiertas no aparecen", () => {
    let state = emptyState();
    state = sale(
      state,
      "o-1",
      americano,
      { ...meta("c-1", luis), at: "2026-11-14T23:59:00.000-06:00" },
      { method: "cash", receivedCents: 5000 },
    );
    state = applyBatch(
      state,
      saveOrder(state, meta("save-open", sofi, "10:00"), {
        orderId: "o-open",
        header: mostrador,
        lines: linesOf([brownie]),
      }),
    );
    expect(daySummary(state, "2026-11-15")).toEqual({
      sales: [],
      count: 0,
      salesCents: 0,
      tipsCents: 0,
      byMethod: { cash: 0, card: 0, transfer: 0 },
      voidedCents: 0,
      netCents: 0,
    });
    expect(daySummary(state, "2026-11-14").count).toBe(1);
  });
});

describe("EVL-125 [D] Anulaciones en Ventas de hoy", () => {
  const cash = { method: "cash", receivedCents: 5000 } as const;

  function twoSales(): PosState {
    const first = sale(
      emptyState(),
      "o-1",
      americano,
      meta("c-1", luis, "09:10"),
      cash,
    );
    return sale(first, "o-2", americano, meta("c-2", luis, "09:20"), cash);
  }

  function annul(
    state: PosState,
    orderId: string,
    at = "2026-11-15T11:00:00.000-06:00",
    refundMethod: PaymentInput["method"] = "cash",
  ): PosState {
    return applyBatch(
      state,
      voidSale(
        state,
        { ...meta(`void-${orderId}`, admin), at },
        { orderId, refundMethod, reason: "Cobro duplicado" },
      ),
    );
  }

  it("[D] El corte distingue ventas, anulaciones y neto", () => {
    const summary = daySummary(annul(twoSales(), "o-2"), "2026-11-15");
    expect(summary).toMatchObject({
      count: 2,
      salesCents: 10000,
      voidedCents: 5000,
      netCents: 5000,
      tipsCents: 0,
      byMethod: { cash: 5000, card: 0, transfer: 0 },
    });
  });

  it("takes the refund from the method it was paid back with and keeps the tip", () => {
    const sold = sale(
      emptyState(),
      "o-1",
      americano,
      meta("c-1", luis, "09:10"),
      { method: "card", receivedCents: 5500 },
      500,
    );
    expect(daySummary(annul(sold, "o-1"), "2026-11-15")).toMatchObject({
      salesCents: 5000,
      voidedCents: 5000,
      netCents: 0,
      tipsCents: 500,
      byMethod: { cash: -5000, card: 5500, transfer: 0 },
    });
  });

  it("counts a void on the day the money went back", () => {
    const state = annul(twoSales(), "o-2", "2026-11-16T09:00:00.000-06:00");
    expect(daySummary(state, "2026-11-15")).toMatchObject({
      salesCents: 10000,
      voidedCents: 0,
      netCents: 10000,
    });
    expect(daySummary(state, "2026-11-16")).toMatchObject({
      count: 0,
      voidedCents: 5000,
      netCents: -5000,
      byMethod: { cash: -5000 },
    });
  });

  it("lists cancelled accounts, cancelled items and voided sales, newest first", () => {
    let state = twoSales();
    const save = (orderId: string, lines: ReturnType<typeof linesOf>) => {
      state = applyBatch(
        state,
        saveOrder(state, meta(`save-${orderId}`, sofi), {
          orderId,
          header: mostrador,
          lines,
        }),
      );
    };
    save("o-3", linesOf([latte, 2]));
    state = applyBatch(
      state,
      sendComanda(state, meta("send", sofi), {
        orderId: "o-3",
        comandaId: "k-1",
      }),
    );
    state = applyBatch(
      state,
      cancelLine(state, meta("line", admin, "10:10"), {
        orderId: "o-3",
        lineId: "l1",
        quantity: 1,
        reason: "Pedido por error",
      }),
    );
    state = applyBatch(
      state,
      cancelOrder(state, meta("account", admin, "10:20"), {
        orderId: "o-3",
        reason: "El cliente se fue",
      }),
    );
    state = annul(state, "o-2");

    const corrections = dayCorrections(state, "2026-11-15");
    expect(
      corrections.map((item) => [
        item.kind,
        item.order.folio,
        item.what,
        item.amountCents,
        item.by.name,
        item.reason,
      ]),
    ).toEqual([
      [
        "sale-voided",
        "A-0002",
        "Venta anulada",
        5000,
        "Admin",
        "Cobro duplicado",
      ],
      [
        "account-cancelled",
        "A-0003",
        "Cuenta cancelada",
        6500,
        "Admin",
        "El cliente se fue",
      ],
      [
        "line-cancelled",
        "A-0003",
        "1 × Latte cancelado",
        6500,
        "Admin",
        "Pedido por error",
      ],
    ]);
    expect(dayCorrections(state, "2026-11-14")).toEqual([]);
    expect(daySummary(state, "2026-11-15").salesCents).toBe(10000);
  });

  it("says which variant was cancelled and how a sale was refunded", () => {
    let state = applyBatch(
      emptyState(),
      saveOrder(emptyState(), meta("save", sofi), {
        orderId: "o-1",
        header: mostrador,
        lines: linesOf([latte], [latte, 1, [amareto]]).map((line, index) => ({
          ...line,
          note: index === 1 ? "Sin azúcar" : "",
        })),
      }),
    );
    state = applyBatch(
      state,
      sendComanda(state, meta("send", sofi), {
        orderId: "o-1",
        comandaId: "k-1",
      }),
    );
    state = applyBatch(
      state,
      cancelLine(state, meta("line", admin, "10:10"), {
        orderId: "o-1",
        lineId: "l2",
        quantity: 1,
        reason: "Pedido por error",
      }),
    );
    expect(dayCorrections(state, "2026-11-15")[0].detail).toBe(
      "Amareto · Nota: Sin azúcar",
    );
    state = applyBatch(
      state,
      cancelOrder(state, meta("account", admin, "10:20"), {
        orderId: "o-1",
        reason: "El cliente se fue",
      }),
    );
    expect(dayCorrections(state, "2026-11-15")[0].detail).toBe("");

    const sold = sale(emptyState(), "o-2", americano, meta("pay", luis), {
      method: "card",
      receivedCents: 5000,
    });
    const voided = applyBatch(
      sold,
      voidSale(sold, meta("void", admin), {
        orderId: "o-2",
        refundMethod: "cash",
        reason: "Cobro duplicado",
      }),
    );
    expect(dayCorrections(voided, "2026-11-15")[0].detail).toBe(
      "Reembolso: Efectivo",
    );
  });
});
