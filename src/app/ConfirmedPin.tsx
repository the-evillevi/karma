import { useState } from "react";
import type { Account, Authenticate } from "../data/business-account.ts";
import { AccountForm } from "./AccountForm.tsx";
import { NewPin } from "./NewPin.tsx";

type Step = { title: string; detail: string };

export function ConfirmedPin({
  account,
  pin,
  confirm,
  onChoose,
  onCancel,
}: {
  account: Step;
  pin: Step;
  confirm: Authenticate;
  onChoose: (confirmed: Account, pin: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [confirmed, setConfirmed] = useState<Account | null>(null);

  if (confirmed) {
    return (
      <NewPin
        {...pin}
        onChoose={(chosen) => onChoose(confirmed, chosen)}
        onCancel={onCancel}
      />
    );
  }
  return (
    <AccountForm
      {...account}
      onSubmit={async (email, password) =>
        setConfirmed(await confirm(email, password))
      }
      onCancel={onCancel}
    />
  );
}
