import { can } from "./access.ts";
import { requireReason } from "./cancellations.ts";
import { PAYMENT_METHOD_LABELS } from "./checkout.ts";
import { PREPARATION_LABELS } from "./comanda.ts";
import { CommandRejectedError } from "./commands.ts";
import { pendingReviews } from "./held-operations.ts";
import type { HeldOperation } from "./held-operations.ts";
import { quantityOf } from "./journal.ts";
import type {
  CommandBatch,
  CommandMeta,
  Order,
  OrderHeader,
  PosEvent,
  PosState,
} from "./journal.ts";
import { formatMXN } from "./money.ts";
import {
  headerLabel,
  requiredCustomerFields,
  tableOf,
  trimCustomer,
} from "./order-header.ts";
import { lineDetail, lineTotalCents } from "./order.ts";
import type { OrderLine } from "./order.ts";
import type { PaymentMethod } from "./payment.ts";
import { tableLabel } from "./tables.ts";

export type VersionLine = {
  key: string;
  text: string;
  detail: string;
  amountCents: number | null;
};

export type Version = {
  notes: string[];
  lines: VersionLine[];
  totalCents: number | null;
};

export type PaymentSituation =
  "already-paid" | "paid-later" | "open" | "closed";

export type HeldPayment = {
  amountCents: number;
  method: PaymentMethod;
  situation: PaymentSituation;
  returned: {
    amountCents: number;
    method: PaymentMethod;
    missingCents: number;
    by: string;
  } | null;
};

export type HeldRefund = {
  amountCents: number;
  method: PaymentMethod;
  saleStillPaid: boolean;
};

export type Review = {
  operationId: string;
  account: string;
  what: string;
  at: string;
  by: string;
  applied: Version | null;
  held: Version;
  payment: HeldPayment | null;
  refund: HeldRefund | null;
};

export type ChargeUnderReview = {
  operationId: string;
  amountCents: number;
  account: string;
};

type HeldCharge = Extract<PosEvent, { type: "sale-closed" }>;

function chargeOf({ batch }: HeldOperation): HeldCharge | undefined {
  return batch.events.find((event) => event.type === "sale-closed");
}

function capturedLine(line: OrderLine): VersionLine {
  return {
    key: line.lineId,
    text: `${line.quantity} × ${line.name}`,
    detail: lineDetail(line),
    amountCents: lineTotalCents(line),
  };
}

function totalOf(lines: readonly OrderLine[]): number {
  return lines.reduce((total, line) => total + lineTotalCents(line), 0);
}

function situationOf({ sale, saleVoid, cancellation }: Order): string {
  if (saleVoid) return `Venta anulada: ${saleVoid.reason}`;
  if (cancellation) return `Cuenta cancelada: ${cancellation.reason}`;
  if (!sale) return "Cuenta abierta";
  const method = PAYMENT_METHOD_LABELS[sale.settlement.method];
  return `Cobrada con ${method} por ${sale.closedBy.name}`;
}

function tipNote(tipCents: number): string[] {
  return tipCents > 0 ? [`Incluye propina de ${formatMXN(tipCents)}`] : [];
}

function headerNotes(header: OrderHeader): string[] {
  const { phone, address } = trimCustomer(header).customer;
  const asked = requiredCustomerFields(header.type);
  return [
    headerLabel(header),
    ...(asked.includes("phone") ? [`Teléfono: ${phone}`] : []),
    ...(asked.includes("address") ? [`Dirección: ${address}`] : []),
  ];
}

function currentAccount(state: PosState, account: Order): Order {
  return state.orders[account.orderId];
}

function accountCents({ sale, lines }: Order): number {
  return sale?.settlement.netCents ?? totalOf(lines);
}

function changesSince(then: Order, now: Order): string[] {
  const describe = (account: Order) => [
    headerLabel(account.header),
    formatMXN(accountCents(account)),
    situationOf(account),
  ];
  const before = describe(then);
  const changes = describe(now).filter((fact, index) => fact !== before[index]);
  return changes.length > 0 ? [`Ahora: ${changes.join(" · ")}`] : [];
}

