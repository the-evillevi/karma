import { Ban } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  NEXT_ACTION_LABELS,
  PREPARATION_LABELS,
  acknowledgeCancellation,
  advancePreparation,
  kitchenComandas,
  nextPreparationStatus,
  pendingComandas,
} from "../../domain/comanda.ts";
import { remainingQuantity } from "../../domain/journal.ts";
import type { Comanda, ComandaLine } from "../../domain/journal.ts";
import { headerLabel } from "../../domain/order-header.ts";
import { timeOfDay, useNow } from "../clock.ts";
import { useCommand, usePosState } from "../context.tsx";
import { errorMessage } from "../errors.ts";
import { StatusPill } from "../kitchen/StatusPill.tsx";
import { useToast } from "../toast.tsx";

function KitchenLine({
  comanda,
  line,
}: {
  comanda: Comanda;
  line: ComandaLine;
}) {
  const remaining = remainingQuantity(comanda, line.lineId);
  const cancelled = line.quantity - remaining;
  const nothingToPrepare = remaining === 0 || comanda.status === "cancelled";
  return (
    <li className="flex gap-3">
      <div
        className={cn("flex min-w-0 gap-3", nothingToPrepare && "line-through")}
      >
        <span className="min-w-8 text-lg leading-tight font-medium tabular-nums">
          {nothingToPrepare ? line.quantity : remaining}×
        </span>
        <div className="min-w-0">
          <p className="text-base leading-tight font-medium">{line.name}</p>
          {line.modifiers.length > 0 && (
            <p className="text-sm">{line.modifiers.join(" · ")}</p>
          )}
          {line.note !== "" && (
            <p className="mt-1 rounded-[var(--radius-sm)] bg-accent px-2 py-1 text-sm font-medium">
              Nota: {line.note}
            </p>
          )}
        </div>
      </div>
      {cancelled > 0 && comanda.status !== "cancelled" && (
        <Badge variant="danger" className="ml-auto self-start">
          <Ban aria-hidden="true" />
          <span>
            {cancelled} {cancelled === 1 ? "cancelado" : "cancelados"}
          </span>
        </Badge>
      )}
    </li>
  );
}

export function Kitchen() {
  const state = usePosState();
  const run = useCommand();
  const toast = useToast();
  const comandas = kitchenComandas(state);
  const pendingCount = pendingComandas(state).length;
  const now = useNow();

  async function advance(comanda: Comanda) {
    const to = nextPreparationStatus(comanda.status);
    if (!to) return;
    try {
      await run((current, meta) =>
        advancePreparation(current, meta, {
          comandaId: comanda.comandaId,
          to,
        }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function acknowledge({ comandaId, cancellationId }: Comanda) {
    try {
      await run((current, meta) =>
        acknowledgeCancellation(current, meta, { comandaId, cancellationId }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <section className="flex w-full flex-col gap-4 overflow-y-auto p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="text-xl font-medium">Cocina</h1>
        <p className="text-sm text-muted-foreground">
          {pendingCount === 1
            ? "1 comanda pendiente"
            : `${pendingCount} comandas pendientes`}
        </p>
      </div>

      {comandas.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-16 text-center">
          <p className="text-sm font-medium">Sin comandas pendientes</p>
          <p className="text-sm text-muted-foreground">
            Las comandas aparecen aquí en cuanto caja las envía.
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] items-start gap-3">
          {comandas.map((comanda) => (
            <li
              key={comanda.comandaId}
              aria-label={`Comanda ${comanda.folio}`}
              className="flex flex-col gap-3 rounded-[var(--radius-card-large)] border border-border bg-card p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-lg leading-tight font-medium">
                    {headerLabel(comanda.header)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {comanda.folio} · {timeOfDay(comanda.sentAt)} ·{" "}
                    {comanda.sentBy.name}
                  </p>
                </div>
                {comanda.status === "cancelled" ? (
                  <Badge variant="danger">
                    <Ban aria-hidden="true" />
                    {PREPARATION_LABELS.cancelled}
                  </Badge>
                ) : (
                  <StatusPill comanda={comanda} now={now} />
                )}
              </div>
              <ul className="flex flex-col gap-2 border-y border-border py-3">
                {comanda.lines.map((line) => (
                  <KitchenLine
                    key={line.lineId}
                    comanda={comanda}
                    line={line}
                  />
                ))}
              </ul>
              {comanda.status === "cancelled" && (
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => acknowledge(comanda)}
                >
                  Enterado
                </Button>
              )}
              {nextPreparationStatus(comanda.status) && (
                <Button size="lg" onClick={() => advance(comanda)}>
                  {NEXT_ACTION_LABELS[comanda.status]}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
