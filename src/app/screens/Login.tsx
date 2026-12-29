import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PIN_LENGTH, PinPad } from "../PinPad.tsx";
import { useSession } from "../context.tsx";
import { useToast } from "../toast.tsx";
import { ForgottenPin } from "./ForgottenPin.tsx";

const WRONG_PIN = "PIN incorrecto";

export function Login() {
  const { signIn } = useSession();
  const toast = useToast();
  const [pin, setPin] = useState("");
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [forgotten, setForgotten] = useState(false);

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

  function openForgotten() {
    if (failed) toast.clearError();
    setFailed(false);
    setPin("");
    setForgotten(true);
  }

  if (forgotten) return <ForgottenPin onCancel={() => setForgotten(false)} />;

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
    >
      <Button
        variant="ghost"
        className="min-h-11"
        disabled={checking}
        onClick={openForgotten}
      >
        Olvidé mi PIN de Admin
      </Button>
    </PinPad>
  );
}
