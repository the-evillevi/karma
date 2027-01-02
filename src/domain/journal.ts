import type { Role, User } from "./access.ts";
import type {
  Category,
  ModifierGroup,
  ModifierOption,
  Product,
} from "./catalog.ts";
import type {
  CategoryChanges,
  GroupOptionEdits,
  MenuState,
  OptionChanges,
  ProductChanges,
} from "./menu.ts";
import { withFolioUsed } from "./folios.ts";
import { operationToHold } from "./held-operations.ts";
import type { HeldOperation } from "./held-operations.ts";
import { emptyMenu } from "./menu.ts";
import { changeQuantity } from "./order.ts";
import type { OrderLine, OrderTotals } from "./order.ts";
import type { PaymentMethod, Settlement } from "./payment.ts";
import type { UserChanges } from "./users.ts";
import { withUser, withUserChanges } from "./users.ts";

export type Actor = { userId: string; name: string; role: Role };

export type CommandMeta = {
  commandId: string;
  at: string;
  actor: Actor;
  deviceId: string;
};

export type OrderType = "mostrador" | "mesa" | "recoger" | "entrega";

export type Customer = { name: string; phone: string; address: string };

export type OrderHeader = {
  type: OrderType;
  table: number | null;
  customer: Customer;
};

export type PreparationStatus =
  "queued" | "preparing" | "ready" | "served" | "cancelled";

export const PREPARATION_STEPS: readonly PreparationStatus[] = [
  "queued",
  "preparing",
  "ready",
  "served",
];

export type ComandaLine = {
  lineId: string;
  name: string;
  quantity: number;
  modifiers: string[];
  note: string;
};

export type PosEvent =
  | {
      type: "order-saved";
      orderId: string;
      baseCommandId?: string | null;
      folio: string;
      header: OrderHeader;
      lines: OrderLine[];
    }
  | {
      type: "comanda-sent";
      orderId: string;
      baseCommandId?: string | null;
      comandaId: string;
      lines: ComandaLine[];
    }
  | {
      type: "preparation-advanced";
      comandaId: string;
      status: PreparationStatus;
    }
  | {
      type: "sale-closed";
      orderId: string;
      baseCommandId?: string | null;
      table?: number | null;
      tipCents: number;
      settlement: Settlement;
      totals: OrderTotals;
    }
  | {
      type: "order-cancelled";
      orderId: string;
      baseCommandId?: string | null;
      reason: string;
      comandaIds: string[];
    }
  | {
      type: "line-cancelled";
      orderId: string;
      baseCommandId?: string | null;
      lineId: string;
      quantity: number;
      reason: string;
      comandas: { comandaId: string; quantity: number }[];
    }
  | {
      type: "cancellation-acknowledged";
      comandaId: string;
      cancellationId?: string | null;
    }
  | {
      type: "sale-voided";
      orderId: string;
      baseCommandId?: string | null;
      paymentId: string;
      amountCents: number;
      refundMethod: PaymentMethod;
      reason: string;
    }
  | { type: "operation-reviewed"; operationId: string; reason: string }
  | { type: "tables-configured"; count: number }
  | { type: "product-updated"; productId: string; changes: ProductChanges }
  | { type: "product-created"; product: Product }
  | { type: "category-created"; category: Category }
  | { type: "category-updated"; categoryId: string; changes: CategoryChanges }
  | { type: "categories-reordered"; categoryIds: string[] }
  | { type: "products-reordered"; categoryId: string; productIds: string[] }
  | {
      type: "modifier-option-updated";
      groupId: string;
      optionId: string;
      changes: OptionChanges;
    }
  | { type: "modifier-option-added"; groupId: string; option: ModifierOption }
  | { type: "modifier-group-created"; group: ModifierGroup }
  | { type: "product-groups-set"; productId: string; groupIds: string[] }
  | { type: "device-registered"; deviceId: string; letter: string }
  | { type: "user-created"; user: User }
  | { type: "user-updated"; userId: string; changes: UserChanges };

