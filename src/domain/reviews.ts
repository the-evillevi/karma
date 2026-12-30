import type { HeldOperation } from "./held-operations.ts";
import type { CommandBatch, CommandMeta, PosState } from "./journal.ts";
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

export function describeReview(
  _state: PosState,
  _operation: HeldOperation,
): Review {
  throw new Error("not implemented");
}

export function chargesUnderReview(
  _state: PosState,
  _userId: string,
): ChargeUnderReview[] {
  throw new Error("not implemented");
}

export function markReviewed(
  _state: PosState,
  _meta: CommandMeta,
  _input: { operationId: string; reason: string },
): CommandBatch {
  throw new Error("not implemented");
}
