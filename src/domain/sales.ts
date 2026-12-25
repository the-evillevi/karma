import type { Cancellation, Order, OrderHeader, PosState } from "./journal.ts";
import type { PaymentMethod } from "./payment.ts";
import { PAYMENT_METHOD_LABELS, closedSales } from "./checkout.ts";
import { lineDetail, lineTotalCents } from "./order.ts";

export type DaySummary = {
  sales: Order[];
  count: number;
  salesCents: number;
  tipsCents: number;
  byMethod: Record<PaymentMethod, number>;
  voidedCents: number;
  netCents: number;
};

export type Correction = Cancellation & {
  kind: "account-cancelled" | "line-cancelled" | "sale-voided";
  order: Order;
  header: OrderHeader;
  what: string;
  detail: string;
  amountCents: number;
};

function correctionsOf(order: Order): Correction[] {
  const corrections: Correction[] = order.cancelledLines.map(
    ({ line, header, at, by, reason }) => ({
      kind: "line-cancelled",
      order,
      header,
      what: `${line.quantity} × ${line.name} cancelado`,
      detail: lineDetail(line),
      amountCents: lineTotalCents(line),
      at,
      by,
      reason,
    }),
  );
  if (order.cancellation) {
    corrections.push({
      ...order.cancellation,
      kind: "account-cancelled",
      order,
      header: order.header,
      what: "Cuenta cancelada",
      detail: "",
      amountCents: order.lines.reduce(
        (total, line) => total + lineTotalCents(line),
        0,
      ),
    });
  }
  if (order.saleVoid) {
    const { at, by, reason, amountCents, refundMethod } = order.saleVoid;
    corrections.push({
      kind: "sale-voided",
      order,
      header: order.header,
      what: "Venta anulada",
      detail: `Reembolso: ${PAYMENT_METHOD_LABELS[refundMethod]}`,
      amountCents,
      at,
      by,
      reason,
    });
  }
  return corrections;
}

function isOn(day: string, at: string): boolean {
  return at.slice(0, 10) === day;
}

export function dayCorrections(state: PosState, day: string): Correction[] {
  return Object.values(state.orders)
    .flatMap(correctionsOf)
    .filter((correction) => isOn(day, correction.at))
    .sort((left, right) =>
      left.at < right.at ? 1 : left.at > right.at ? -1 : 0,
    );
}

export function daySummary(state: PosState, day: string): DaySummary {
  const sales = closedSales(state).filter(
    ({ sale }) => sale !== null && isOn(day, sale.closedAt),
  );
  const summary: DaySummary = {
    sales,
    count: sales.length,
    salesCents: 0,
    tipsCents: 0,
    byMethod: { cash: 0, card: 0, transfer: 0 },
    voidedCents: 0,
    netCents: 0,
  };
  for (const { sale } of sales) {
    if (!sale) continue;
    summary.salesCents += sale.totals.totalCents;
    summary.tipsCents += sale.tipCents;
    summary.byMethod[sale.settlement.method] += sale.settlement.netCents;
  }
  for (const { saleVoid } of Object.values(state.orders)) {
    if (!saleVoid || !isOn(day, saleVoid.at)) continue;
    summary.voidedCents += saleVoid.amountCents;
    summary.byMethod[saleVoid.refundMethod] -= saleVoid.amountCents;
  }
  summary.netCents = summary.salesCents - summary.voidedCents;
  return summary;
}
