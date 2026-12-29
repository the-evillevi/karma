import { useState } from "react";
import { PIN_LENGTH, PinPad } from "./PinPad.tsx";
import { errorMessage } from "./errors.ts";

const DIFFERENT_PINS = "Los PIN no coinciden";

export function NewPin({
  title,
  detail,
  onChoose,
}: {
  title: string;
  detail: string;
  onChoose: (pin: string) => Promise<void>;
}) {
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
      await onChoose(next);
    } catch (error) {
      startOver(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <PinPad
      title={chosen === null ? title : "Repite tu PIN"}
      detail={detail}
      problem={problem}
      pin={pin}
      disabled={saving}
      onDigit={press}
      onDelete={() => setPin(pin.slice(0, -1))}
    />
  );
}
