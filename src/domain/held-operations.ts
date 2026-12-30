import type {
  Actor,
  Comanda,
  CommandBatch,
  Order,
  PosEvent,
  PosState,
} from "./journal.ts";

export type HeldOperation = {
  batch: CommandBatch;
  orderId: string | null;
  account: Order | null;
  review: { at: string; by: Actor; reason: string } | null;
};

type AccountChange = Extract<PosEvent, { baseCommandId?: string | null }>;

function accountIn(state: PosState, orderId: string): Order | null {
  return Object.hasOwn(state.orders, orderId) ? state.orders[orderId] : null;
}

function comandaIn(state: PosState, comandaId: string): Comanda | null {
  return Object.hasOwn(state.comandas, comandaId)
    ? state.comandas[comandaId]
    : null;
}

function followsLastChange(
  account: Order | null,
  event: AccountChange,
): boolean {
  if (account === null) {
    return event.type === "order-saved" && !event.baseCommandId;
  }
  if (event.baseCommandId === undefined) return true;
  if (event.type === "sale-closed" && account.sale !== null) return false;
  return event.baseCommandId === account.lastCommandId;
}

function accountOfHeldComanda(
  state: PosState,
  comandaId: string,
): string | null {
  for (const { batch } of state.held) {
    for (const event of batch.events) {
      if (event.type === "comanda-sent" && event.comandaId === comandaId) {
        return event.orderId;
      }
    }
  }
  return null;
}

function tookEffect(state: PosState, commandId: string): boolean {
  return (
    Object.hasOwn(state.applied, commandId) &&
    !state.held.some(({ batch }) => batch.commandId === commandId)
  );
}

export function operationToHold(
  state: PosState,
  batch: CommandBatch,
): HeldOperation | null {
  const hold = (orderId: string | null): HeldOperation => ({
    batch,
    orderId,
    account: orderId === null ? null : accountIn(state, orderId),
    review: null,
  });
  const changedHere = new Set<string>();
  const sentHere = new Set<string>();
  for (const event of batch.events) {
    switch (event.type) {
      case "order-saved":
      case "comanda-sent":
      case "sale-closed":
      case "order-cancelled":
      case "line-cancelled":
      case "sale-voided": {
        const { orderId } = event;
        if (
          !changedHere.has(orderId) &&
          !followsLastChange(accountIn(state, orderId), event)
        ) {
          return hold(orderId);
        }
        changedHere.add(orderId);
        if (event.type === "comanda-sent") sentHere.add(event.comandaId);
        break;
      }
      case "preparation-advanced":
      case "cancellation-acknowledged": {
        if (sentHere.has(event.comandaId)) break;
        const comanda = comandaIn(state, event.comandaId);
        if (comanda === null) {
          return hold(accountOfHeldComanda(state, event.comandaId));
        }
        if (
          event.type === "cancellation-acknowledged" &&
          event.cancellationId &&
          !tookEffect(state, event.cancellationId)
        ) {
          return hold(comanda.orderId);
        }
        break;
      }
    }
  }
  return null;
}

export function pendingReviews(state: PosState): HeldOperation[] {
  return state.held.filter(({ review }) => review === null);
}
