import { useState } from "react";
import { cancelOrder } from "../../domain/cancellations.ts";
import type { Order } from "../../domain/journal.ts";
import { formatMXN } from "../../domain/money.ts";
import { headerLabel } from "../../domain/order-header.ts";
import { orderTotals } from "../../domain/order.ts";
import { catalog } from "../catalog.ts";
import { discardDraftOf, useDraft } from "../draft.ts";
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
  const [openedVersion] = useState(order.version);
  const [reason, setReason] = useState("");
  const [draft] = useDraft();
  const { failure, busy, save, clearFailure } = useGuardedSave(() => {
    discardDraftOf(order.orderId, draft);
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
      alreadyDone={busy ? undefined : changedInAnotherTab(openedVersion, order)}
      reason={reason}
      returnFocus={returnFocus}
      onReasonChange={setReason}
      onEdit={clearFailure}
      onClose={onClose}
      onSubmit={submit}
    />
  );
}