function appliedVersion(
  state: PosState,
  account: Order,
  { events }: CommandBatch,
): Version {
  const showsKitchen = events.some(({ type }) => type === "comanda-sent");
  const showsHeader = events.some(({ type }) => type === "order-saved");
  return {
    notes: [
      situationOf(account),
      ...tipNote(account.sale?.tipCents ?? 0),
      ...(showsHeader ? headerNotes(account.header) : []),
      ...changesSince(account, currentAccount(state, account)),
    ],
    lines: account.lines.map((line) => {
      const captured = capturedLine(line);
      const sent = quantityOf(account.sentQuantities, line.lineId);
      if (!showsKitchen || sent === 0) return captured;
      const inKitchen = `${sent} en cocina`;
      return {
        ...captured,
        detail: [captured.detail, inKitchen].filter(Boolean).join(" · "),
      };
    }),
    totalCents: accountCents(account),
  };
}

function lineNameOnAnyDevice(
  state: PosState,
  { account, orderId }: HeldOperation,
  lineId: string,
): string {
  const heldLines = state.held.flatMap(({ batch }) =>
    batch.events.flatMap((event) =>
      (event.type === "order-saved" || event.type === "comanda-sent") &&
      event.orderId === orderId
        ? event.lines.map(({ lineId, name }) => ({ lineId, name }))
        : [],
    ),
  );
  const cancelled = account?.cancelledLines.map(({ line }) => line) ?? [];
  const line = [...heldLines, ...(account?.lines ?? []), ...cancelled].find(
    (candidate) => candidate.lineId === lineId,
  );
  return line?.name ?? "producto";
}

function heldChargeNote(state: PosState, paymentId: string): string[] {
  const operation = state.held.find(
    ({ batch }) => batch.commandId === paymentId,
  );
  const charge = operation && chargeOf(operation);
  if (!charge) return [];
  const { method, netCents } = charge.settlement;
  return [
    `Del cobro de ${formatMXN(netCents)} con ${PAYMENT_METHOD_LABELS[method]}`,
  ];
}

function movedFrom(
  { account }: HeldOperation,
  table: number | null | undefined,
): string[] {
  if (table === undefined || !account) return [];
  if (table === tableOf(account.header)) return [];
  return [table === null ? "Sin mesa" : tableLabel(table)];
}

function described(
  what: string,
  held: Partial<Version> = {},
): { what: string; held: Version } {
  return { what, held: { notes: [], lines: [], totalCents: null, ...held } };
}

function describeEvent(
  state: PosState,
  operation: HeldOperation,
  event: PosEvent,
): { what: string; held: Version } | null {
  switch (event.type) {
    case "order-saved":
      return described("Edición de la cuenta", {
        notes: headerNotes(event.header),
        lines: event.lines.map(capturedLine),
        totalCents: totalOf(event.lines),
      });
    case "comanda-sent":
      return described("Envío a cocina", {
        lines: event.lines.map((line) => ({
          key: line.lineId,
          text: `${line.quantity} × ${line.name}`,
          detail: [
            ...line.modifiers,
            ...(line.note ? [`Nota: ${line.note}`] : []),
          ].join(" · "),
          amountCents: null,
        })),
      });
    case "sale-closed": {
      const { method, netCents } = event.settlement;
      return described(`Cobro de ${formatMXN(netCents)}`, {
        notes: [
          ...movedFrom(operation, event.table),
          PAYMENT_METHOD_LABELS[method],
          ...tipNote(event.tipCents),
        ],
        totalCents: netCents,
      });
    }
    case "order-cancelled":
      return described("Cancelación de la cuenta", {
        notes: [`Motivo: ${event.reason}`],
      });
    case "line-cancelled":
      return described("Cancelación de una partida", {
        notes: [`Motivo: ${event.reason}`],
        lines: [
          {
            key: event.lineId,
            text: `${event.quantity} × ${lineNameOnAnyDevice(state, operation, event.lineId)}`,
            detail: "",
            amountCents: null,
          },
        ],
      });
    case "sale-voided":
      return described("Anulación de la venta", {
        notes: [
          ...heldChargeNote(state, event.paymentId),
          `Reembolso: ${PAYMENT_METHOD_LABELS[event.refundMethod]}`,
          `Motivo: ${event.reason}`,
        ],
        totalCents: event.amountCents,
      });
    case "preparation-advanced":
      return described(`Comanda: ${PREPARATION_LABELS[event.status]}`);
    case "cancellation-acknowledged":
      return described("Comanda: cancelación confirmada");
    default:
      return null;
  }
}