export type CommandBatch = CommandMeta & { events: PosEvent[] };

export type ClosedSale = {
  paymentId: string;
  closedAt: string;
  closedBy: Actor;
  tipCents: number;
  settlement: Settlement;
  totals: OrderTotals;
};

export type Cancellation = { at: string; by: Actor; reason: string };

export type CancelledLine = Cancellation & {
  line: OrderLine;
  header: OrderHeader;
};

export type SaleVoid = Cancellation & {
  paymentId: string;
  amountCents: number;
  refundMethod: PaymentMethod;
};

export type Order = {
  orderId: string;
  folio: string;
  header: OrderHeader;
  lines: OrderLine[];
  status: "open" | "paid" | "void";
  version: string;
  lastCommandId: string;
  openedAt: string;
  openedBy: Actor;
  updatedAt: string;
  updatedBy: Actor;
  sentQuantities: Record<string, number>;
  sale: ClosedSale | null;
  cancellation: Cancellation | null;
  cancelledLines: CancelledLine[];
  saleVoid: SaleVoid | null;
};

export type Comanda = {
  comandaId: string;
  orderId: string;
  folio: string;
  header: OrderHeader;
  lines: ComandaLine[];
  cancelledQuantities: Record<string, number>;
  cancellationId: string | null;
  acknowledged: { at: string; by: Actor } | null;
  status: PreparationStatus;
  statusHistory: StatusEntry[];
  sentAt: string;
  sentBy: Actor;
  updatedAt: string;
};

export type StatusEntry = {
  status: PreparationStatus;
  at: string;
  late?: true;
};

export type PosState = {
  orders: Record<string, Order>;
  comandas: Record<string, Comanda>;
  tableCount: number;
  lastFolioNumbers: Record<string, number>;
  folioLetters: Record<string, string>;
  menu: MenuState;
  users: User[];
  held: HeldOperation[];
  applied: Record<string, string>;
};

export const DEFAULT_TABLE_COUNT = 8;

export class JournalConflictError extends Error {
  readonly commandId: string;

  constructor(commandId: string) {
    super(`Command ${commandId} was already applied with different content`);
    this.name = "JournalConflictError";
    this.commandId = commandId;
  }
}

export function emptyState(): PosState {
  return {
    orders: {},
    comandas: {},
    tableCount: DEFAULT_TABLE_COUNT,
    lastFolioNumbers: {},
    folioLetters: {},
    menu: emptyMenu(),
    users: [],
    held: [],
    applied: {},
  };
}

export function canonicalJson(content: unknown): string {
  return JSON.stringify(content, (_key, value: unknown) => {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, record[key]]),
      );
    }
    return value;
  });
}

export function batchFingerprint(batch: CommandBatch): string {
  return canonicalJson(batch);
}

function groupOptionEdits(menu: MenuState, groupId: string): GroupOptionEdits {
  return Object.hasOwn(menu.modifierOptions, groupId)
    ? menu.modifierOptions[groupId]
    : { changes: {}, added: [] };
}

export function quantityOf(
  quantities: Record<string, number>,
  lineId: string,
): number {
  return Object.hasOwn(quantities, lineId) ? quantities[lineId] : 0;
}

function addQuantity(
  quantities: Record<string, number>,
  lineId: string,
  delta: number,
): Record<string, number> {
  const changed = {
    ...quantities,
    [lineId]: quantityOf(quantities, lineId) + delta,
  };
  return Object.fromEntries(
    Object.entries(changed).filter(([, quantity]) => quantity !== 0),
  );
}

export function remainingQuantity(comanda: Comanda, lineId: string): number {
  const captured =
    comanda.lines.find((line) => line.lineId === lineId)?.quantity ?? 0;
  return captured - quantityOf(comanda.cancelledQuantities, lineId);
}

function comandaIn(state: PosState, comandaId: string): Comanda {
  if (!Object.hasOwn(state.comandas, comandaId)) {
    throw new Error(`Unknown comanda ${comandaId}`);
  }
  return state.comandas[comandaId];
}

