import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signInMessage } from "./errors.ts";

export function AccountForm({
  title,
  detail,
  onSubmit,
  onCancel,
}: {
  title: string;
  detail: string;
  onSubmit: (email: string, password: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      await onSubmit(email.trim(), password);
    } catch (error) {
      setFailure(signInMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-app flex-col items-center justify-center gap-8 bg-background p-6 text-foreground">
      <div className="flex flex-col items-center gap-2 text-center">
        <p className="font-display text-5xl leading-none">Karma</p>
        <h1 className="text-xl font-medium">{title}</h1>
        <p className="max-w-xs text-sm text-muted-foreground">{detail}</p>
      </div>
      <form
        onSubmit={submit}
        className="flex w-full max-w-xs flex-col gap-4"
        aria-busy={busy}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="cuenta-correo">Correo</Label>
          <Input
            id="cuenta-correo"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="cuenta-contrasena">Contraseña</Label>
          <Input
            id="cuenta-contrasena"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {failure !== "" && (
          <p role="alert" className="text-sm font-medium">
            {failure}
          </p>
        )}
        <Button type="submit" className="min-h-11" disabled={busy}>
          Iniciar sesión
        </Button>
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={onCancel}
          >
            Cancelar
          </Button>
        )}
      </form>
    </main>
  );
}
