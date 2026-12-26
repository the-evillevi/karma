import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { can } from "../../domain/access.ts";
import { accountSummary, openOrders } from "../../domain/accounts.ts";
import { hasUnsentLines } from "../../domain/comanda.ts";
import type { PosState } from "../../domain/journal.ts";
import { formatMXN } from "../../domain/money.ts";
import { configureTables } from "../../domain/tables.ts";
import { CancelAccountDialog } from "../cancel/CancelAccountDialog.tsx";
import { catalog } from "../catalog.ts";
import { timeOfDay } from "../clock.ts";
import { useCommand, usePosState, useSession } from "../context.tsx";
import { accountConflict, useDraft } from "../draft.ts";
import type { Draft } from "../draft.ts";
import { draftConflictMessage, errorMessage } from "../errors.ts";
import { navigate } from "../router.ts";
import { useToast } from "../toast.tsx";
import { itemCountLabel } from "../station/OrderPanel.tsx";

function capturingMessage(draft: Draft, state: PosState): string {
  const account = draft.orderId ? state.orders[draft.orderId] : undefined;
  if (account && account.status !== "open") {
    return "La cuenta que tenías en Venta se cerró en otra pantalla. Empieza una cuenta nueva en Venta antes de abrir otra. Si tenías cambios sin guardar, anótalos: se pierden al empezarla.";
  }
  if (account && account.version !== draft.baseVersion) {
    return "La cuenta que tenías en Venta cambió en otra pantalla. Ábrela de nuevo antes de abrir otra. Si tenías cambios sin guardar, anótalos: se pierden al abrirla.";
  }
  return "Hay una orden en captura. Guárdala o vacíala en Venta antes de abrir otra cuenta.";
}

export function Accounts() {
  const state = usePosState();
  const run = useCommand();
  const { user } = useSession();
  const [draft, setDraft] = useDraft();
  const toast = useToast();
  const [cancelling, setCancelling] = useState<{
    orderId: string;
    returnFocus: HTMLElement;
  } | null>(null);
  const orders = openOrders(state);
  const mayCancel = user ? can(user.role, "cancel") : false;
  const mayConfigure = user ? can(user.role, "configure-tables") : false;

  function open(orderId: string) {
    const order = state.orders[orderId];
    if (draft.lines.length > 0 && draft.orderId !== orderId) {
      toast.error(capturingMessage(draft, state));
      return;
    }
    const beingEdited = draft.orderId === orderId;
    if (beingEdited && draft.baseVersion === order.version) {
      navigate("/");
      return;
    }
    if (beingEdited) {
      toast.error(
        "Se abrió la versión actual de la cuenta. Si tenías cambios sin guardar, vuelve a capturarlos.",
      );
    }
    setDraft({
      orderId,
      baseVersion: order.version,
      header: order.header,
      lines: order.lines,
    });
    navigate("/");
  }

  function startCancelling(orderId: string, returnFocus: HTMLElement) {
    const conflict = accountConflict(draft, state.orders[orderId]);
    if (conflict) {
      toast.error(draftConflictMessage(conflict));
      return;
    }
    setCancelling({ orderId, returnFocus });
  }

  async function setTables(count: number) {
    try {
      await run((current, meta) => configureTables(current, meta, { count }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-medium">Cuentas abiertas</h1>
        {mayConfigure && (
          <div className="flex items-center gap-2 text-sm">
            <span id="tables-label">Mesas configuradas</span>
            <Button
              variant="outline"
              size="icon"
              aria-label="Quitar una mesa"
              disabled={state.tableCount === 0}
              onClick={() => setTables(state.tableCount - 1)}
            >
              <Minus />
            </Button>
            <output
              aria-labelledby="tables-label"
              className="min-w-8 text-center font-medium tabular-nums"
            >
              {state.tableCount}
            </output>
            <Button
              variant="outline"
              size="icon"
              aria-label="Agregar una mesa"
              onClick={() => setTables(state.tableCount + 1)}
            >
              <Plus />
            </Button>
          </div>
        )}
      </div>

      {orders.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-16 text-center">
          <p className="text-sm font-medium">No hay cuentas abiertas</p>
          <p className="text-sm text-muted-foreground">
            Captura una orden en Venta y toca «Guardar cuenta».
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-3">
          {orders.map((order) => {
            const summary = accountSummary(order, catalog.taxRateBps);
            return (
              <li
                key={order.orderId}
                aria-label={`Cuenta ${summary.folio}`}
                className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-card p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-medium">{summary.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {summary.folio} · {summary.typeLabel}
                    </p>
                  </div>
                  <p className="font-display text-2xl leading-none tabular-nums">
                    {formatMXN(summary.totalCents)}
                  </p>
                </div>
                <p className="text-sm text-muted-foreground">
                  {itemCountLabel(summary.itemCount)} · {summary.responsible} ·{" "}
                  {timeOfDay(summary.openedAt)}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {hasUnsentLines(state, order.orderId) ? (
                    <Badge variant="pending">Por enviar a cocina</Badge>
                  ) : (
                    <Badge variant="outline">Enviada a cocina</Badge>
                  )}
                  <div className="flex items-center gap-1">
                    {mayCancel && (
                      <Button
                        variant="ghost"
                        aria-label={`Cancelar ${summary.folio}`}
                        onClick={(event) =>
                          startCancelling(order.orderId, event.currentTarget)
                        }
                      >
                        Cancelar
                      </Button>
                    )}
                    <Button onClick={() => open(order.orderId)}>Abrir</Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {cancelling && (
        <CancelAccountDialog
          order={state.orders[cancelling.orderId]}
          returnFocus={cancelling.returnFocus}
          onClose={() => setCancelling(null)}
        />
      )}
    </section>
  );
}
