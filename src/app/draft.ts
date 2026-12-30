import { useCallback, useSyncExternalStore } from "react";
import { sameContent } from "../domain/commands.ts";
import type { Order, OrderHeader } from "../domain/journal.ts";
import { changeQuantity, isEmptyWithout } from "../domain/order.ts";
import type { OrderLine } from "../domain/order.ts";

export type Draft = {
  orderId: string | null;
  baseVersion: string | null;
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
    (value.baseVersion === null || typeof value.baseVersion === "string")
  );
}

function withBaseOfPreviousVersion(value: unknown): unknown {
  return typeof value === "object" &&
    value !== null &&
    "baseVersion" in value &&
    typeof value.baseVersion === "number"
    ? { ...value, baseVersion: String(value.baseVersion) }
    : value;
}

let cached: Draft | null = null;
let locked = false;
const listeners = new Set<() => void>();

function readStoredText(): string | null {
  try {
    return (
      window.sessionStorage.getItem(STORAGE_KEY) ??
      takeOverOrderOfPreviousVersion()
    );
  } catch {
    return null;
  }
}

function takeOverOrderOfPreviousVersion(): string | null {
  const text = window.localStorage.getItem(STORAGE_KEY);
  if (text === null) return null;
  keepAcrossReloadsIfStorageAllows(text);
  window.localStorage.removeItem(STORAGE_KEY);
  return text;
}

function parseDraft(text: string | null): Draft {
  try {
    const parsed: unknown = text ? JSON.parse(text) : null;
    const current = withBaseOfPreviousVersion(parsed);
    return isDraft(current) ? current : EMPTY_DRAFT;
  } catch {
    return EMPTY_DRAFT;
  }
}

export function loadDraft(): Draft {
  cached ??= parseDraft(readStoredText());
  return cached;
}

export function storeDraft(draft: Draft): void {
  cached = draft;
  keepAcrossReloadsIfStorageAllows(JSON.stringify(draft));
  notify();
}

function notify(): void {
  for (const listener of listeners) listener();
}

function setLocked(next: boolean): void {
  locked = next;
  notify();
}

export function isDraftLocked(): boolean {
  return locked;
}

export async function whileDraftLocked(
  action: () => Promise<void>,
): Promise<void> {
  if (locked) return;
  setLocked(true);
  try {
    await action();
  } finally {
    setLocked(false);
  }
}

function keepAcrossReloadsIfStorageAllows(text: string): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, text);
  } catch {
    return;
  }
}

function hasUnsavedChanges(draft: Draft, order: Order): boolean {
  return !sameContent(draft, order);
}

export type DraftConflict =
  | "changed-elsewhere"
  | "unsaved-changes"
  | "unsaved-removals"
  | "unsaved-additions";

export function accountConflict(
  draft: Draft,
  order: Order,
): DraftConflict | null {
  if (draft.orderId !== order.orderId) return null;
  if (draft.baseVersion !== order.version) return "changed-elsewhere";
  return hasUnsavedChanges(draft, order) ? "unsaved-changes" : null;
}

export function lineConflict(
  draft: Draft,
  order: Order,
  lineId: string,
  quantity: number,
): DraftConflict | null {
  if (draft.orderId !== order.orderId) return null;
  if (!hasUnsavedChanges(draft, order)) return null;
  const emptiesDraft = isEmptyWithout(draft.lines, lineId, quantity);
  const emptiesOrder = isEmptyWithout(order.lines, lineId, quantity);
  if (emptiesDraft === emptiesOrder) return null;
  return emptiesDraft ? "unsaved-removals" : "unsaved-additions";
}

export function discardDraftOf(orderId: string, finished: Draft): void {
  if (finished.orderId === orderId && loadDraft() === finished) {
    storeDraft(EMPTY_DRAFT);
  }
}

export function removeCancelledLine(
  order: Order,
  lineId: string,
  quantity: number,
): void {
  const draft = loadDraft();
  if (draft.orderId !== order.orderId) return;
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
  locked = false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDraft(): [Draft, (next: Draft) => void] {
  const draft = useSyncExternalStore(subscribe, loadDraft);
  const update = useCallback((next: Draft) => storeDraft(next), []);
  return [draft, update];
}

export function useDraftLocked(): boolean {
  return useSyncExternalStore(subscribe, isDraftLocked);
}