function withStatus(
  comanda: Comanda,
  status: PreparationStatus,
  at: string,
): Comanda {
  return {
    ...comanda,
    status,
    updatedAt: at,
    statusHistory: [...comanda.statusHistory, { status, at }],
  };
}

function withCancellation(
  comanda: Comanda,
  { commandId, at }: CommandMeta,
): Comanda {
  return {
    ...withStatus(comanda, "cancelled", at),
    cancellationId: commandId,
  };
}

function comesAfter(
  status: PreparationStatus,
  current: PreparationStatus,
): boolean {
  return (
    current !== "cancelled" &&
    PREPARATION_STEPS.indexOf(status) > PREPARATION_STEPS.indexOf(current)
  );
}

function acknowledges(
  { cancellationId }: { cancellationId?: string | null },
  comanda: Comanda,
): boolean {
  return (
    comanda.status === "cancelled" &&
    (!cancellationId || cancellationId === comanda.cancellationId)
  );
}

function withLateStep(
  comanda: Comanda,
  status: PreparationStatus,
  at: string,
): Comanda {
  return {
    ...comanda,
    statusHistory: [...comanda.statusHistory, { status, at, late: true }],
  };
}

function isApplied(
  state: PosState,
  batch: CommandBatch,
  identity: string,
): boolean {
  if (!Object.hasOwn(state.applied, batch.commandId)) return false;
  if (state.applied[batch.commandId] !== identity) {
    throw new JournalConflictError(batch.commandId);
  }
  return true;
}

export function applyBatch(state: PosState, batch: CommandBatch): PosState {
  const identity = batchFingerprint(batch);
  if (isApplied(state, batch, identity)) return state;
  const next = extensibleCopy(state);
  applyEvents(next, batch, identity);
  return next;
}

function extensibleCopy(state: PosState): PosState {
  return {
    ...state,
    orders: { ...state.orders },
    comandas: { ...state.comandas },
    applied: { ...state.applied },
  };
}

export function replay(
  batches: readonly CommandBatch[],
  from: PosState = emptyState(),
): PosState {
  const state = extensibleCopy(from);
  for (const batch of batches) {
    const identity = batchFingerprint(batch);
    if (!isApplied(state, batch, identity)) applyEvents(state, batch, identity);
  }
  return state;
}

