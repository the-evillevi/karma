import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PIN_LENGTH, PinPad } from "../PinPad.tsx";
import { useSession } from "../context.tsx";
import { errorMessage } from "../errors.ts";
import { useToast } from "../toast.tsx";
import { ForgottenPin } from "./ForgottenPin.tsx";

const WRONG_PIN = "PIN incorrecto";

export function Login() {
  const { signIn } = useSession();
  const toast = useToast();
  const [pin, setPin] = useState("");
  const [problem, setProblem] = useState("");
  const [checking, setChecking] = useState(false);
  const [forgotten, setForgotten] = useState(false);

  function clearProblem() {
    if (problem === "") return;
    toast.clearError();
    setProblem("");
  }

  function reject(reason: string) {
    setPin("");
    setProblem(reason);
    toast.error(reason);
  }

  async function press(digit: string) {
    if (checking || pin.length >= PIN_LENGTH) return;
    const next = pin + digit;
    clearProblem();
    setPin(next);
    if (next.length < PIN_LENGTH) return;
    setChecking(true);
    try {
      if (!(await signIn(next))) reject(WRONG_PIN);
    } catch (error) {
      reject(errorMessage(error));
    } finally {
      setChecking(false);
    }
  }

  function openForgotten() {
    clearProblem();
    setPin("");
    setForgotten(true);
  }

  if (forgotten) return <ForgottenPin onCancel={() => setForgotten(false)} />;

  return (
    <PinPad
      title="Captura tu PIN para entrar"
      problem={problem}
      pin={pin}
      disabled={checking}
      onDigit={press}
      onDelete={() => {
        setProblem("");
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
