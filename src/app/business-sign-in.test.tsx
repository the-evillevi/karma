import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSignInError } from "../data/business-account.ts";
import type { SignInFailure } from "../data/business-account.ts";
import { createMemoryStorage } from "../data/pos-store.ts";
import { saveOrder } from "../domain/commands.ts";
import { emptyState } from "../domain/journal.ts";
import { americano, linesOf, luis, mesa, meta } from "../domain/testing.ts";
import { App } from "./App.tsx";
import { carlos, renderApp, testAccount, typePin } from "./testing.tsx";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

afterEach(() => goTo(""));

async function signInWith(email: string, password: string) {
  await userEvent.type(screen.getByLabelText("Correo"), email);
  await userEvent.type(screen.getByLabelText("Contraseña"), password);
  await userEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
}

describe("EVL-118 [D] Cuenta del negocio", () => {
  it("[D] Un dispositivo nuevo pide iniciar sesión con correo", async () => {
    await renderApp(<App />, { users: [], account: testAccount(null) });
    expect(
      screen.getByRole("heading", { name: "Iniciar sesión" }),
    ).toBeDefined();
    expect(screen.getByLabelText("Correo")).toBeDefined();
    expect(screen.getByLabelText("Contraseña")).toBeDefined();
    expect(screen.queryByText("Captura tu PIN para entrar")).toBeNull();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Iniciar sesión"]);
    expect(document.body.textContent).not.toMatch(
      /Crear cuenta|Google|Microsoft|Apple/,
    );
  });

  it("[D] En su primer inicio de sesión el Admin define su PIN", async () => {
    const authenticate = vi.fn(async () => carlos);
    const { storage } = await renderApp(<App />, {
      users: [],
      account: testAccount(null, authenticate),
    });
    await signInWith(" carlos@ejemplo.com ", "una clave ");
    expect(authenticate).toHaveBeenCalledWith(
      "carlos@ejemplo.com",
      "una clave ",
    );
    await screen.findByRole("heading", { name: "Crea tu PIN de Admin" });
    await typePin("7391");
    await screen.findByRole("heading", { name: "Repite tu PIN" });
    await typePin("7391");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Usuarios" })).toBeDefined();
    const saved = await storage.load();
    expect(saved).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain('"7391"');

    await userEvent.click(screen.getByRole("button", { name: "Salir" }));
    await typePin("7391");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });

  it("[D] Los PIN no coinciden", async () => {
    const { storage } = await renderApp(<App />, { users: [] });
    await typePin("7391");
    await screen.findByRole("heading", { name: "Repite tu PIN" });
    await typePin("7392");
    expect(
      await within(screen.getByRole("main")).findByText("Los PIN no coinciden"),
    ).toBeDefined();
    expect(
      screen.getByRole("heading", { name: "Crea tu PIN de Admin" }),
    ).toBeDefined();
    expect(await storage.load()).toEqual([]);
  });

  it("[D] Un dispositivo autorizado entra con PIN sin conexión", async () => {
    const authenticate = vi.fn(async () => {
      throw new AccountSignInError("offline");
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error("offline: entering with a PIN must not use the network");
    };
    try {
      await renderApp(<App />, { account: testAccount(carlos, authenticate) });
      await typePin("3333");
      expect(
        await screen.findByRole("heading", { name: "Venta" }),
      ).toBeDefined();
      expect(authenticate).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it.each<[SignInFailure, string]>([
    ["wrong-credentials", "Correo o contraseña incorrectos."],
    [
      "offline",
      "Sin conexión. Para autorizar este dispositivo necesitas internet.",
    ],
    ["not-configured", "Falta conectar Karma con Supabase. Avisa a soporte."],
    [
      "unavailable",
      "No se pudo iniciar sesión. Intenta de nuevo en un momento.",
    ],
  ])(
    "[D] Iniciar sesión explica por qué falló: %s",
    async (reason, message) => {
      await renderApp(<App />, {
        users: [],
        account: testAccount(null, async () => {
          throw new AccountSignInError(reason);
        }),
      });
      await signInWith("carlos@ejemplo.com", "mala");
      expect((await screen.findByRole("alert")).textContent).toBe(message);
      expect(
        screen.getByRole("button", { name: "Iniciar sesión" }),
      ).toHaveProperty("disabled", false);
      expect(screen.getByLabelText("Correo")).toHaveProperty(
        "value",
        "carlos@ejemplo.com",
      );
    },
  );

  it("[D] Las cuentas ya guardadas siguen ahí después de autorizar el dispositivo", async () => {
    const storage = createMemoryStorage([
      saveOrder(emptyState(), meta("guardar", luis), {
        orderId: "o1",
        header: mesa(3),
        lines: linesOf([americano]),
      }),
    ]);
    await renderApp(<App />, {
      users: [],
      storage,
      account: testAccount(null),
    });
    await signInWith("carlos@ejemplo.com", "secreta");
    await screen.findByRole("heading", { name: "Crea tu PIN de Admin" });
    await typePin("7391");
    await screen.findByRole("heading", { name: "Repite tu PIN" });
    await typePin("7391");
    await screen.findByRole("heading", { name: "Venta" });
    goTo("#/cuentas");
    expect(screen.getByText(/A-0001/)).toBeDefined();
  });
});
