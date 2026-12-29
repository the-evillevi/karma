import { NewPin } from "../NewPin.tsx";
import { useSession } from "../context.tsx";

export function AdminPin() {
  const { createAdmin } = useSession();
  return (
    <NewPin
      title="Crea tu PIN de Admin"
      detail="Con este PIN entras en este dispositivo, también sin internet."
      onChoose={createAdmin}
    />
  );
}
