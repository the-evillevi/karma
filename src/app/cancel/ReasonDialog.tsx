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
import { focusReturnFor, restoreFocus } from "./focus.ts";

type ReasonDialogProps = {
  title: string;
  description: string;
  consequence: string;
  submitLabel: string;
  busy: boolean;
  failure: string;
  reason: string;
  returnFocus: HTMLElement;
  onReasonChange: (reason: string) => void;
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
  reason,
  returnFocus,
  onReasonChange,
  onClose,
  onSubmit,
  children,
}: ReasonDialogProps) {
  const [focusReturn] = useState(() => focusReturnFor(returnFocus));

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-md"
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
          <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 pb-1">
            <p className="text-sm">{consequence}</p>
            {children}
            <Field id={REASON_ID} label="Motivo">
              <Textarea
                id={REASON_ID}
                value={reason}
                aria-describedby={failure === "" ? undefined : FAILURE_ID}
                onChange={(event) => onReasonChange(event.target.value)}
              />
            </Field>
          </div>
          {failure !== "" && (
            <p id={FAILURE_ID} role="alert" className="text-sm font-medium">
              {failure}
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
            <Button type="submit" variant="destructive" disabled={busy}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
