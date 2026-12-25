import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "../menu/ProductDialogs.tsx";
import { focusReturnFor, focusSelectedOption, restoreFocus } from "./focus.ts";

type ReasonDialogProps = {
  title: string;
  description: string;
  consequence: string;
  submitLabel: string;
  busy: boolean;
  failure: string;
  alreadyDone?: string;
  reason: string;
  returnFocus: HTMLElement;
  onReasonChange: (reason: string) => void;
  onEdit: () => void;
  onClose: () => void;
  onSubmit: () => void;
  children?: ReactNode;
};

const REASON_ID = "motivo";
const FAILURE_ID = "motivo-error";

export function ReasonDialog({
  title,
  description,
  consequence,
  submitLabel,
  busy,
  failure,
  alreadyDone,
  reason,
  returnFocus,
  onReasonChange,
  onEdit,
  onClose,
  onSubmit,
  children,
}: ReasonDialogProps) {
  const problem = alreadyDone ?? failure;
  const [focusReturn] = useState(() => focusReturnFor(returnFocus));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!alreadyDone) onSubmit();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-md"
        onOpenAutoFocus={focusSelectedOption}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus(focusReturn);
        }}
      >
        <form onSubmit={submit} className="flex min-h-0 flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {!alreadyDone && (
            <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 pb-1">
              <p className="text-sm">{consequence}</p>
              <fieldset disabled={busy} className="contents">
                {children}
                <Field id={REASON_ID} label="Motivo">
                  <Textarea
                    id={REASON_ID}
                    value={reason}
                    aria-describedby={problem === "" ? undefined : FAILURE_ID}
                    onChange={(event) => {
                      onReasonChange(event.target.value);
                      onEdit();
                    }}
                  />
                </Field>
              </fieldset>
            </div>
          )}
          {problem !== "" && (
            <p id={FAILURE_ID} role="alert" className="text-sm font-medium">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Volver
            </Button>
            {!alreadyDone && (
              <Button type="submit" variant="destructive" disabled={busy}>
                {submitLabel}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
