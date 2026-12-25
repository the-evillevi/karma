import { useCallback, useSyncExternalStore } from "react";
import type { Order, OrderHeader } from "../domain/journal.ts";
import { trimCustomer } from "../domain/order-header.ts";
import { changeQuantity, isEmptyWithout } from "../domain/order.ts";
import type { OrderLine } from "../domain/order.ts";

export type Draft = {
  orderId: string | null;
  baseVersion: number | null;
  header: OrderHeader;
  lines: OrderLine[];
};

const STORAGE_KEY = "karma.draft.v3";

export const EMPTY_HEADER: OrderHeader = {
  type: "mostrador",
  table: null,
  customer: { name: "", phone: "", address: "" },
};

export const EMPTY_DRAFT: Draft = {
  orderId: null,
  baseVersion: null,
  header: EMPTY_HEADER,
  lines: [],
};

function isDraft(value: unknown): value is Draft {
  return (
    typeof value === "object" &&
    value !== null &&
    "lines" in value &&
    Array.isArray(value.lines) &&
    "header" in value &&
    typeof value.header === "object" &&
    value.header !== null &&
    "orderId" in value &&
    "baseVersion" in value &&
    (value.baseVersion === null || typeof value.baseVersion === "number")
  );
}

let cached: Draft | null = null;
let lastStoredText: string | null = null;
const listeners = new Set<() => void>();

function readStoredText(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function parseDraft(text: string | null): Draft {
  try {
    const parsed: unknown = text ? JSON.parse(text) : null;
    return isDraft(parsed) ? parsed : EMPTY_DRAFT;
  } catch {
    return EMPTY_DRAFT;
  }
}

export function loadDraft(): Draft {
  if (cached) return cached;
  lastStoredText = readStoredText();
  cached = parseDraft(lastStoredText);
  return cached;
}

export function loadLatestDraft(): Draft {
  if (readStoredText() !== lastStoredText) forgetCachedDraft();
  return loadDraft();
}

function forgetCachedDraft(): void {
  cached = null;
  for (const listener of listeners) listener();
}

export function storeDraft(draft: Draft): void {
  cached = draft;
  keepAcrossReloadsIfStorageAllows(draft);
  for (const listener of listeners) listener();
}

function keepAcrossReloadsIfStorageAllows(draft: Draft): void {
  try {
    const text = JSON.stringify(draft);
    window.localStorage.setItem(STORAGE_KEY, text);
    lastStoredText = text;
  } catch {
    return;
  }
}

export function hasUnsavedChanges(draft: Draft, order: Order): boolean {
  if (draft.orderId !== order.orderId) return false;
  const content = ({ header, lines }: Draft | Order) =>
    JSON.stringify([trimCustomer(header), lines]);
  return content(draft) !== content(order);
}

export type DraftConflict =
  "unsaved-changes" | "unsaved-removals" | "unsaved-additions";

export class DraftConflictError extends Error {
  readonly conflict: DraftConflict;

  constructor(conflict: DraftConflict) {
    super(`The draft is not saved: ${conflict}`);
    this.name = "DraftConflictError";
    this.conflict = conflict;
  }
}

function followsNewerVersion(draft: Draft, order: Order): boolean {
  return draft.baseVersion !== null && draft.baseVersion > order.version;
}

export function accountConflict(
  draft: Draft,
  order: Order,
): DraftConflict | null {
  if (followsNewerVersion(draft, order)) return null;
  return hasUnsavedChanges(draft, order) ? "unsaved-changes" : null;
}

export function lineConflict(
  draft: Draft,
  order: Order,
  lineId: string,
  quantity: number,
): DraftConflict | null {
  if (followsNewerVersion(draft, order)) return null;
  if (!hasUnsavedChanges(draft, order)) return null;
  const emptiesDraft = isEmptyWithout(draft.lines, lineId, quantity);
  const emptiesOrder = isEmptyWithout(order.lines, lineId, quantity);
  if (emptiesDraft === emptiesOrder) return null;
  return emptiesDraft ? "unsaved-removals" : "unsaved-additions";
}

export function requireNoConflict(conflict: DraftConflict | null): void {
  if (conflict) throw new DraftConflictError(conflict);
}

function alreadyIncludes(draft: Draft, order: Order): boolean {
  return draft.baseVersion !== null && draft.baseVersion >= order.version;
}

export function removeCancelledLine(
  order: Order,
  lineId: string,
  quantity: number,
): void {
  const draft = loadLatestDraft();
  if (draft.orderId !== order.orderId) return;
  if (alreadyIncludes(draft, order)) return;
  const captured = draft.lines.some((line) => line.lineId === lineId);
  storeDraft({
    ...draft,
    baseVersion: order.version,
    lines: captured
      ? changeQuantity(draft.lines, lineId, -quantity)
      : draft.lines,
  });
}

export function resetDraftCache(): void {
  cached = null;
}

function followDraftWrittenByAnotherTab(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  forgetCachedDraft();
}

window.addEventListener("storage", followDraftWrittenByAnotherTab);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDraft(): [Draft, (next: Draft) => void] {
  const draft = useSyncExternalStore(subscribe, loadDraft);
  const update = useCallback((next: Draft) => storeDraft(next), []);
  return [draft, update];
}
