import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cancelLine, unservedQuantity } from "../../domain/cancellations.ts";
import type { Order } from "../../domain/journal.ts";
import { formatMXN } from "../../domain/money.ts";
import {
  changeQuantity,
  lineDetail,
  lineUnitCents,
  type OrderLine,
} from "../../domain/order.ts";
import { usePosState } from "../context.tsx";
import {
  hasUnsavedChanges,
  loadDraft,
  storeDraft,
  useDraft,
} from "../draft.ts";
import type { Draft } from "../draft.ts";
import { useGuardedSave } from "../menu/ProductDialogs.tsx";
import { ReasonDialog } from "./ReasonDialog.tsx";

type CancelLineDialogProps = {
  order: Order;
  line: OrderLine;
  returnFocus: HTMLElement;
  onClose: () => void;
};

function removeFromDraft(order: Order, lineId: string, quantity: number): void {
  const draft = loadDraft();
  if (draft.orderId !== order.orderId) return;
  storeDraft({
    ...draft,
    baseVersion: order.version,
    lines: changeQuantity(draft.lines, lineId, -quantity),
  });
}

const UNSAVED_REMOVALS =
  "Quitaste partidas sin guardar y la cuenta quedaría vacía. Guarda la cuenta antes de cancelar esta partida.";

function emptiesUnsavedDraft(
  draft: Draft,
  order: Order,
  lineId: string,
  quantity: number,
): boolean {
  return (
    hasUnsavedChanges(draft, order) &&
    changeQuantity(draft.lines, lineId, -quantity).length === 0
  );
}

function kitchenNotice(quantity: number, unserved: number): string {
  if (unserved === 0) return "Ya se entregó, así que cocina no recibe aviso.";
  if (quantity <= unserved) return "Se avisa a cocina.";
  return `Se avisa a cocina de ${unserved}; el resto ya se entregó.`;
}

export function CancelLineDialog({
  order,
  line,
  returnFocus,
  onClose,
}: CancelLineDialogProps) {
  const [openedVersion] = useState(order.version);
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState("");
  const { failure, busy, save } = useGuardedSave((after) => {
    removeFromDraft(after.orders[order.orderId], line.lineId, quantity);
    onClose();
  });
  const unserved = unservedQuantity(usePosState(), order.orderId, line.lineId);
  const sent = order.sentQuantities[line.lineId] ?? 0;
  const [draft] = useDraft();
  const emptiesDraft = emptiesUnsavedDraft(draft, order, line.lineId, quantity);
  const detail = lineDetail(line);
  const account = `Cuenta ${order.folio} · Enviados a cocina: ${sent}`;
  const what = `${quantity} × ${line.name}`;

  function submit() {
    if (emptiesDraft) return;
    const input = {
      orderId: order.orderId,
      expectedVersion: openedVersion,
      lineId: line.lineId,
      quantity,
      reason,
    };
    void save(
      (state, meta) => cancelLine(state, meta, input),
      `${what} cancelado de ${order.folio}`,
    );
  }

  return (
    <ReasonDialog
      title={`Cancelar ${line.name}`}
      description={detail === "" ? account : `${detail} · ${account}`}
      consequence={`Se descuentan ${formatMXN(lineUnitCents(line) * quantity)} de la cuenta. ${kitchenNotice(quantity, unserved)}`}
      submitLabel={`Cancelar ${what}`}
      busy={busy}
      failure={emptiesDraft ? UNSAVED_REMOVALS : failure}
      reason={reason}
      returnFocus={returnFocus}
      onReasonChange={setReason}
      onClose={onClose}
      onSubmit={submit}
    >
      <div className="flex items-center justify-between gap-3">
        <span id="cantidad-cancelar" className="text-sm font-medium">
          Cantidad a cancelar
        </span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Cancelar uno menos"
            disabled={quantity <= 1}
            onClick={() => setQuantity(quantity - 1)}
          >
            <Minus />
          </Button>
          <output
            aria-labelledby="cantidad-cancelar"
            className="min-w-9 text-center text-sm font-medium tabular-nums"
          >
            {quantity}
          </output>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Cancelar uno más"
            disabled={quantity >= sent}
            onClick={() => setQuantity(quantity + 1)}
          >
            <Plus />
          </Button>
        </div>
      </div>
    </ReasonDialog>
  );
}
