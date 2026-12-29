import { ConfirmedPin } from "../ConfirmedPin.tsx";
import { useBusinessAccount, useSession } from "../context.tsx";

export function ForgottenPin({ onCancel }: { onCancel: () => void }) {
  const { confirmOwner } = useBusinessAccount();
  const { resetPin } = useSession();
  return (
    <ConfirmedPin
      account={{
        title: "Cambiar el PIN de Admin",
        detail: "Confirma con la cuenta del negocio. Necesitas internet.",
      }}
      pin={{
        title: "Crea tu PIN nuevo de Admin",
        detail: "El PIN anterior deja de funcionar.",
      }}
      confirm={confirmOwner}
      onChoose={resetPin}
      onCancel={onCancel}
    />
  );
}
