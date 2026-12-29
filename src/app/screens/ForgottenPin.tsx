import { useState } from "react";
import type { Account } from "../../data/business-account.ts";
import { AccountForm } from "../AccountForm.tsx";
import { NewPin } from "../NewPin.tsx";
import { useBusinessAccount, useSession } from "../context.tsx";

export function ForgottenPin({ onCancel }: { onCancel: () => void }) {
  const { confirm } = useBusinessAccount();
  const { resetPin } = useSession();
  const [confirmed, setConfirmed] = useState<Account | null>(null);

  if (confirmed) {
    return (
      <NewPin
        title="Crea tu PIN nuevo de Admin"
        detail="El PIN anterior deja de funcionar."
        onChoose={(pin) => resetPin(confirmed, pin)}
      />
    );
  }
  return (
    <AccountForm
      title="Cambiar el PIN de Admin"
      detail="Confirma con la cuenta del negocio. Necesitas internet."
      onSubmit={async (email, password) =>
        setConfirmed(await confirm(email, password))
      }
      onCancel={onCancel}
    />
  );
}
