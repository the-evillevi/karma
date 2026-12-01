import { FilePlus2, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Order } from "../../domain/journal.ts";
import { headerLabel } from "../../domain/order-header.ts";

type AccountBarProps = {
  account: Order | undefined;
  editingSavedAccount: boolean;
  busy: boolean;
  onStartNew: () => void;
};

function accountInEditLabel(account: Order | undefined): string {
  return account
    ? `${headerLabel(account.header)} · ${account.folio}`
    : "Cuenta nueva";
}

export function AccountBar({
  account,
  editingSavedAccount,
  busy,
  onStartNew,
}: AccountBarProps) {
  const Icon = account ? ReceiptText : FilePlus2;
  return (
    <section
      aria-label="Cuenta en edición"
      data-account-bar=""
      className={cn(
        "flex min-h-[var(--account-bar-height)] shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-1.5",
        account ? "bg-accent text-accent-foreground" : "bg-card",
      )}
    >
      <p className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 text-sm font-medium break-words">
          {accountInEditLabel(account)}
        </span>
      </p>
      {editingSavedAccount && (
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 bg-card"
          disabled={busy}
          onClick={onStartNew}
        >
          Nueva cuenta
        </Button>
      )}
    </section>
  );
}
