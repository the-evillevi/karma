import { useState } from "react";
import { Button } from "@/components/ui/button";
import { voidSale } from "../../domain/cancellations.ts";
import { PAYMENT_METHOD_LABELS } from "../../domain/checkout.ts";
import type { ClosedSale, Order } from "../../domain/journal.ts";
import { formatMXN } from "../../domain/money.ts";
import { headerLabel } from "../../domain/order-header.ts";
import type { PaymentMethod } from "../../domain/payment.ts";
import { useGuardedSave } from "../menu/ProductDialogs.tsx";
import { ReasonDialog } from "./ReasonDialog.tsx";

type VoidSaleDialogProps = {
  order: Order;
  sale: ClosedSale;
  returnFocus: HTMLElement;
  onClose: () => void;
};

const METHODS: PaymentMethod[] = ["cash", "card", "transfer"];

function consequence(sale: ClosedSale): string {
  const refund = `Devuelve ${formatMXN(sale.totals.totalCents)} al cliente. La venta y su pago original se conservan.`;
  return sale.tipCents > 0
    ? `${refund} La propina de ${formatMXN(sale.tipCents)} no se devuelve.`
    : refund;
}

export function VoidSaleDialog({
  order,
  sale,
  returnFocus,
  onClose,
}: VoidSaleDialogProps) {
  const [refundMethod, setRefundMethod] = useState(sale.settlement.method);
  const [reason, setReason] = useState("");
  const { failure, busy, save } = useGuardedSave(onClose);

  function submit() {
    const input = { orderId: order.orderId, refundMethod, reason };
    void save(
      (state, meta) => voidSale(state, meta, input),
      `Venta ${order.folio} anulada`,
    );
  }

  return (
    <ReasonDialog
      title={`Anular venta ${order.folio}`}
      description={`${headerLabel(order.header)} · ${formatMXN(sale.totals.totalCents)} · ${PAYMENT_METHOD_LABELS[sale.settlement.method]}`}
      consequence={consequence(sale)}
      submitLabel="Anular venta"
      busy={busy}
      failure={failure}
      reason={reason}
      returnFocus={returnFocus}
      onReasonChange={setReason}
      onClose={onClose}
      onSubmit={submit}
    >
      <fieldset role="radiogroup" aria-label="Método de reembolso">
        <legend className="pb-2 text-sm font-medium">
          Método de reembolso
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {METHODS.map((method) => (
            <Button
              key={method}
              type="button"
              role="radio"
              aria-checked={refundMethod === method}
              variant={refundMethod === method ? "default" : "outline"}
              className="h-auto px-2 whitespace-normal"
              onClick={() => setRefundMethod(method)}
            >
              {PAYMENT_METHOD_LABELS[method]}
            </Button>
          ))}
        </div>
      </fieldset>
    </ReasonDialog>
  );
}
