import { useState } from "react";
import { LogOut } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ROLE_LABELS } from "../domain/access.ts";
import { pendingReviews } from "../domain/held-operations.ts";
import { hasActiveAdmin } from "../domain/users.ts";
import { usePosState, useSession, useStoreProblem } from "./context.tsx";
import { hrefFor, mayOpen, routesFor, useRoute } from "./router.ts";
import { ConnectDevice } from "./ConnectDevice.tsx";
import { Notices } from "./Notices.tsx";
import { Accounts } from "./screens/Accounts.tsx";
import { BusinessSignIn } from "./screens/BusinessSignIn.tsx";
import { Login } from "./screens/Login.tsx";
import { Kitchen } from "./screens/Kitchen.tsx";
import { Menu } from "./screens/Menu.tsx";
import { Reviews } from "./screens/Reviews.tsx";
import { Sales } from "./screens/Sales.tsx";
import { Station } from "./screens/Station.tsx";
import { Users } from "./screens/Users.tsx";

export function App() {
  const route = useRoute();
  const { user, signOut } = useSession();
  const state = usePosState();
  const { users } = state;
  const problem = useStoreProblem();
  const [connectingId, setConnectingId] = useState<string | null>(null);

  if (problem) {
    return (
      <main className="flex min-h-app flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground">
        <h1 className="text-xl font-medium">
          Esta pantalla quedó desactualizada
        </h1>
        <p>
          Recarga la página para continuar. No se perdió ninguna operación
          guardada.
        </p>
        <Button onClick={() => window.location.reload()}>Recargar</Button>
      </main>
    );
  }

  if (!hasActiveAdmin(users)) return <BusinessSignIn />;
  if (!user) return <Login />;
  if (connectingId === user.userId) {
    return <ConnectDevice onFinish={() => setConnectingId(null)} />;
  }

  const reviewCount = pendingReviews(state).length;
  const shown = mayOpen(user.role, route) ? route : "/";

  return (
    <div className="flex h-app flex-col bg-background text-foreground">
      <header className="sticky top-0 z-40 flex min-h-[var(--app-header-height)] items-center gap-2 border-b border-border bg-card px-3 sm:gap-4 sm:px-4">
        <a
          href={hrefFor("/")}
          className="font-display text-2xl leading-none text-foreground"
        >
          Karma
        </a>
        <nav
          aria-label="Secciones"
          className="flex min-w-0 flex-1 gap-1 overflow-x-auto"
        >
          {routesFor(user.role).map((candidate) => (
            <a
              key={candidate.path}
              href={hrefFor(candidate.path)}
              aria-current={candidate.path === shown ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-[var(--radius-button)] px-3 text-sm whitespace-nowrap text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
                candidate.path === shown &&
                  "bg-accent font-medium text-accent-foreground underline decoration-primary decoration-2 underline-offset-8",
              )}
            >
              {candidate.label}
              {candidate.path === "/revision" && reviewCount > 0 && (
                <>
                  {" "}
                  <Badge variant="danger" className="ml-2">
                    {reviewCount}
                  </Badge>
                </>
              )}
            </a>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          <p className="hidden text-right text-sm leading-tight sm:block">
            <span className="block font-medium">{user.name}</span>
            <span className="block text-xs text-muted-foreground">
              {ROLE_LABELS[user.role]}
            </span>
          </p>
          <Button variant="outline" size="sm" onClick={signOut}>
            <LogOut />
            <span className="sr-only sm:not-sr-only">Salir</span>
          </Button>
        </div>
      </header>
      <Notices user={user} onConnect={() => setConnectingId(user.userId)} />
      <main className="flex min-h-0 flex-1 flex-col">
        {shown === "/" && <Station />}
        {shown === "/cuentas" && <Accounts />}
        {shown === "/cocina" && <Kitchen />}
        {shown === "/ventas" && <Sales />}
        {shown === "/revision" && <Reviews />}
        {shown === "/menu" && <Menu />}
        {shown === "/usuarios" && <Users />}
      </main>
    </div>
  );
}
