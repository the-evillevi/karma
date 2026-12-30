import { act, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "./App.tsx";
import { Environment } from "./Environment.tsx";
import { routesFor } from "./router.ts";
import { renderApp } from "./testing.tsx";

const NOTICE = "Prueba: estas ventas no son reales";

function goTo(path: string) {
  act(() => {
    window.location.hash = `#${path}`;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

afterEach(() => goTo("/"));

function karma(preview: boolean) {
  return (
    <Environment preview={preview}>
      <App />
    </Environment>
  );
}

describe("EVL-193 Entornos de prueba y producción", () => {
  it("La vista previa se distingue de la app real", async () => {
    const newDevice = await renderApp(karma(true), { users: [] });
    screen.getByRole("heading", { name: "Iniciar sesión" });
    expect(screen.getByText(NOTICE)).toBeDefined();
    newDevice.unmount();

    const signedOut = await renderApp(karma(true));
    screen.getByText("Captura tu PIN para entrar");
    expect(screen.getByText(NOTICE)).toBeDefined();
    signedOut.unmount();

    await renderApp(karma(true), { as: "admin" });
    for (const { path } of routesFor("admin")) {
      goTo(path);
      expect(screen.getByText(NOTICE)).toBeDefined();
    }
  });

  it("does not show the notice in the published app", async () => {
    await renderApp(karma(false), { as: "admin" });
    for (const { path } of routesFor("admin")) {
      goTo(path);
      expect(screen.queryByText(NOTICE)).toBeNull();
    }
  });
});
