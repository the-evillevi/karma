import { useState } from "react";
import { cancelOrder } from "../../domain/cancellations.ts";
import type { Order } from "../../domain/journal.ts";
import { formatMXN } from "../../domain/money.ts";
import { headerLabel } from "../../domain/order-header.ts";
import { orderTotals } from "../../domain/order.ts";
import { catalog } from "../catalog.ts";
import {
  EMPTY_DRAFT,
  hasUnsavedChanges,
  loadDraft,
  storeDraft,
} from "../draft.ts";
import { useGuardedSave } from "../menu/ProductDialogs.tsx";
import { ReasonDialog } from "./ReasonDialog.tsx";

export const UNSAVED_CHANGES =
  "Esta cuenta tiene cambios sin guardar. Guárdala o deja de editarla antes de cancelarla.";

type CancelAccountDialogProps = {
  order: Order;
  returnFocus: HTMLElement;
  onClose: () => void;
  onCancelled?: () => void;
};

export function CancelAccountDialog({
  order,
  returnFocus,
  onClose,
  onCancelled,
}: CancelAccountDialogProps) {
  const [openedVersion] = useState(order.version);
  const [reason, setReason] = useState("");
  const { failure, busy, save } = useGuardedSave(() => {
    const draft = loadDraft();
    if (draft.orderId === order.orderId && !hasUnsavedChanges(draft, order)) {
      storeDraft(EMPTY_DRAFT);
    }
    onClose();
    onCancelled?.();
  });
  const { totalCents } = orderTotals(order.lines, catalog.taxRateBps);

  function submit() {
    const input = {
      orderId: order.orderId,
      expectedVersion: openedVersion,
      reason,
    };
    void save(
      (state, meta) => cancelOrder(state, meta, input),
      `Cuenta ${order.folio} cancelada`,
    );
  }

  return (
    <ReasonDialog
      title={`Cancelar cuenta ${order.folio}`}
      description={`${headerLabel(order.header)} · ${formatMXN(totalCents)}`}
      consequence="La cuenta ya no se podrá cobrar y cocina verá canceladas sus comandas pendientes. No se puede deshacer."
      submitLabel="Cancelar cuenta"
      busy={busy}
      failure={failure}
      reason={reason}
      returnFocus={returnFocus}
      onReasonChange={setReason}
      onClose={onClose}
      onSubmit={submit}
    />
  );
}
