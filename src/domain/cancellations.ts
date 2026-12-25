import type {
  Comanda,
  CommandBatch,
  CommandMeta,
  PosState,
} from "./journal.ts";

export type CancelOrderInput = {
  orderId: string;
  expectedVersion?: number;
  reason: string;
};

export function cancelOrder(
  _state: PosState,
  _meta: CommandMeta,
  _input: CancelOrderInput,
): CommandBatch {
  throw new Error("not implemented");
}

export function kitchenComandas(_state: PosState): Comanda[] {
  throw new Error("not implemented");
}
