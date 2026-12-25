import { useState } from "react";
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

const VOIDED_ELSEWHERE =
  "Esta venta ya se anuló en otra pantalla. No devuelvas el dinero otra vez.";

function consequence(sale: ClosedSale): string {
  const refund = `Se anula la venta por ${formatMXN(sale.totals.totalCents)}. La venta y su pago original se conservan. No devuelvas el dinero hasta ver la confirmación.`;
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
  const { failure, busy, save, clearFailure } = useGuardedSave(onClose);

  function submit() {
    const input = { orderId: order.orderId, refundMethod, reason };
    void save(
      (state, meta) => voidSale(state, meta, input),
      `Venta ${order.folio} anulada. Devuelve ${formatMXN(sale.totals.totalCents)} al cliente (${PAYMENT_METHOD_LABELS[refundMethod]}).`,
    );
  }

  const voidedElsewhere = order.saleVoid !== null && !busy;

  return (
    <ReasonDialog
      title={`Anular venta ${order.folio}`}
      description={`${headerLabel(order.header)} · ${formatMXN(sale.totals.totalCents)} · ${PAYMENT_METHOD_LABELS[sale.settlement.method]}`}
      consequence={consequence(sale)}
      submitLabel="Anular venta"
      busy={busy}
      failure={failure}
      alreadyDone={voidedElsewhere ? VOIDED_ELSEWHERE : undefined}
      reason={reason}
      returnFocus={returnFocus}
      onReasonChange={setReason}
      onEdit={clearFailure}
      onClose={onClose}
      onSubmit={submit}
    >
      <fieldset role="radiogroup" aria-label="Método de reembolso">
        <legend className="pb-2 text-sm font-medium">
          Método de reembolso
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {METHODS.map((method) => (
            <label
              key={method}
              className="flex min-h-11 cursor-pointer items-center justify-center rounded-[var(--radius-button)] border border-primary px-2 text-center text-sm font-medium has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2"
            >
              <input
                type="radio"
                name="metodo-reembolso"
                className="sr-only"
                checked={refundMethod === method}
                onChange={() => setRefundMethod(method)}
              />
              {PAYMENT_METHOD_LABELS[method]}
            </label>
          ))}
        </div>
      </fieldset>
    </ReasonDialog>
  );
}
