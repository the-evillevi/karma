import { useState } from "react";
import { PAYMENT_METHOD_LABELS } from "../../domain/checkout.ts";
import { formatMXN } from "../../domain/money.ts";
import { markReviewed } from "../../domain/reviews.ts";
import type { HeldPayment, HeldRefund, Review } from "../../domain/reviews.ts";
import { ReasonDialog } from "../cancel/ReasonDialog.tsx";
import { useGuardedSave } from "../menu/ProductDialogs.tsx";

type ReviewDialogProps = {
  review: Review;
  reviewed: boolean;
  returnFocus: HTMLElement;
  onClose: () => void;
};

function refundOfVoidedCharge({
  amountCents,
  method,
  missingCents,
  by,
}: NonNullable<HeldPayment["returned"]>): string {
  const refund = `Al anular este cobro se indicó devolver ${formatMXN(amountCents)} (${PAYMENT_METHOD_LABELS[method]}). Pregunta a ${by} si el cliente ya los recibió. Si no, devuélvelos y anótalo en el motivo.`;
  return missingCents > 0
    ? `${refund} La propina de ${formatMXN(missingCents)} no se incluyó: si el cliente pagó dos veces, devuélvela también.`
    : refund;
}

function refundOfAppliedSale(
  { amountCents, method, saleStillPaid }: HeldRefund,
  by: string,
): string {
  const label = PAYMENT_METHOD_LABELS[method];
  const refund = `${formatMXN(amountCents)} (${label})`;
  return saleStillPaid
    ? `Al anular se indicó devolver ${refund}, pero la venta sigue cobrada. Pregunta a ${by} si el cliente ya los recibió. Si es así, anúlala en Ventas de hoy con reembolso en ${label} y no entregues el dinero otra vez. Si la venta es de otro día, anótalo en el motivo.`
    : `La venta ya estaba anulada. Revisa si se devolvieron ${refund} dos veces y anótalo en el motivo.`;
}

function consequence({ payment, refund, by }: Review): string {
  if (refund) return refundOfAppliedSale(refund, by);
  if (!payment) {
    return "Sale de la lista, pero la operación no se aplica y la cuenta no cambia. Escribe en el motivo qué hiciste.";
  }
  if (payment.returned) return refundOfVoidedCharge(payment.returned);
  const amount = formatMXN(payment.amountCents);
  const method = PAYMENT_METHOD_LABELS[payment.method];
  switch (payment.situation) {
    case "already-paid":
      return `Pregunta a ${by} si este cobro ya se devolvió. Si no, devuelve ${amount} al cliente (${method}) y anótalo en el motivo. No anules la venta: el primer pago es válido.`;
    case "paid-later":
      return `La cuenta se cobró después. Si el cliente pagó dos veces, devuelve ${amount} (${method}) y anótalo en el motivo.`;
    case "open":
      return `Se recibieron ${amount} (${method}) y la cuenta sigue abierta. Aclara ese pago antes de cobrarla y anótalo en el motivo.`;
    case "closed":
      return `La cuenta ya está cancelada o anulada. Si no se ha devuelto este cobro, devuelve ${amount} al cliente (${method}) y anótalo en el motivo.`;
  }
}

export function ReviewDialog({
  review,
  reviewed,
  returnFocus,
  onClose,
}: ReviewDialogProps) {
  const [reason, setReason] = useState("");
  const { failure, busy, save, clearFailure } = useGuardedSave(onClose);
  const { operationId } = review;

  return (
    <ReasonDialog
      title="Marcar como revisado"
      description={`${review.what} · ${review.account}`}
      consequence={consequence(review)}
      submitLabel="Marcar como revisado"
      busy={busy}
      failure={failure}
      alreadyDone={
        reviewed && !busy
          ? "Esto ya se marcó como revisado en otra pantalla."
          : undefined
      }
      reason={reason}
      returnFocus={returnFocus}
      onReasonChange={setReason}
      onEdit={clearFailure}
      onClose={onClose}
      onSubmit={() =>
        void save(
          (state, meta) => markReviewed(state, meta, { operationId, reason }),
          "Marcado como revisado",
        )
      }
    />
  );
}
