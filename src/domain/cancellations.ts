import { can } from "./access.ts";
import { pendingComandas } from "./comanda.ts";
import { CommandRejectedError, requireOpen } from "./commands.ts";
import type { CommandBatch, CommandMeta, Order, PosState } from "./journal.ts";

export type CancelOrderInput = {
  orderId: string;
  expectedVersion?: number;
  reason: string;
};

function requireCancelPermission(meta: CommandMeta): void {
  if (!can(meta.actor.role, "cancel")) {
    throw new CommandRejectedError("not-allowed", "cancel");
  }
}

function requireReason(reason: string): string {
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

function requireVersion(order: Order, expected: number | undefined): void {
  if (expected !== undefined && expected !== order.version) {
    throw new CommandRejectedError("account-changed");
  }
}

export type CancelLineInput = {
  orderId: string;
  expectedVersion?: number;
  lineId: string;
  quantity: number;
  reason: string;
};

export function cancelLine(
  ...args: [PosState, CommandMeta, CancelLineInput]
): CommandBatch {
  throw new Error(`not implemented: ${args.length}`);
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
        reason: requireReason(input.reason),
        comandaIds: pendingComandas(state)
          .filter((comanda) => comanda.orderId === input.orderId)
          .map((comanda) => comanda.comandaId),
      },
    ],
  };
}
