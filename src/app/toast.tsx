import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider as ToastRegion,
  ToastViewport,
} from "@/components/ui/toast";
import type { ToastVariant } from "@/components/ui/toast";

type Notice = { id: number; message: string };
type Notices = Record<ToastVariant, Notice | null>;

export type Notify = {
  success: (message: string) => void;
  error: (message: string) => void;
  clearError: () => void;
};

const DURATIONS: Record<ToastVariant, number> = {
  success: 4200,
  error: 8000,
};

const SHOWN_FIRST: ToastVariant[] = ["error", "success"];

const ignore = () => {};
const ToastContext = createContext<Notify>({
  success: ignore,
  error: ignore,
  clearError: ignore,
});
const HostContext = createContext<(host: HTMLElement | null) => void>(ignore);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notices>({
    error: null,
    success: null,
  });
  const [host, setHost] = useState<HTMLElement | null>(null);
  const nextId = useRef(0);
  const notify = useMemo<Notify>(() => {
    const show = (variant: ToastVariant) => (message: string) => {
      nextId.current += 1;
      const notice = { id: nextId.current, message };
      setNotices((current) => ({ ...current, [variant]: notice }));
    };
    const clearError = () =>
      setNotices((current) =>
        current.error ? { ...current, error: null } : current,
      );
    return { success: show("success"), error: show("error"), clearError };
  }, []);

  function dismiss(variant: ToastVariant, id: number) {
    setNotices((current) =>
      current[variant]?.id === id ? { ...current, [variant]: null } : current,
    );
  }

  const viewport = <ToastViewport label="Avisos" />;

  return (
    <ToastContext.Provider value={notify}>
      <HostContext.Provider value={setHost}>
        <ToastRegion label="Avisos" swipeDirection="right">
          {children}
          {SHOWN_FIRST.map((variant) => {
            const notice = notices[variant];
            if (!notice) return null;
            return (
              <Toast
                key={notice.id}
                variant={variant}
                duration={DURATIONS[variant]}
                onOpenChange={(open) => {
                  if (!open) dismiss(variant, notice.id);
                }}
              >
                <ToastDescription>{notice.message}</ToastDescription>
                <ToastClose aria-label="Cerrar aviso" />
              </Toast>
            );
          })}
          {host ? createPortal(viewport, host) : viewport}
        </ToastRegion>
      </HostContext.Provider>
    </ToastContext.Provider>
  );
}

export function ToastHost() {
  const setHost = useContext(HostContext);
  const attach = useCallback(
    (node: HTMLDivElement | null) => setHost(node),
    [setHost],
  );
  return <div ref={attach} className="contents" />;
}

export function useToast(): Notify {
  return useContext(ToastContext);
}
