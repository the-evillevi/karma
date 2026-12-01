import { createContext, useContext, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider as ToastRegion,
  ToastViewport,
} from "@/components/ui/toast";
import type { ToastVariant } from "@/components/ui/toast";

type Notice = { id: number; variant: ToastVariant; message: string };

export type Notify = {
  success: (message: string) => void;
  error: (message: string) => void;
};

const DURATIONS: Record<ToastVariant, number> = {
  success: 4200,
  error: 8000,
};

const ignore = () => {};
const ToastContext = createContext<Notify>({ success: ignore, error: ignore });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const nextId = useRef(0);
  const notify = useMemo<Notify>(() => {
    const show = (variant: ToastVariant) => (message: string) => {
      nextId.current += 1;
      setNotice({ id: nextId.current, variant, message });
    };
    return { success: show("success"), error: show("error") };
  }, []);

  return (
    <ToastContext.Provider value={notify}>
      <ToastRegion label="Avisos" swipeDirection="right">
        {children}
        {notice && (
          <Toast
            key={notice.id}
            variant={notice.variant}
            duration={DURATIONS[notice.variant]}
            onOpenChange={(open) => {
              if (!open)
                setNotice((current) =>
                  current?.id === notice.id ? null : current,
                );
            }}
          >
            <ToastDescription>{notice.message}</ToastDescription>
            <ToastClose aria-label="Cerrar aviso" />
          </Toast>
        )}
        <ToastViewport label="Avisos" />
      </ToastRegion>
    </ToastContext.Provider>
  );
}

export function useToast(): Notify {
  return useContext(ToastContext);
}
