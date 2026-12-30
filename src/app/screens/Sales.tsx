import { Ban } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { can } from "../../domain/access.ts";
import { PAYMENT_METHOD_LABELS } from "../../domain/checkout.ts";
import { formatMXN } from "../../domain/money.ts";
import { headerLabel } from "../../domain/order-header.ts";
import type { PaymentMethod } from "../../domain/payment.ts";
import { dayCorrections, daySummary } from "../../domain/sales.ts";
import { VoidSaleDialog } from "../cancel/VoidSaleDialog.tsx";
import { localIso, timeOfDay } from "../clock.ts";
import { usePosState, useSession } from "../context.tsx";
import { TicketDialog } from "./Station.tsx";

const METHODS: PaymentMethod[] = ["cash", "card", "transfer"];

const NET_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Efectivo neto",
  card: "Tarjeta manual neta",
  transfer: "Transferencia neta",
};

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-[var(--radius-card)] border border-border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export function Sales({ today = localIso().slice(0, 10) }: { today?: string }) {
  const state = usePosState();
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<{
    orderId: string;
    paymentId: string;
    returnFocus: HTMLElement;
  } | null>(null);
  const voidingOrder = voiding ? state.orders[voiding.orderId] : undefined;
  const { user } = useSession();
  const mayVoid = user ? can(user.role, "cancel") : false;
  const summary = daySummary(state, today);
  const corrections = dayCorrections(state, today);
  const hasVoids = summary.voidedCents > 0;
  const methodLabels = hasVoids ? NET_METHOD_LABELS : PAYMENT_METHOD_LABELS;

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4 overflow-y-auto p-4">
      <h1 className="text-xl font-medium">Ventas de hoy</h1>

      <dl
        className={cn(
          "grid grid-cols-2 gap-2",
          hasVoids ? "sm:grid-cols-4" : "sm:grid-cols-3 lg:grid-cols-6",
        )}
      >
        <Tile label="Ventas" value={String(summary.count)} />
        <Tile label="Vendido" value={formatMXN(summary.salesCents)} />
        {hasVoids && (
          <>
            <Tile label="Anulado" value={formatMXN(summary.voidedCents)} />
            <Tile label="Neto" value={formatMXN(summary.netCents)} />
          </>
        )}
        <Tile label="Propinas" value={formatMXN(summary.tipsCents)} />
        {METHODS.map((method) => (
          <Tile
            key={method}
            label={methodLabels[method]}
            value={formatMXN(summary.byMethod[method])}
          />
        ))}
      </dl>

      {summary.sales.length === 0 ? (
        <p className="py-16 text-center text-sm font-medium">
          Aún no hay ventas cerradas hoy
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-card">
          {summary.sales.map((order) => {
            const sale = order.sale;
            if (!sale) return null;
            return (
              <li
                key={order.orderId}
                aria-label={`Venta ${order.folio}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {order.folio} · {headerLabel(order.header)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {timeOfDay(sale.closedAt)} · {sale.closedBy.name} ·{" "}
                    {PAYMENT_METHOD_LABELS[sale.settlement.method]}
                    {sale.tipCents > 0 &&
                      ` · propina ${formatMXN(sale.tipCents)}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {order.saleVoid && (
                    <Badge variant="danger">
                      <Ban aria-hidden="true" />
                      <span>Anulada</span>
                    </Badge>
                  )}
                  <p className="text-base font-medium tabular-nums">
                    {formatMXN(sale.totals.totalCents)}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Ver ticket de ${order.folio}`}
                    onClick={() => setTicketId(order.orderId)}
                  >
                    Ver ticket
                  </Button>
                  {mayVoid && !order.saleVoid && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Anular ${order.folio}`}
                      onClick={(event) =>
                        setVoiding({
                          orderId: order.orderId,
                          paymentId: sale.paymentId,
                          returnFocus: event.currentTarget,
                        })
                      }
                    >
                      Anular
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {corrections.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 id="correcciones" className="text-base font-medium">
            Cancelaciones y anulaciones
          </h2>
          <ul
            aria-labelledby="correcciones"
            className="flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-card"
          >
            {corrections.map((correction, index) => (
              <li
                key={`${correction.order.orderId}-${index}`}
                className="flex items-start justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {correction.order.folio} · {correction.what}
                  </p>
                  {correction.detail !== "" && (
                    <p className="text-sm break-words text-muted-foreground">
                      {correction.detail}
                    </p>
                  )}
                  <p className="text-sm break-words">{correction.reason}</p>
                  <p className="text-xs text-muted-foreground">
                    {timeOfDay(correction.at)} · {correction.by.name} ·{" "}
                    {headerLabel(correction.header)}
                  </p>
                </div>
                <p className="text-base font-medium tabular-nums">
                  {formatMXN(correction.amountCents)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {voiding && voidingOrder?.sale && (
        <VoidSaleDialog
          order={voidingOrder}
          sale={voidingOrder.sale}
          openedPaymentId={voiding.paymentId}
          returnFocus={voiding.returnFocus}
          onClose={() => setVoiding(null)}
        />
      )}

      {ticketId && (
        <TicketDialog
          order={state.orders[ticketId]}
          onClose={() => setTicketId(null)}
        />
      )}
    </section>
  );
}
