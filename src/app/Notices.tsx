import { Button } from "@/components/ui/button";
import { can } from "../domain/access.ts";
import type { User } from "../domain/access.ts";
import { useBusinessAccount } from "./context.tsx";
import { usePublishedHeight } from "./published-height.ts";
import { ChargeNotices } from "./reviews/ChargeNotices.tsx";

export function Notices({
  user,
  onConnect,
}: {
  user: User;
  onConnect: () => void;
}) {
  const measure = usePublishedHeight("--charge-notices-offset");
  const { connected } = useBusinessAccount();
  return (
    <div ref={measure} className="flex shrink-0 flex-col">
      <ChargeNotices user={user} />
      {!connected && can(user.role, "connect-device") && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warning-border bg-warning px-4 py-2 text-sm font-medium text-warning-foreground">
          <p>Inicia sesión para respaldar tus ventas</p>
          <Button variant="outline" className="min-h-11" onClick={onConnect}>
            Iniciar sesión
          </Button>
        </div>
      )}
    </div>
  );
}
