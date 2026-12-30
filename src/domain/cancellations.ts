import { can } from "./access.ts";
import { pendingComandas } from "./comanda.ts";
import {
  CommandRejectedError,
  requireNotVoid,
  requireOpen,
} from "./commands.ts";
import type {
  Comanda,
  CommandBatch,
  CommandMeta,
  Order,
  PosState,
} from "./journal.ts";
import { PREPARATION_STEPS, quantityOf, remainingQuantity } from "./journal.ts";
import { changeQuantity } from "./order.ts";
import type { PaymentMethod } from "./payment.ts";

export type CancelOrderInput = {
  orderId: string;
  expectedVersion?: string;
  reason: string;
};

function requireCancelPermission(meta: CommandMeta): void {
  if (!can(meta.actor.role, "cancel")) {
    throw new CommandRejectedError("not-allowed", "cancel");
  }
}

export function requireReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed === "") throw new CommandRejectedError("reason-required");
  return trimmed;
}

function findOrder(state: PosState, orderId: string): Order {
  if (!Object.hasOwn(state.orders, orderId)) {
    throw new CommandRejectedError("unknown-order");
  }
  return state.orders[orderId];
}

function requireVersion(order: Order, expected: string | undefined): void {
  if (expected !== undefined && expected !== order.version) {
    throw new CommandRejectedError("account-changed");
  }
}

export type CancelLineInput = {
  orderId: string;
  expectedVersion?: string;
  lineId: string;
  quantity: number;
  reason: string;
};

export type VoidSaleInput = {
  orderId: string;
  expectedPaymentId?: string;
  refundMethod: PaymentMethod;
  reason: string;
};

export function voidSale(
  state: PosState,
  meta: CommandMeta,
  input: VoidSaleInput,
): CommandBatch {
  requireCancelPermission(meta);
  const order = findOrder(state, input.orderId);
  requireNotVoid(order);
  if (!order.sale) throw new CommandRejectedError("sale-not-closed");
  if (
    input.expectedPaymentId !== undefined &&
    input.expectedPaymentId !== order.sale.paymentId
  ) {
    throw new CommandRejectedError("account-changed");
  }
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "sale-voided",
        orderId: input.orderId,
        baseCommandId: order.lastCommandId,
        paymentId: order.sale.paymentId,
        amountCents: order.sale.totals.totalCents,
        refundMethod: input.refundMethod,
        reason: requireReason(input.reason),
      },
    ],
  };
}

function pendingComandasOf(state: PosState, orderId: string): Comanda[] {
  return pendingComandas(state).filter(
    (comanda) => comanda.orderId === orderId,
  );
}

export function unservedQuantity(
  state: PosState,
  orderId: string,
  lineId: string,
): number {
  return pendingComandasOf(state, orderId).reduce(
    (total, comanda) => total + remainingQuantity(comanda, lineId),
    0,
  );
}

export function cancelLine(
  state: PosState,
  meta: CommandMeta,
  input: CancelLineInput,
): CommandBatch {
  requireCancelPermission(meta);
  const order = findOrder(state, input.orderId);
  requireOpen(order);
  requireVersion(order, input.expectedVersion);
  const reason = requireReason(input.reason);
  const { lineId, quantity } = input;
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    quantity > quantityOf(order.sentQuantities, lineId)
  ) {
    throw new CommandRejectedError("invalid-cancel-quantity");
  }
  if (changeQuantity(order.lines, lineId, -quantity).length === 0) {
    throw new CommandRejectedError("last-line");
  }
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "line-cancelled",
        orderId: input.orderId,
        baseCommandId: order.lastCommandId,
        lineId,
        quantity,
        reason,
        comandas: takeFromPendingComandas(state, input),
      },
    ],
  };
}

function takeFromPendingComandas(
  state: PosState,
  { orderId, lineId, quantity }: CancelLineInput,
): { comandaId: string; quantity: number }[] {
  const leastProgressThenNewest = pendingComandasOf(state, orderId)
    .reverse()
    .sort(
      (left, right) =>
        PREPARATION_STEPS.indexOf(left.status) -
        PREPARATION_STEPS.indexOf(right.status),
    );
  let missing = quantity;
  return leastProgressThenNewest.flatMap((comanda) => {
    const taken = Math.min(missing, remainingQuantity(comanda, lineId));
    if (taken === 0) return [];
    missing -= taken;
    return [{ comandaId: comanda.comandaId, quantity: taken }];
  });
}

export function cancelOrder(
  state: PosState,
  meta: CommandMeta,
  input: CancelOrderInput,
): CommandBatch {
  requireCancelPermission(meta);
  const order = findOrder(state, input.orderId);
  requireOpen(order);
  requireVersion(order, input.expectedVersion);
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "order-cancelled",
        orderId: input.orderId,
        baseCommandId: order.lastCommandId,
        reason: requireReason(input.reason),
        comandaIds: pendingComandasOf(state, input.orderId).map(
          (comanda) => comanda.comandaId,
        ),
      },
    ],
  };
}
