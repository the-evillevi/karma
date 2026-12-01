import { Eye, EyeOff, PackageCheck, PackageX } from "lucide-react";
import { Toggle } from "@/components/ui/toggle";

export function VisibilityToggle({
  label,
  hidden,
  disabled,
  onToggle,
}: {
  label: string;
  hidden: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const action = hidden ? "Mostrar" : "Ocultar";
  const Icon = hidden ? EyeOff : Eye;
  return (
    <Toggle
      variant="outline"
      size="sm"
      aria-label={`${action} ${label}`}
      pressed={hidden}
      disabled={disabled}
      onPressedChange={onToggle}
    >
      <Icon aria-hidden="true" />
      {action}
    </Toggle>
  );
}

export function AvailabilityToggle({
  label,
  available,
  disabled,
  onChange,
}: {
  label: string;
  available: boolean;
  disabled: boolean;
  onChange: (available: boolean) => void;
}) {
  const state = available ? "Disponible" : "Agotado";
  const Icon = available ? PackageCheck : PackageX;
  return (
    <Toggle
      variant="outline"
      size="sm"
      aria-label={`${state} ${label}`}
      pressed={!available}
      disabled={disabled}
      onPressedChange={(soldOut) => onChange(!soldOut)}
    >
      <Icon aria-hidden="true" />
      {state}
    </Toggle>
  );
}
