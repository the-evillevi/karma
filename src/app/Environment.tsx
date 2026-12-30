import type { ReactNode } from "react";
import { usePublishedHeight } from "./published-height.ts";

function PreviewNotice() {
  const measure = usePublishedHeight("--preview-notice-offset");
  return (
    <p
      ref={measure}
      className="sticky top-0 z-[55] border-b border-warning-border bg-warning px-4 py-1 text-center text-xs font-medium text-warning-foreground"
    >
      Prueba: estas ventas no son reales
    </p>
  );
}

type EnvironmentProps = { preview: boolean; children: ReactNode };

export function Environment({ preview, children }: EnvironmentProps) {
  return (
    <>
      {preview && <PreviewNotice />}
      {children}
    </>
  );
}
