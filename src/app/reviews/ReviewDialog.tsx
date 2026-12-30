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

function consequence({ refund }: Review): string {
  return refund
    ? `Devuelve ${formatMXN(refund.amountCents)} al cliente (${PAYMENT_METHOD_LABELS[refund.method]}) y anótalo en el motivo. No anules la venta: el primer pago es válido.`
    : "Sale de la lista, pero la operación no se aplica y la cuenta no cambia. Escribe en el motivo qué hiciste.";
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
