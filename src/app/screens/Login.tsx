import { useState } from "react";
import { PIN_LENGTH, PinPad } from "../PinPad.tsx";
import { useSession } from "../context.tsx";
import { useToast } from "../toast.tsx";

const WRONG_PIN = "PIN incorrecto";

export function Login() {
  const { signIn } = useSession();
  const toast = useToast();
  const [pin, setPin] = useState("");
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);

  async function press(digit: string) {
    if (checking || pin.length >= PIN_LENGTH) return;
    const next = pin + digit;
    if (failed) toast.clearError();
    setFailed(false);
    setPin(next);
    if (next.length < PIN_LENGTH) return;
    setChecking(true);
    const accepted = await signIn(next);
    setChecking(false);
    if (!accepted) {
      setFailed(true);
      setPin("");
      toast.error(WRONG_PIN);
    }
  }

  return (
    <PinPad
      title="Captura tu PIN para entrar"
      problem={failed ? WRONG_PIN : ""}
      pin={pin}
      disabled={checking}
      onDigit={press}
      onDelete={() => {
        setFailed(false);
        setPin(pin.slice(0, -1));
      }}
    />
  );
}
