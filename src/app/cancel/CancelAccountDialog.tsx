import { useState } from "react";
import { cancelOrder } from "../../domain/cancellations.ts";
import type { Order } from "../../domain/journal.ts";
import { formatMXN } from "../../domain/money.ts";
import { headerLabel } from "../../domain/order-header.ts";
import { orderTotals } from "../../domain/order.ts";
import { catalog } from "../catalog.ts";
import {
  EMPTY_DRAFT,
  accountConflict,
  hasUnsavedChanges,
  loadLatestDraft,
  requireNoConflict,
  storeDraft,
  useDraft,
} from "../draft.ts";
import { draftConflictMessage } from "../errors.ts";
import { useGuardedSave } from "../menu/ProductDialogs.tsx";
import { ReasonDialog } from "./ReasonDialog.tsx";
import { changedInAnotherTab } from "./changed.ts";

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
  const [opened] = useState(order);
  const [reason, setReason] = useState("");
  const { failure, busy, save, clearFailure } = useGuardedSave(() => {
    const latest = loadLatestDraft();
    if (
      latest.orderId === opened.orderId &&
      !hasUnsavedChanges(latest, opened)
    ) {
      storeDraft(EMPTY_DRAFT);
    }
    onClose();
    onCancelled?.();
  });
  const [draft] = useDraft();
  const conflict = accountConflict(draft, opened);
  const { totalCents } = orderTotals(opened.lines, catalog.taxRateBps);

  function submit() {
    if (conflict) return;
    const input = {
      orderId: opened.orderId,
      expectedVersion: opened.version,
      reason,
    };
    void save((state, meta) => {
      requireNoConflict(accountConflict(loadLatestDraft(), opened));
      return cancelOrder(state, meta, input);
    }, `Cuenta ${opened.folio} cancelada`);
  }

  return (
    <ReasonDialog
      title={`Cancelar cuenta ${opened.folio}`}
      description={`${headerLabel(opened.header)} · ${formatMXN(totalCents)}`}
      consequence="La cuenta ya no se podrá cobrar y cocina verá canceladas sus comandas pendientes. No se puede deshacer."
      submitLabel="Cancelar cuenta"
      busy={busy}
      failure={conflict ? draftConflictMessage(conflict) : failure}
      alreadyDone={busy ? undefined : changedInAnotherTab(opened, order)}
      reason={reason}
      returnFocus={returnFocus}
      onReasonChange={setReason}
      onEdit={clearFailure}
      onClose={onClose}
      onSubmit={submit}
    />
  );
}
