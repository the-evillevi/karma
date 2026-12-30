import { useState } from "react";
import { PAYMENT_METHOD_LABELS } from "../../domain/checkout.ts";
import { formatMXN } from "../../domain/money.ts";
import { markReviewed } from "../../domain/reviews.ts";
import type { Review } from "../../domain/reviews.ts";
import { ReasonDialog } from "../cancel/ReasonDialog.tsx";
import { useGuardedSave } from "../menu/ProductDialogs.tsx";

type ReviewDialogProps = {
  review: Review;
  reviewed: boolean;
  returnFocus: HTMLElement;
  onClose: () => void;
};

function consequence({ payment }: Review): string {
  if (!payment) {
    return "Sale de la lista, pero la operación no se aplica y la cuenta no cambia. Escribe en el motivo qué hiciste.";
  }
  const amount = formatMXN(payment.amountCents);
  const method = PAYMENT_METHOD_LABELS[payment.method];
  switch (payment.situation) {
    case "already-paid":
      return `Devuelve ${amount} al cliente (${method}) y anótalo en el motivo. No anules la venta: el primer pago es válido.`;
    case "paid-later":
      return `La cuenta se cobró después. Si el cliente pagó dos veces, devuelve ${amount} (${method}) y anótalo en el motivo.`;
    case "open":
      return `Se recibieron ${amount} (${method}) y la cuenta sigue abierta. Aclara ese pago antes de cobrarla y anótalo en el motivo.`;
    case "closed":
      return `La cuenta ya está cancelada o anulada. Si no se ha devuelto este cobro, devuelve ${amount} al cliente (${method}) y anótalo en el motivo.`;
    case "returned":
      return `Este cobro de ${amount} (${method}) ya se devolvió en el dispositivo donde se hizo. No lo devuelvas otra vez.`;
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
