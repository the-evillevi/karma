import { CircleAlert, FilePlus2, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Order } from "../../domain/journal.ts";
import { headerLabel } from "../../domain/order-header.ts";
import { usePublishedHeight } from "../published-height.ts";

type AccountBarProps = {
  orderId: string | null;
  account: Order | undefined;
  busy: boolean;
  onStartNew: () => void;
};

function accountInEdit(orderId: string | null, account: Order | undefined) {
  if (orderId === null) return { label: "Cuenta nueva", Icon: FilePlus2 };
  if (!account) return { label: "Cuenta no encontrada", Icon: CircleAlert };
  return {
    label: `${headerLabel(account.header)} · ${account.folio}`,
    Icon: ReceiptText,
  };
}

export function AccountBar({
  orderId,
  account,
  busy,
  onStartNew,
}: AccountBarProps) {
  const measure = usePublishedHeight("--account-bar-offset");
  const { label, Icon } = accountInEdit(orderId, account);
  return (
    <section
      ref={measure}
      aria-label="Cuenta en edición"
      className={cn(
        "flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-1.5",
        orderId !== null ? "bg-accent text-accent-foreground" : "bg-card",
      )}
    >
      <p className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 text-sm font-medium break-words">{label}</span>
      </p>
      {orderId !== null && (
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
