export type FocusReturn = {
  trigger: HTMLElement;
  section: HTMLElement | null;
};

export function focusReturnFor(trigger: HTMLElement): FocusReturn {
  return { trigger, section: trigger.closest("section") };
}

export function focusSelectedOption(event: Event): void {
  const dialog = event.currentTarget;
  if (!(dialog instanceof HTMLElement)) return;
  const selected = dialog.querySelector<HTMLElement>(
    "input[type=radio]:checked",
  );
  if (!selected) return;
  event.preventDefault();
  selected.focus();
}

export function restoreFocus({ trigger, section }: FocusReturn): void {
  if (trigger.isConnected) {
    trigger.focus();
    return;
  }
  const place = section?.isConnected ? section : document.querySelector("main");
  const heading = place?.querySelector<HTMLElement>("h1, h2");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}
