import { StrictMode } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import { App } from "./App.tsx";
import { businessSignIn, isPreview, openBrowserStore } from "./boot.ts";
import { AppProvider } from "./context.tsx";
import { Environment } from "./Environment.tsx";
import { ToastProvider } from "./toast.tsx";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");
const root = createRoot(container);

function show(screen: ReactNode) {
  root.render(<Environment preview={isPreview}>{screen}</Environment>);
}

function Notice({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="flex min-h-app flex-col items-center justify-center gap-2 bg-background p-6 text-center text-foreground">
      <p className="font-display text-4xl leading-none">Karma</p>
      <h1 className="text-base font-medium">{title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{detail}</p>
    </main>
  );
}

show(
  <Notice
    title="Cargando estación"
    detail="Abriendo los datos guardados en este dispositivo."
  />,
);

openBrowserStore().then(
  (store) =>
    show(
      <StrictMode>
        <AppProvider store={store} authenticate={businessSignIn()}>
          <ToastProvider>
            <App />
          </ToastProvider>
        </AppProvider>
      </StrictMode>,
    ),
  (error: unknown) => {
    console.error(error);
    show(
      <Notice
        title="No se pudieron abrir los datos de este dispositivo"
        detail="No se puede vender sin guardar. Cierra otras ventanas de Karma y recarga; si continúa, avisa al administrador."
      />,
    );
  },
);
