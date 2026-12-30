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
  PosEvent,
  PosState,
} from "./journal.ts";
import { formatMXN } from "./money.ts";
import { headerLabel } from "./order-header.ts";
import { lineDetail, lineTotalCents } from "./order.ts";
import type { OrderLine } from "./order.ts";
import type { PaymentMethod } from "./payment.ts";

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

export type Review = {
  operationId: string;
  account: string;
  what: string;
  at: string;
  by: string;
  applied: Version | null;
  held: Version;
  refund: { amountCents: number; method: PaymentMethod } | null;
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

function appliedVersion(account: Order, showsKitchen: boolean): Version {
  return {
    notes: [situationOf(account)],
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
    totalCents: totalOf(account.lines),
  };
}

function lineNameOnAnyDevice(
  state: PosState,
  { account, orderId }: HeldOperation,
  lineId: string,
): string {
  const heldEdits = state.held.flatMap(({ batch }) =>
    batch.events.flatMap((event) =>
      event.type === "order-saved" && event.orderId === orderId
        ? event.lines
        : [],
    ),
  );
  const line = [...heldEdits, ...(account?.lines ?? [])].find(
    (candidate) => candidate.lineId === lineId,
  );
  return line?.name ?? "producto";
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
        notes: [headerLabel(event.header)],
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
          PAYMENT_METHOD_LABELS[method],
          ...(event.tipCents > 0
            ? [`Incluye propina de ${formatMXN(event.tipCents)}`]
            : []),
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

function refundFor(
  state: PosState,
  operation: HeldOperation,
): Review["refund"] {
  const charge = chargeOf(operation);
  const { account } = operation;
  if (!charge || account?.status !== "paid") return null;
  if (state.orders[account.orderId].status !== "paid") return null;
  const { method, netCents } = charge.settlement;
  return { amountCents: netCents, method };
}

export function describeReview(
  state: PosState,
  operation: HeldOperation,
): Review {
  const { batch, account } = operation;
  const parts = batch.events.flatMap(
    (event) => describeEvent(state, operation, event) ?? [],
  );
  const showsKitchen = batch.events.some(
    (event) => event.type === "comanda-sent",
  );
  return {
    operationId: batch.commandId,
    account: account
      ? `${account.folio} · ${headerLabel(account.header)}`
      : "Cuenta no encontrada",
    what: parts.map(({ what }) => what).join(" y "),
    at: batch.at,
    by: batch.actor.name,
    applied: account && appliedVersion(account, showsKitchen),
    held: {
      notes: parts.flatMap(({ held }) => held.notes),
      lines: parts.flatMap(({ held }) => held.lines),
      totalCents:
        parts.flatMap(({ held }) => held.totalCents ?? []).at(-1) ?? null,
    },
    refund: refundFor(state, operation),
  };
}

function accountInSentence(account: Order | null): string {
  if (account === null) return "";
  const { type, table } = account.header;
  return type === "mesa" && table !== null
    ? `de la mesa ${table}`
    : `de la cuenta ${account.folio}`;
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
        account: accountInSentence(operation.account),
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
