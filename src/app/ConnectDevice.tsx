import { AccountForm } from "./AccountForm.tsx";
import { useBusinessAccount } from "./context.tsx";

export function ConnectDevice({ onFinish }: { onFinish: () => void }) {
  const { connect } = useBusinessAccount();
  return (
    <AccountForm
      title="Respaldar tus ventas"
      detail="Usa la cuenta del negocio. Necesitas internet."
      onSubmit={async (email, password) => {
        await connect(email, password);
        onFinish();
      }}
      onCancel={onFinish}
    />
  );
}
