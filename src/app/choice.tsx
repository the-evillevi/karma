import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";

type ChoiceProps = {
  name: string;
  checked: boolean;
  label?: string;
  className?: string;
  onSelect: () => void;
  onClear?: () => void;
  children: ReactNode;
};

export function Choice({
  name,
  checked,
  label,
  className,
  onSelect,
  onClear,
  children,
}: ChoiceProps) {
  function clearWithSpace(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== " " || !onClear) return;
    if (checked || event.repeat) event.preventDefault();
    if (checked && !event.repeat) onClear();
  }

  return (
    <label
      className={cn(
        "relative inline-flex min-h-11 flex-col items-center justify-center rounded-[var(--radius-button)] border border-border bg-card px-2 text-center text-sm leading-tight hover:border-primary",
        "has-checked:border-primary has-checked:bg-primary has-checked:font-medium has-checked:text-primary-foreground",
        "has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2",
        className,
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        aria-label={label}
        className="absolute inset-0 cursor-pointer appearance-none rounded-[inherit] outline-none"
        onChange={onSelect}
        onClick={checked ? onClear : undefined}
        onKeyDown={clearWithSpace}
      />
      {children}
    </label>
  );
}
