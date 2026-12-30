import type {
  Comanda,
  CommandBatch,
  CommandMeta,
  Order,
  PosState,
  PreparationStatus,
  StatusEntry,
} from "./journal.ts";
import { can } from "./access.ts";
import { PREPARATION_STEPS, quantityOf } from "./journal.ts";
import { CommandRejectedError, requireNotVoid } from "./commands.ts";

export const PREPARATION_LABELS: Record<PreparationStatus, string> = {
  queued: "En cola",
  preparing: "Preparando",
  ready: "Lista",
  served: "Entregada",
  cancelled: "Cancelada",
};

export const NEXT_ACTION_LABELS: Record<PreparationStatus, string | null> = {
  queued: "Empezar",
  preparing: "Marcar lista",
  ready: "Entregar",
  served: null,
  cancelled: null,
};

export function nextPreparationStatus(
  status: PreparationStatus,
): PreparationStatus | null {
  if (status === "cancelled") return null;
  return PREPARATION_STEPS[PREPARATION_STEPS.indexOf(status) + 1] ?? null;
}

function sentQuantity(order: Order, lineId: string): number {
  return quantityOf(order.sentQuantities, lineId);
}

export function sendComanda(
  state: PosState,
  meta: CommandMeta,
  input: { orderId: string; comandaId: string },
): CommandBatch {
  if (!can(meta.actor.role, "send-comanda")) {
    throw new CommandRejectedError("not-allowed", "send-comanda");
  }
  const order = Object.hasOwn(state.orders, input.orderId)
    ? state.orders[input.orderId]
    : undefined;
  if (!order) throw new CommandRejectedError("unknown-order");
  requireNotVoid(order);
  const lines = order.lines
    .filter((line) => line.quantity > sentQuantity(order, line.lineId))
    .map((line) => ({
      lineId: line.lineId,
      name: line.name,
      quantity: line.quantity - sentQuantity(order, line.lineId),
      modifiers: line.modifiers.map((modifier) => modifier.name),
      note: line.note,
    }));
  if (lines.length === 0) throw new CommandRejectedError("nothing-new");
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "comanda-sent",
        orderId: input.orderId,
        baseCommandId: order.lastCommandId,
        comandaId: input.comandaId,
        lines,
      },
    ],
  };
}

export function advancePreparation(
  state: PosState,
  meta: CommandMeta,
  input: { comandaId: string; to: PreparationStatus },
): CommandBatch {
  if (!can(meta.actor.role, "send-comanda")) {
    throw new CommandRejectedError("not-allowed", "send-comanda");
  }
  const comanda = Object.hasOwn(state.comandas, input.comandaId)
    ? state.comandas[input.comandaId]
    : undefined;
  if (!comanda) throw new CommandRejectedError("unknown-comanda");
  if (comanda.status === "served")
    throw new CommandRejectedError("comanda-finished");
  if (comanda.status === "cancelled")
    throw new CommandRejectedError("comanda-cancelled");
  if (input.to !== nextPreparationStatus(comanda.status)) {
    throw new CommandRejectedError("invalid-preparation-step");
  }
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "preparation-advanced",
        comandaId: input.comandaId,
        status: input.to,
      },
    ],
  };
}

function isFinished(status: PreparationStatus): boolean {
  return status === "served" || status === "cancelled";
}

export function acknowledgeCancellation(
  state: PosState,
  meta: CommandMeta,
  input: { comandaId: string; cancellationId?: string | null },
): CommandBatch {
  if (!can(meta.actor.role, "send-comanda")) {
    throw new CommandRejectedError("not-allowed", "send-comanda");
  }
  const comanda = Object.hasOwn(state.comandas, input.comandaId)
    ? state.comandas[input.comandaId]
    : undefined;
  if (!comanda) throw new CommandRejectedError("unknown-comanda");
  if (comanda.status !== "cancelled") {
    throw new CommandRejectedError("comanda-not-cancelled");
  }
  if (comanda.acknowledged) {
    throw new CommandRejectedError("already-acknowledged");
  }
  if (
    input.cancellationId !== undefined &&
    input.cancellationId !== comanda.cancellationId
  ) {
    throw new CommandRejectedError("cancellation-changed");
  }
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "cancellation-acknowledged",
        comandaId: input.comandaId,
        cancellationId: comanda.cancellationId,
      },
    ],
  };
}

export function pendingComandas(state: PosState): Comanda[] {
  return comandasInOrder(state, (comanda) => !isFinished(comanda.status));
}

export function kitchenComandas(state: PosState): Comanda[] {
  return comandasInOrder(
    state,
    (comanda) => comanda.status !== "served" && comanda.acknowledged === null,
  );
}

function comandasInOrder(
  state: PosState,
  matches: (comanda: Comanda) => boolean,
): Comanda[] {
  return Object.values(state.comandas)
    .filter(matches)
    .sort(
      (left, right) =>
        compare(left.sentAt, right.sentAt) ||
        compare(left.comandaId, right.comandaId),
    );
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function hasUnsentLines(state: PosState, orderId: string): boolean {
  const order = Object.hasOwn(state.orders, orderId)
    ? state.orders[orderId]
    : undefined;
  return (
    order?.lines.some(
      (line) => line.quantity > sentQuantity(order, line.lineId),
    ) ?? false
  );
}

export type StatusTime = {
  status: PreparationStatus;
  minutes: number;
  current: boolean;
};

function minutesBetween(from: string, to: string): number {
  return Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));
}

function stepsOnTime(comanda: Comanda): StatusEntry[] {
  return comanda.statusHistory.filter((entry) => !entry.late);
}

function stepStarts(comanda: Comanda): string[] {
  const starts: string[] = [];
  for (const entry of stepsOnTime(comanda)) {
    const previous = starts[starts.length - 1];
    starts.push(
      previous === undefined || Date.parse(entry.at) >= Date.parse(previous)
        ? entry.at
        : previous,
    );
  }
  return starts;
}

function clockEnd(comanda: Comanda, starts: string[], now: string): string {
  return isFinished(comanda.status) ? starts[starts.length - 1] : now;
}

export function timeInStatus(comanda: Comanda, now: string): StatusTime[] {
  const starts = stepStarts(comanda);
  return stepsOnTime(comanda).map((item, index, history) => ({
    status: item.status,
    minutes: minutesBetween(
      starts[index],
      starts[index + 1] ?? clockEnd(comanda, starts, now),
    ),
    current: index === history.length - 1,
  }));
}

export function totalMinutes(comanda: Comanda, now: string): number {
  return minutesBetween(
    comanda.sentAt,
    clockEnd(comanda, stepStarts(comanda), now),
  );
}

export function durationLabel(minutes: number): string {
  if (minutes === 0) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${hours} h` : `${hours} h ${remainder} min`;
}

export type Urgency = "on-time" | "due-soon" | "overdue";

const MINUTE = 60_000;

export const STATUS_TARGETS: Partial<Record<PreparationStatus, number>> = {
  queued: 5 * MINUTE,
  preparing: 15 * MINUTE,
  ready: 3 * MINUTE,
};

export function urgency(comanda: Comanda, now: string): Urgency {
  const target = STATUS_TARGETS[comanda.status];
  if (target === undefined) return "on-time";
  const starts = stepStarts(comanda);
  const elapsed = Date.parse(now) - Date.parse(starts[starts.length - 1]);
  if (elapsed >= target) return "overdue";
  if (elapsed * 2 >= target) return "due-soon";
  return "on-time";
}
