import { useState } from "react";
import { Input } from "@/components/ui/input";
import { pinDigest } from "../../data/pin.ts";
import { ROLES, ROLE_LABELS } from "../../domain/access.ts";
import type { Role } from "../../domain/access.ts";
import { CommandRejectedError } from "../../domain/commands.ts";
import { createUser, isPin, updateUser } from "../../domain/users.ts";
import { usePosState } from "../context.tsx";
import { newId } from "../ids.ts";
import {
  Field,
  ProductDialog,
  nativeSelectClass,
  useGuardedSave,
} from "../menu/ProductDialogs.tsx";

type DialogProps = { returnFocus: HTMLElement; onClose: () => void };

async function digestOf(pin: string): Promise<string> {
  if (!isPin(pin)) throw new CommandRejectedError("invalid-pin");
  return pinDigest(pin);
}

function NameField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (name: string) => void;
}) {
  return (
    <Field id={id} label="Nombre">
      <Input
        id={id}
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function RoleField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: Role;
  onChange: (role: Role) => void;
}) {
  return (
    <Field id={id} label="Rol">
      <select
        id={id}
        value={value}
        onChange={(event) => {
          const role = ROLES.find((item) => item === event.target.value);
          if (role) onChange(role);
        }}
        className={nativeSelectClass}
      >
        {ROLES.map((role) => (
          <option key={role} value={role}>
            {ROLE_LABELS[role]}
          </option>
        ))}
      </select>
    </Field>
  );
}

function PinField({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  onChange: (pin: string) => void;
}) {
  return (
    <Field id={id} label={label}>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        aria-describedby={`${id}-ayuda`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="tabular-nums"
      />
      <p id={`${id}-ayuda`} className="text-xs text-muted-foreground">
        {hint}
      </p>
    </Field>
  );
}

export function NewUserDialog({ returnFocus, onClose }: DialogProps) {
  const { failure, busy, save } = useGuardedSave(onClose);
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("mesero");
  const [pin, setPin] = useState("");

  function submit() {
    const user = { userId: newId(), name, role };
    void save(
      digestOf(pin).then(
        (digest) => (state, meta) =>
          createUser(state, meta, { ...user, pinDigest: digest }),
      ),
      `Usuario ${name.trim()} creado`,
    );
  }

  return (
    <ProductDialog
      title="Nuevo usuario"
      description="Entra con su PIN en este dispositivo."
      busy={busy}
      failure={failure}
      submitLabel="Guardar usuario"
      returnFocus={returnFocus}
      onClose={onClose}
      onSubmit={submit}
    >
      <NameField id="nuevo-usuario-nombre" value={name} onChange={setName} />
      <RoleField id="nuevo-usuario-rol" value={role} onChange={setRole} />
      <PinField
        id="nuevo-usuario-pin"
        label="PIN"
        hint="4 dígitos. Cada persona usa uno distinto."
        value={pin}
        onChange={setPin}
      />
    </ProductDialog>
  );
}

export function EditUserDialog({
  userId,
  returnFocus,
  onClose,
}: DialogProps & { userId: string }) {
  const { users } = usePosState();
  const user = users.find((candidate) => candidate.userId === userId);
  const { failure, busy, save } = useGuardedSave(onClose);
  const [nameDraft, setName] = useState<string | null>(null);
  const [roleDraft, setRole] = useState<Role | null>(null);
  const [pin, setPin] = useState("");

  if (!user) return null;

  function submit() {
    const edit = {
      userId,
      ...(nameDraft !== null ? { name: nameDraft } : {}),
      ...(roleDraft !== null ? { role: roleDraft } : {}),
    };
    if (nameDraft === null && roleDraft === null && pin === "") {
      onClose();
      return;
    }
    const newPin =
      pin === ""
        ? Promise.resolve({})
        : digestOf(pin).then((digest) => ({ pinDigest: digest }));
    void save(
      newPin.then(
        (change) => (state, meta) =>
          updateUser(state, meta, { ...edit, ...change }),
      ),
      "Cambios guardados",
    );
  }

  return (
    <ProductDialog
      title="Editar usuario"
      description={user.name}
      busy={busy}
      failure={failure}
      submitLabel="Guardar cambios"
      returnFocus={returnFocus}
      onClose={onClose}
      onSubmit={submit}
    >
      <NameField
        id={`editar-usuario-nombre-${userId}`}
        value={nameDraft ?? user.name}
        onChange={setName}
      />
      <RoleField
        id={`editar-usuario-rol-${userId}`}
        value={roleDraft ?? user.role}
        onChange={setRole}
      />
      <PinField
        id={`editar-usuario-pin-${userId}`}
        label="PIN nuevo"
        hint="Déjalo vacío para conservar el actual."
        value={pin}
        onChange={setPin}
      />
    </ProductDialog>
  );
}
