import type { PosState } from "./journal.ts";

const LETTER_BEFORE_REGISTERING = "A";

type FolioState = Pick<PosState, "folioLetters" | "lastFolioNumbers">;

export function folioFor(letter: string, folioNumber: number): string {
  return `${letter}-${String(folioNumber).padStart(4, "0")}`;
}

function lastNumberOf(state: FolioState, letter: string): number {
  return Object.hasOwn(state.lastFolioNumbers, letter)
    ? state.lastFolioNumbers[letter]
    : 0;
}

export function nextFolio(state: FolioState, deviceId: string): string {
  const letter = Object.hasOwn(state.folioLetters, deviceId)
    ? state.folioLetters[deviceId]
    : LETTER_BEFORE_REGISTERING;
  return folioFor(letter, lastNumberOf(state, letter) + 1);
}

export function withFolioUsed(
  state: FolioState,
  folio: string,
): Record<string, number> {
  const separator = folio.lastIndexOf("-");
  const letter = folio.slice(0, separator);
  const used = Number(folio.slice(separator + 1));
  return {
    ...state.lastFolioNumbers,
    [letter]: Math.max(lastNumberOf(state, letter), used),
  };
}
