import { AccountForm } from "../AccountForm.tsx";
import { useBusinessAccount } from "../context.tsx";

export function BusinessSignIn() {
  const { authorize } = useBusinessAccount();
  return (
    <AccountForm
      title="Iniciar sesión"
      detail="Usa la cuenta del negocio. Sólo se pide una vez en cada dispositivo; después cada persona entra con su PIN."
      onSubmit={authorize}
    />
  );
}
