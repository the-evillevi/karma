import { useState } from "react";
import { Button } from "@/components/ui/button";
import { pendingReviews } from "../../domain/held-operations.ts";
import { formatMXN } from "../../domain/money.ts";
import { describeReview } from "../../domain/reviews.ts";
import type { Version } from "../../domain/reviews.ts";
import { dayAndTime } from "../clock.ts";
import { usePosState } from "../context.tsx";
import { ReviewDialog } from "../reviews/ReviewDialog.tsx";

function VersionPanel({ label, version }: { label: string; version: Version }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-border bg-background p-3"
    >
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {version.notes.map((note) => (
        <p key={note} className="text-sm break-words">
          {note}
        </p>
      ))}
      {version.lines.length > 0 && (
        <ul className="flex flex-col gap-1">
          {version.lines.map((line) => (
            <li
              key={line.key}
              className="flex items-start justify-between gap-3 text-sm"
            >
              <div className="min-w-0">
                <p>{line.text}</p>
                {line.detail !== "" && (
                  <p className="text-xs break-words text-muted-foreground">
                    {line.detail}
                  </p>
                )}
              </div>
              {line.amountCents !== null && (
                <p className="tabular-nums">{formatMXN(line.amountCents)}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {version.totalCents !== null && (
        <p className="mt-auto flex justify-between gap-3 border-t border-border pt-2 text-sm font-medium">
          <span>Total</span>
          <span className="tabular-nums">{formatMXN(version.totalCents)}</span>
        </p>
      )}
    </div>
  );
}

export function Reviews() {
  const state = usePosState();
  const [marking, setMarking] = useState<{
    operationId: string;
    returnFocus: HTMLElement;
  } | null>(null);
  const reviews = pendingReviews(state).map((operation) =>
    describeReview(state, operation),
  );
  const marked = state.held.find(
    ({ batch }) => batch.commandId === marking?.operationId,
  );

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4 overflow-y-auto p-4">
      <h1 className="text-xl font-medium">Requiere revisión</h1>
      {reviews.length === 0 ? (
        <p className="py-16 text-center text-sm font-medium">
          Nada requiere revisión
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Otro dispositivo cambió la cuenta antes de que llegaran estas
            operaciones. Se guardaron, pero no se aplicaron.
          </p>
          <ul className="flex flex-col gap-3">
            {reviews.map((review) => (
              <li
                key={review.operationId}
                aria-label={`${review.what} · ${review.account}`}
                className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-card p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-medium">{review.what}</p>
                    <p className="text-sm">{review.account}</p>
                    <p className="text-xs text-muted-foreground">
                      {review.by} · {dayAndTime(review.at)}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    className="min-h-11"
                    onClick={(event) =>
                      setMarking({
                        operationId: review.operationId,
                        returnFocus: event.currentTarget,
                      })
                    }
                  >
                    Marcar como revisado
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {review.applied && (
                    <VersionPanel
                      label="Quedó en la cuenta"
                      version={review.applied}
                    />
                  )}
                  <VersionPanel label="No se aplicó" version={review.held} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {marking && marked && (
        <ReviewDialog
          review={describeReview(state, marked)}
          reviewed={marked.review !== null}
          returnFocus={marking.returnFocus}
          onClose={() => setMarking(null)}
        />
      )}
    </section>
  );
}