type HeldVoid = Extract<PosEvent, { type: "sale-voided" }> & { by: string };

function voidOnItsDevice(
  state: PosState,
  paymentId: string,
): HeldVoid | undefined {
  return state.held
    .flatMap(({ batch }) =>
      batch.events.flatMap((event) =>
        event.type === "sale-voided"
          ? [{ ...event, by: batch.actor.name }]
          : [],
      ),
    )
    .find((voided) => voided.paymentId === paymentId);
}

function situationWith(state: PosState, account: Order): PaymentSituation {
  switch (currentAccount(state, account).status) {
    case "open":
      return "open";
    case "void":
      return "closed";
    case "paid":
      return account.sale ? "already-paid" : "paid-later";
  }
}

function heldPayment(
  state: PosState,
  operation: HeldOperation,
): HeldPayment | null {
  const { account, batch } = operation;
  const charge = chargeOf(operation);
  if (!charge || !account) return null;
  const { netCents, method } = charge.settlement;
  const voided = voidOnItsDevice(state, batch.commandId);
  return {
    amountCents: netCents,
    method,
    situation: situationWith(state, account),
    returned: voided
      ? {
          amountCents: voided.amountCents,
          method: voided.refundMethod,
          missingCents: netCents - voided.amountCents,
          by: voided.by,
        }
      : null,
  };
}

function heldRefund(
  state: PosState,
  { account, batch }: HeldOperation,
): HeldRefund | null {
  const voided = batch.events.find((event) => event.type === "sale-voided");
  if (!voided || account?.sale?.paymentId !== voided.paymentId) return null;
  return {
    amountCents: voided.amountCents,
    method: voided.refundMethod,
    saleStillPaid: currentAccount(state, account).status === "paid",
  };
}

export function describeReview(
  state: PosState,
  operation: HeldOperation,
): Review {
  const { batch, account } = operation;
  const parts = batch.events.flatMap(
    (event) => describeEvent(state, operation, event) ?? [],
  );
  return {
    operationId: batch.commandId,
    account: account
      ? `${account.folio} · ${headerLabel(account.header)}`
      : "Cuenta no encontrada",
    what: parts.map(({ what }) => what).join(" y "),
    at: batch.at,
    by: batch.actor.name,
    applied: account && appliedVersion(state, account, batch),
    held: {
      notes: parts.flatMap(({ held }) => held.notes),
      lines: parts.flatMap(({ held }) => held.lines),
      totalCents:
        parts.flatMap(({ held }) => held.totalCents ?? []).at(-1) ?? null,
    },
    payment: heldPayment(state, operation),
    refund: heldRefund(state, operation),
  };
}

function accountInSentence(
  account: Order | null,
  { table = account && tableOf(account.header) }: HeldCharge,
): string {
  if (table) return `de la mesa ${table}`;
  return account ? `de la cuenta ${account.folio}` : "";
}

export function chargesUnderReview(
  state: PosState,
  userId: string,
): ChargeUnderReview[] {
  return pendingReviews(state).flatMap((operation) => {
    const charge = chargeOf(operation);
    if (!charge || operation.batch.actor.userId !== userId) return [];
    return [
      {
        operationId: operation.batch.commandId,
        amountCents: charge.settlement.netCents,
        account: accountInSentence(operation.account, charge),
      },
    ];
  });
}

export function markReviewed(
  state: PosState,
  meta: CommandMeta,
  input: { operationId: string; reason: string },
): CommandBatch {
  if (!can(meta.actor.role, "review-conflicts")) {
    throw new CommandRejectedError("not-allowed", "review-conflicts");
  }
  const operation = state.held.find(
    ({ batch }) => batch.commandId === input.operationId,
  );
  if (!operation) throw new CommandRejectedError("unknown-review");
  if (operation.review) throw new CommandRejectedError("already-reviewed");
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [
      {
        type: "operation-reviewed",
        operationId: input.operationId,
        reason: requireReason(input.reason),
      },
    ],
  };
}
