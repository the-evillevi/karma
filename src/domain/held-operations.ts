import type { Actor, CommandBatch, Order, PosState } from "./journal.ts";

export type HeldOperation = {
  batch: CommandBatch;
  orderId: string | null;
  account: Order | null;
  review: { at: string; by: Actor; reason: string } | null;
};

export function pendingReviews(_state: PosState): HeldOperation[] {
  throw new Error("not implemented");
}
