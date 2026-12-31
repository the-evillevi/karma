import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ROLE_LABELS } from "../../domain/access.ts";
import type { User } from "../../domain/access.ts";
import { hasRepeatedPin, updateUser } from "../../domain/users.ts";
import { useCommand, usePosState } from "../context.tsx";
import { errorMessage } from "../errors.ts";
import { focusTarget } from "../menu/ProductDialogs.tsx";
import { useToast } from "../toast.tsx";
import { EditUserDialog, NewUserDialog } from "../users/UserDialogs.tsx";

type OpenDialog =
  | { kind: "new"; trigger: HTMLElement }
  | { kind: "edit"; userId: string; trigger: HTMLElement };

export function Users() {
  const { users } = usePosState();
  const run = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState<OpenDialog | null>(null);
  const [pending, setPending] = useState(false);
  const running = useRef(false);

  async function toggle({ userId, active }: User) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    try {
      await run((state, meta) =>
        updateUser(state, meta, { userId, active: !active }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  function close() {
    if (open) focusTarget(open.trigger)?.focus();
    setOpen(null);
  }

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-medium">Usuarios</h1>
        <Button
          className="min-h-11"
          onClick={(event) =>
            setOpen({ kind: "new", trigger: event.currentTarget })
          }
        >
          Nuevo usuario
        </Button>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-[var(--radius-card)] border border-border bg-card">
        {users.map((user) => (
          <li
            key={user.userId}
            aria-label={user.name}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
              <p className="text-sm font-medium break-words">{user.name}</p>
              <p className="text-xs text-muted-foreground">
                {ROLE_LABELS[user.role]}
              </p>
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {hasRepeatedPin(users, user) && (
                <Badge variant="warning">PIN repetido</Badge>
              )}
              <Badge variant="outline">
                {user.active ? "Activo" : "Inactivo"}
              </Badge>
              <Button
                variant="outline"
                size="sm"
                className="min-h-11"
                aria-label={`Editar ${user.name}`}
                onClick={(event) =>
                  setOpen({
                    kind: "edit",
                    userId: user.userId,
                    trigger: event.currentTarget,
                  })
                }
              >
                Editar
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-11"
                disabled={pending}
                aria-label={`${user.active ? "Desactivar" : "Activar"} ${user.name}`}
                onClick={() => toggle(user)}
              >
                {user.active ? "Desactivar" : "Activar"}
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {open?.kind === "new" && (
        <NewUserDialog returnFocus={open.trigger} onClose={close} />
      )}
      {open?.kind === "edit" && (
        <EditUserDialog
          key={open.userId}
          userId={open.userId}
          returnFocus={open.trigger}
          onClose={close}
        />
      )}
    </section>
  );
}
