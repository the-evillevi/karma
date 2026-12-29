import { useState } from "react";
import { PIN_LENGTH, PinPad } from "../PinPad.tsx";
import { useSession } from "../context.tsx";
import { errorMessage } from "../errors.ts";

const DIFFERENT_PINS = "Los PIN no coinciden";

export function AdminPin() {
  const { createAdmin } = useSession();
  const [chosen, setChosen] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);

  function startOver(reason: string) {
    setChosen(null);
    setPin("");
    setProblem(reason);
  }

  async function press(digit: string) {
    if (saving || pin.length >= PIN_LENGTH) return;
    const next = pin + digit;
    setProblem("");
    setPin(next);
    if (next.length < PIN_LENGTH) return;
    if (chosen === null) {
      setChosen(next);
      setPin("");
      return;
    }
    if (next !== chosen) {
      startOver(DIFFERENT_PINS);
      return;
    }
    setSaving(true);
    try {
      await createAdmin(next);
    } catch (error) {
      startOver(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <PinPad
      title={chosen === null ? "Crea tu PIN de Admin" : "Repite tu PIN"}
      detail="Con este PIN entras en este dispositivo, también sin internet."
      problem={problem}
      pin={pin}
      disabled={saving}
      onDigit={press}
      onDelete={() => setPin(pin.slice(0, -1))}
    />
  );
}
