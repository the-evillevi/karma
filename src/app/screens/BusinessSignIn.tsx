import { ConfirmedPin } from "../ConfirmedPin.tsx";
import { useBusinessAccount, useSession } from "../context.tsx";

export function BusinessSignIn() {
  const { authenticate } = useBusinessAccount();
  const { createAdmin } = useSession();
  return (
    <ConfirmedPin
      account={{
        title: "Iniciar sesión",
        detail:
          "Usa la cuenta del negocio. Sólo se pide una vez en cada dispositivo; después cada persona entra con su PIN.",
      }}
      pin={{
        title: "Crea tu PIN de Admin",
        detail:
          "Con este PIN entras en este dispositivo, también sin internet.",
      }}
      confirm={authenticate}
      onChoose={createAdmin}
    />
  );
}