function applyEvents(
  next: PosState,
  batch: CommandBatch,
  identity: string,
): void {
  const snapshot = structuredClone(batch);
  next.applied[snapshot.commandId] = identity;
  const held = operationToHold(next, snapshot);
  if (held) {
    next.held = [...next.held, held];
    return;
  }
  for (const event of snapshot.events) {
    switch (event.type) {
      case "order-saved": {
        const existing = Object.hasOwn(next.orders, event.orderId)
          ? next.orders[event.orderId]
          : undefined;
        const order: Order = existing
          ? {
              ...existing,
              header: event.header,
              lines: event.lines,
              version: snapshot.commandId,
              lastCommandId: snapshot.commandId,
              updatedAt: snapshot.at,
              updatedBy: snapshot.actor,
            }
          : {
              orderId: event.orderId,
              folio: event.folio,
              header: event.header,
              lines: event.lines,
              status: "open",
              version: snapshot.commandId,
              lastCommandId: snapshot.commandId,
              openedAt: snapshot.at,
              updatedAt: snapshot.at,
              openedBy: snapshot.actor,
              updatedBy: snapshot.actor,
              sentQuantities: {},
              sale: null,
              cancellation: null,
              cancelledLines: [],
              saleVoid: null,
            };
        next.orders[event.orderId] = order;
        if (!existing) {
          next.lastFolioNumbers = withFolioUsed(next, event.folio);
        }
        break;
      }
      case "operation-reviewed":
        next.held = next.held.map((operation) =>
          operation.batch.commandId === event.operationId
            ? {
                ...operation,
                review: operation.review ?? {
                  at: snapshot.at,
                  by: snapshot.actor,
                  reason: event.reason,
                },
              }
            : operation,
        );
        break;
      case "device-registered":
        next.folioLetters = {
          ...next.folioLetters,
          [event.deviceId]: event.letter,
        };
        break;
      case "tables-configured":
        next.tableCount = event.count;
        break;
      case "comanda-sent": {
        const order = next.orders[event.orderId];
        next.comandas[event.comandaId] = {
          comandaId: event.comandaId,
          orderId: event.orderId,
          folio: order.folio,
          header: structuredClone(order.header),
          lines: event.lines,
          cancelledQuantities: {},
          cancellationId: null,
          acknowledged: null,
          status: "queued",
          statusHistory: [{ status: "queued", at: snapshot.at }],
          sentAt: snapshot.at,
          sentBy: snapshot.actor,
          updatedAt: snapshot.at,
        };
        next.orders[event.orderId] = {
          ...order,
          lastCommandId: snapshot.commandId,
          sentQuantities: event.lines.reduce(
            (sent, line) => addQuantity(sent, line.lineId, line.quantity),
            order.sentQuantities,
          ),
        };
        break;
      }
      case "preparation-advanced": {
        const comanda = comandaIn(next, event.comandaId);
        next.comandas[event.comandaId] = comesAfter(
          event.status,
          comanda.status,
        )
          ? withStatus(comanda, event.status, snapshot.at)
          : withLateStep(comanda, event.status, snapshot.at);
        break;
      }
      case "sale-closed":
        next.orders[event.orderId] = {
          ...next.orders[event.orderId],
          status: "paid",
          lastCommandId: snapshot.commandId,
          sale: {
            paymentId: snapshot.commandId,
            closedAt: snapshot.at,
            closedBy: snapshot.actor,
            tipCents: event.tipCents,
            settlement: event.settlement,
            totals: event.totals,
          },
        };
        break;
      case "order-cancelled": {
        const order = next.orders[event.orderId];
        next.orders[event.orderId] = {
          ...order,
          status: "void",
          version: snapshot.commandId,
          lastCommandId: snapshot.commandId,
          cancellation: {
            at: snapshot.at,
            by: snapshot.actor,
            reason: event.reason,
          },
        };
        for (const comandaId of event.comandaIds) {
          const comanda = comandaIn(next, comandaId);
          if (comanda.status === "served") continue;
          next.comandas[comandaId] = withCancellation(comanda, snapshot);
        }
        break;
      }
      case "line-cancelled": {
        const order = next.orders[event.orderId];
        const { lineId, quantity } = event;
        const line = order.lines.find((item) => item.lineId === lineId);
        if (!line) throw new Error(`Unknown line ${lineId}`);
        next.orders[event.orderId] = {
          ...order,
          lines: changeQuantity(order.lines, lineId, -quantity),
          version: snapshot.commandId,
          lastCommandId: snapshot.commandId,
          updatedAt: snapshot.at,
          updatedBy: snapshot.actor,
          sentQuantities: addQuantity(order.sentQuantities, lineId, -quantity),
          cancelledLines: [
            ...order.cancelledLines,
            {
              line: { ...line, quantity },
              header: order.header,
              at: snapshot.at,
              by: snapshot.actor,
              reason: event.reason,
            },
          ],
        };
        for (const part of event.comandas) {
          const previous = comandaIn(next, part.comandaId);
          if (previous.status === "served") continue;
          const comanda: Comanda = {
            ...previous,
            updatedAt: snapshot.at,
            cancelledQuantities: addQuantity(
              previous.cancelledQuantities,
              lineId,
              part.quantity,
            ),
          };
          const nothingLeft = comanda.lines.every(
            (item) => remainingQuantity(comanda, item.lineId) === 0,
          );
          next.comandas[part.comandaId] = nothingLeft
            ? withCancellation(comanda, snapshot)
            : comanda;
        }
        break;
      }
      case "cancellation-acknowledged": {
        const comanda = comandaIn(next, event.comandaId);
        if (!acknowledges(event, comanda)) break;
        next.comandas[event.comandaId] = {
          ...comanda,
          acknowledged: comanda.acknowledged ?? {
            at: snapshot.at,
            by: snapshot.actor,
          },
        };
        break;
      }
      case "sale-voided":
        next.orders[event.orderId] = {
          ...next.orders[event.orderId],
          status: "void",
          lastCommandId: snapshot.commandId,
          saleVoid: {
            at: snapshot.at,
            by: snapshot.actor,
            reason: event.reason,
            paymentId: event.paymentId,
            amountCents: event.amountCents,
            refundMethod: event.refundMethod,
          },
        };
        break;
      case "product-updated": {
        const existing = Object.hasOwn(next.menu.products, event.productId)
          ? next.menu.products[event.productId]
          : undefined;
        next.menu = {
          ...next.menu,
          products: {
            ...next.menu.products,
            [event.productId]: {
              changes: { ...existing?.changes, ...event.changes },
              lastEdit: { at: snapshot.at, by: snapshot.actor },
            },
          },
        };
        break;
      }
      case "product-created": {
        const { product } = event;
        const existing = Object.hasOwn(next.menu.products, product.id)
          ? next.menu.products[product.id]
          : undefined;
        next.menu = {
          ...next.menu,
          created: [...next.menu.created, product],
          products: {
            ...next.menu.products,
            [product.id]: {
              changes: existing?.changes ?? {},
              lastEdit: { at: snapshot.at, by: snapshot.actor },
            },
          },
        };
        break;
      }
      case "category-created":
        next.menu = {
          ...next.menu,
          createdCategories: [...next.menu.createdCategories, event.category],
        };
        break;
      case "category-updated": {
        const existing = Object.hasOwn(next.menu.categories, event.categoryId)
          ? next.menu.categories[event.categoryId]
          : undefined;
        next.menu = {
          ...next.menu,
          categories: {
            ...next.menu.categories,
            [event.categoryId]: { ...existing, ...event.changes },
          },
        };
        break;
      }
      case "categories-reordered":
        next.menu = { ...next.menu, categoryOrder: event.categoryIds };
        break;
      case "products-reordered": {
        next.menu = {
          ...next.menu,
          productOrder: {
            ...next.menu.productOrder,
            [event.categoryId]: event.productIds,
          },
        };
        break;
      }
      case "modifier-option-updated": {
        const edits = groupOptionEdits(next.menu, event.groupId);
        const previous = Object.hasOwn(edits.changes, event.optionId)
          ? edits.changes[event.optionId]
          : undefined;
        next.menu = {
          ...next.menu,
          modifierOptions: {
            ...next.menu.modifierOptions,
            [event.groupId]: {
              ...edits,
              changes: {
                ...edits.changes,
                [event.optionId]: { ...previous, ...event.changes },
              },
            },
          },
        };
        break;
      }
      case "modifier-option-added": {
        const edits = groupOptionEdits(next.menu, event.groupId);
        next.menu = {
          ...next.menu,
          modifierOptions: {
            ...next.menu.modifierOptions,
            [event.groupId]: {
              ...edits,
              added: [...edits.added, event.option],
            },
          },
        };
        break;
      }
      case "modifier-group-created":
        next.menu = {
          ...next.menu,
          createdGroups: [...next.menu.createdGroups, event.group],
        };
        break;
      case "product-groups-set":
        next.menu = {
          ...next.menu,
          productGroups: {
            ...next.menu.productGroups,
            [event.productId]: event.groupIds,
          },
        };
        break;
      case "user-created":
        next.users = withUser(next.users, event.user);
        break;
      case "user-updated":
        next.users = withUserChanges(next.users, event.userId, event.changes);
        break;
      default: {
        const unhandled: never = event;
        throw new Error(`Unknown event: ${JSON.stringify(unhandled)}`);
      }
    }
  }
}
