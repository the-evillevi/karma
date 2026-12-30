import { Delete } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const PIN_LENGTH = 4;
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

const keyClass =
  "flex h-16 items-center justify-center rounded-[var(--radius-card)] border border-border bg-card text-2xl tabular-nums outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring active:bg-accent disabled:opacity-60";

export function PinPad({
  title,
  detail,
  problem,
  pin,
  disabled,
  onDigit,
  onDelete,
  children,
}: {
  title: string;
  detail?: string;
  problem: string;
  pin: string;
  disabled: boolean;
  onDigit: (digit: string) => void;
  onDelete: () => void;
  children?: ReactNode;
}) {
  return (
    <main className="flex min-h-app flex-col items-center justify-center gap-8 bg-background p-6 text-foreground">
      <div
        aria-live="polite"
        className="flex flex-col items-center gap-2 text-center"
      >
        <p className="font-display text-5xl leading-none">Karma</p>
        <h1 className="text-sm text-muted-foreground">{title}</h1>
        {detail && (
          <p className="max-w-xs text-sm text-muted-foreground">{detail}</p>
        )}
      </div>

      <div
        role="status"
        aria-label={`${pin.length} de ${PIN_LENGTH} dígitos capturados`}
        className="flex gap-3"
      >
        {Array.from({ length: PIN_LENGTH }, (_, index) => (
          <span
            key={index}
            className={cn(
              "size-4 rounded-full border border-primary",
              index < pin.length && "bg-primary",
            )}
          />
        ))}
      </div>

      <p className="min-h-5 text-sm font-medium">{problem}</p>

      <div className="grid w-full max-w-xs grid-cols-3 gap-3">
        {KEYS.map((digit) => (
          <button
            key={digit}
            type="button"
            className={keyClass}
            disabled={disabled}
            onClick={() => onDigit(digit)}
          >
            {digit}
          </button>
        ))}
        <span />
        <button
          type="button"
          className={keyClass}
          disabled={disabled}
          onClick={() => onDigit("0")}
        >
          0
        </button>
        <button
          type="button"
          aria-label="Borrar"
          className={keyClass}
          disabled={disabled || pin.length === 0}
          onClick={onDelete}
        >
          <Delete className="size-6" />
        </button>
      </div>
      {children}
    </main>
  );
}
