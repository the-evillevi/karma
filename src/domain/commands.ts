import type { Permission } from "./access.ts";
import { can } from "./access.ts";
import type {
  CommandBatch,
  CommandMeta,
  Order,
  OrderHeader,
  PosState,
} from "./journal.ts";
import { nextFolio } from "./folios.ts";
import { canonicalJson } from "./journal.ts";
import type { OrderLine } from "./order.ts";
import { missingCustomerFields, trimCustomer } from "./order-header.ts";

export type CommandRejection =
  | "not-allowed"
  | "empty-order"
  | "order-closed"
  | "order-cancelled"
  | "reason-required"
  | "invalid-cancel-quantity"
  | "last-line"
  | "sale-not-closed"
  | "sale-voided"
  | "account-changed"
  | "unknown-order"
  | "table-required"
  | "table-unavailable"
  | "invalid-table-count"
  | "missing-customer-data"
  | "sent-to-kitchen"
  | "nothing-new"
  | "unknown-comanda"
  | "comanda-finished"
  | "comanda-cancelled"
  | "comanda-not-cancelled"
  | "already-acknowledged"
  | "cancellation-changed"
  | "invalid-preparation-step"
  | "pending-balance"
  | "invalid-tip"
  | "invalid-price"
  | "unknown-product"
  | "invalid-name"
  | "unknown-category"
  | "invalid-sku"
  | "duplicate-sku"
  | "duplicate-product-name"
  | "invalid-category-name"
  | "duplicate-category"
  | "invalid-move"
  | "unknown-modifier-group"
  | "unknown-option"
  | "invalid-option-name"
  | "duplicate-option"
  | "invalid-option-price"
  | "group-needs-option"
  | "invalid-group-name"
  | "duplicate-group"
  | "invalid-group-limits"
  | "repeated-group"
  | "invalid-user-name"
  | "invalid-pin"
  | "duplicate-pin"
  | "duplicate-user"
  | "unknown-user"
  | "last-admin"
  | "admin-registered"
  | "unknown-review"
  | "already-reviewed";

export class CommandRejectedError extends Error {
  readonly reason: CommandRejection;
  readonly permission: Permission | undefined;
  readonly fields: readonly string[];

  constructor(
    reason: CommandRejection,
    permission?: Permission,
    fields: readonly string[] = [],
  ) {
    super(`Command rejected: ${reason}`);
    this.name = "CommandRejectedError";
    this.reason = reason;
    this.permission = permission;
    this.fields = fields;
  }
}

export function requireNotVoid(order: Order): void {
  if (order.status === "void") {
    throw new CommandRejectedError(
      order.saleVoid ? "sale-voided" : "order-cancelled",
    );
  }
}

export function requireOpen(order: Order): void {
  requireNotVoid(order);
  if (order.status !== "open") throw new CommandRejectedError("order-closed");
}

export type SaveOrderInput = {
  orderId: string;
  expectedVersion?: string | null;
  header: OrderHeader;
  lines: OrderLine[];
};

function modifierPairs(line: OrderLine): string {
  return JSON.stringify(
    [
      ...new Set(
        line.modifiers.map(({ groupId, optionId }) =>
          JSON.stringify([groupId, optionId]),
        ),
      ),
    ].sort(),
  );
}

export function saveOrder(
  state: PosState,
  meta: CommandMeta,
  input: SaveOrderInput,
): CommandBatch {
  if (!can(meta.actor.role, "capture-order")) {
    throw new CommandRejectedError("not-allowed", "capture-order");
  }
  if (input.lines.length === 0) {
    throw new CommandRejectedError("empty-order");
  }
  const existing = Object.hasOwn(state.orders, input.orderId)
    ? state.orders[input.orderId]
    : undefined;
  if (existing) requireOpen(existing);
  if (
    input.expectedVersion !== undefined &&
    (existing
      ? existing.version !== input.expectedVersion
      : input.expectedVersion !== null)
  ) {
    throw new CommandRejectedError("account-changed");
  }
  if (input.header.type === "mesa") {
    const table = input.header.table;
    if (table === null) throw new CommandRejectedError("table-required");
    if (
      (!Number.isSafeInteger(table) || table < 1 || table > state.tableCount) &&
      existing?.header.table !== table
    ) {
      throw new CommandRejectedError("table-unavailable");
    }
  }
  const missing = missingCustomerFields(input.header);
  if (missing.length > 0) {
    throw new CommandRejectedError("missing-customer-data", undefined, missing);
  }
  if (existing) {
    for (const [lineId, sent] of Object.entries(existing.sentQuantities)) {
      if (sent <= 0) continue;
      const before = existing.lines.find((line) => line.lineId === lineId);
      const after = input.lines.find((line) => line.lineId === lineId);
      if (
        !before ||
        !after ||
        after.quantity < sent ||
        after.note !== before.note ||
        modifierPairs(after) !== modifierPairs(before)
      ) {
        throw new CommandRejectedError("sent-to-kitchen");
      }
    }
  }
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "order-saved",
        orderId: input.orderId,
        baseCommandId: existing?.lastCommandId ?? null,
        folio: existing?.folio ?? nextFolio(state, meta.deviceId),
        header: trimCustomer(input.header),
        lines: structuredClone(input.lines),
      },
    ],
  };
}

export type AccountContent = Pick<Order, "header" | "lines">;

export function sameContent(
  left: AccountContent,
  right: AccountContent,
): boolean {
  const [one, other] = [left, right].map(({ header, lines }) =>
    canonicalJson([trimCustomer(header), lines]),
  );
  return one === other;
}

export function saveOrderChanges(
  state: PosState,
  meta: CommandMeta,
  input: SaveOrderInput,
): CommandBatch | null {
  const batch = saveOrder(state, meta, input);
  const existing = Object.hasOwn(state.orders, input.orderId)
    ? state.orders[input.orderId]
    : null;
  return existing && sameContent(existing, input) ? null : batch;
}
