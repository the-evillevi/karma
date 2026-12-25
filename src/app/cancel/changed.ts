import type { Order } from "../../domain/journal.ts";

export function changedInAnotherTab(
  opened: Order,
  current: Order,
): string | undefined {
  if (current.status === "paid" || current.sale) {
    return "Esta cuenta ya se cobró en otra pantalla.";
  }
  if (current.status === "void") {
    return "Esta cuenta ya se canceló en otra pantalla.";
  }
  if (current.version !== opened.version) {
    return "Esta cuenta cambió en otra pantalla. Vuelve y revísala antes de cancelar.";
  }
  return undefined;
}
