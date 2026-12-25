import type { Cancellation, Order, PosState } from "./journal.ts";
import type { PaymentMethod } from "./payment.ts";
import { closedSales } from "./checkout.ts";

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
  what: string;
  amountCents: number;
};

export function dayCorrections(state: PosState, day: string): Correction[] {
  throw new Error(`not implemented: ${state.lastFolioNumber} ${day}`);
}

export function daySummary(state: PosState, day: string): DaySummary {
  const sales = closedSales(state).filter(
    (order) => order.sale?.closedAt.slice(0, 10) === day,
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
  return summary;
}
