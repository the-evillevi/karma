export type PaymentMethod = "cash" | "card" | "transfer";

export type PaymentInput = {
  method: PaymentMethod;
  receivedCents: number;
};

export type Settlement = {
  method: PaymentMethod;
  amountDueCents: number;
  receivedCents: number;
  changeCents: number;
  netCents: number;
  pendingCents: number;
  canConfirm: boolean;
};

export type PaymentRejection = "invalid-amount" | "only-cash-gives-change";

export class PaymentRejectedError extends Error {
  readonly reason: PaymentRejection;

  constructor(reason: PaymentRejection) {
    super(`Payment rejected: ${reason}`);
    this.name = "PaymentRejectedError";
    this.reason = reason;
  }
}

export function settle(
  amountDueCents: number,
  payment: PaymentInput,
): Settlement {
  const { method, receivedCents } = payment;
  if (
    !Number.isSafeInteger(amountDueCents) ||
    amountDueCents < 0 ||
    !Number.isSafeInteger(receivedCents)
  ) {
    throw new RangeError(
      "Payment amounts must be safe integer centavos with a non-negative amount due",
    );
  }
  if (receivedCents <= 0) {
    throw new PaymentRejectedError("invalid-amount");
  }
  if (method !== "cash" && receivedCents > amountDueCents) {
    throw new PaymentRejectedError("only-cash-gives-change");
  }

  const changeCents =
    method === "cash" && receivedCents > amountDueCents
      ? receivedCents - amountDueCents
      : 0;
  const netCents = receivedCents - changeCents;
  const pendingCents = amountDueCents - netCents;
  return {
    method,
    amountDueCents,
    receivedCents,
    changeCents,
    netCents,
    pendingCents,
    canConfirm: pendingCents === 0,
  };
}

const BILLS_CENTS = [5000, 10000, 20000, 50000];

export function quickCashCents(amountDueCents: number): number[] {
  const roundedUp = BILLS_CENTS.map(
    (bill) => Math.ceil(amountDueCents / bill) * bill,
  );
  return [...new Set([amountDueCents, ...roundedUp])].slice(0, 4);
}
