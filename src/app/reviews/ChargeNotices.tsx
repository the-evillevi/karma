import { can } from "../../domain/access.ts";
import type { User } from "../../domain/access.ts";
import { formatMXN } from "../../domain/money.ts";
import { chargesUnderReview } from "../../domain/reviews.ts";
import type { ChargeUnderReview } from "../../domain/reviews.ts";
import { usePosState } from "../context.tsx";
import { usePublishedHeight } from "../published-height.ts";

function sentence({ amountCents, account }: ChargeUnderReview): string {
  return ["Tu cobro de", formatMXN(amountCents), account, "requiere revisión."]
    .filter(Boolean)
    .join(" ");
}

export function ChargeNotices({ user }: { user: User }) {
  const measure = usePublishedHeight("--charge-notices-offset");
  const charges = chargesUnderReview(usePosState(), user.userId);
  const advice = can(user.role, "review-conflicts") ? "" : " Avisa al Admin.";
  return (
    <div ref={measure} role="status" className="flex shrink-0 flex-col">
      {charges.map((charge) => (
        <p
          key={charge.operationId}
          className="border-b border-warning-border bg-warning px-4 py-2 text-sm font-medium text-warning-foreground"
        >
          {`${sentence(charge)}${advice}`}
        </p>
      ))}
    </div>
  );
}
