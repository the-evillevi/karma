import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pinDigest } from "../data/pin.ts";
import { App } from "./App.tsx";
import { currentRoute } from "./router.ts";
import { renderApp } from "./testing.tsx";
import { PILOT_USERS } from "./users.ts";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

async function typePin(pin: string) {
  for (const digit of pin) {
    await userEvent.click(screen.getByRole("button", { name: digit }));
  }
}

async function expectPinRejected() {
  const toast = await within(
    screen.getByRole("region", { name: "Avisos" }),
  ).findByRole("alert");
  expect(toast.textContent).toContain("PIN incorrecto");
  expect(toast.getAttribute("data-variant")).toBe("error");
  expect(
    within(screen.getByRole("main")).getByText("PIN incorrecto"),
  ).toBeDefined();
}

beforeEach(() => window.localStorage.clear());
afterEach(() => goTo(""));

describe("EVL-116 [A] Base de la app", () => {
  it("[A] La app abre en la estación de venta", async () => {
    await renderApp(<App />, { as: "barra" });
    expect(screen.getByRole("heading", { name: "Venta" })).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Venta" }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("[A] La navegación lleva a cuentas, cocina y ventas de hoy", async () => {
    await renderApp(<App />, { as: "barra" });
    const nav = screen.getByRole("navigation", { name: "Secciones" });
    expect(
      Array.from(nav.querySelectorAll("a")).map((link) => link.textContent),
    ).toEqual(["Venta", "Cuentas abiertas", "Cocina", "Ventas de hoy", "Menú"]);

    goTo("#/cocina");
    expect(screen.getByRole("heading", { name: "Cocina" })).toBeDefined();
    goTo("#/cuentas");
    expect(
      screen.getByRole("heading", { name: "Cuentas abiertas" }),
    ).toBeDefined();
    goTo("#/ventas");
    expect(
      screen.getByRole("heading", { name: "Ventas de hoy" }),
    ).toBeDefined();
    goTo("#/cocina");
    expect(
      screen.getByRole("link", { name: "Cocina" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(
      screen.getByRole("link", { name: "Venta" }).getAttribute("aria-current"),
    ).toBeNull();
  });

  it("[A] Una dirección desconocida vuelve a la estación de venta", () => {
    expect(currentRoute("#/no-existe")).toBe("/");
    expect(currentRoute("")).toBe("/");
    expect(currentRoute("#/ventas")).toBe("/ventas");
  });
});

describe("EVL-118 [B] Entrar con PIN", () => {
  it("[B] El PIN correcto abre la sesión de esa persona", async () => {
    await renderApp(<App />);
    expect(screen.queryByRole("navigation")).toBeNull();
    await typePin("2222");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
    const header = within(screen.getByRole("banner"));
    expect(header.getAllByText("Barra").length).toBeGreaterThan(0);
  });

  it("[B] Un PIN incorrecto no abre sesión", async () => {
    await renderApp(<App />);
    await typePin("9999");
    await expectPinRejected();
    expect(screen.queryByRole("heading", { name: "Venta" })).toBeNull();
    await typePin("1111");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });

  it("[B] Un usuario desactivado no entra", async () => {
    const users = PILOT_USERS.map((user) =>
      user.role === "mesero" ? { ...user, active: false } : user,
    );
    await renderApp(<App />, { users });
    await typePin("3333");
    await expectPinRejected();
    expect(screen.queryByRole("heading", { name: "Venta" })).toBeNull();
  });

  it("[B] Se puede entrar sin conexión", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error("offline: signing in must not use the network");
    };
    try {
      await renderApp(<App />);
      await typePin("1111");
      expect(
        await screen.findByRole("heading", { name: "Venta" }),
      ).toBeDefined();
      expect(
        within(screen.getByRole("banner")).getAllByText("Admin"),
      ).toHaveLength(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("[B] Cambiar de usuario conserva la orden en captura", async () => {
    await renderApp(<App />, { as: "mesero" });
    const coke = screen.getByRole("button", { name: /^Coca Cola/ });
    await userEvent.click(coke);
    await userEvent.click(coke);
    await userEvent.click(screen.getByRole("button", { name: "Salir" }));
    await typePin("2222");
    await screen.findByRole("heading", { name: "Venta" });
    expect(screen.getByLabelText("Cantidad de Coca Cola").textContent).toBe(
      "2",
    );
  });

  it("[B] Los PIN no se guardan legibles", async () => {
    const serialized = JSON.stringify(PILOT_USERS);
    for (const pin of ["1111", "2222", "3333"]) {
      expect(serialized).not.toContain(pin);
    }
    expect(PILOT_USERS.map((user) => user.pinDigest)).toEqual(
      await Promise.all(["1111", "2222", "3333"].map(pinDigest)),
    );
    expect(await pinDigest("2222")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("EVL-194 [A] PIN incorrecto también como aviso", () => {
  it("[A] Un PIN incorrecto también avisa con un toast rojo", async () => {
    await renderApp(<App />);
    await typePin("9999");

    const besideKeypad = within(screen.getByRole("main")).getByText(
      "PIN incorrecto",
    );
    expect(besideKeypad.closest('[role="alert"]')).toBeNull();
    const toast = await within(
      screen.getByRole("region", { name: "Avisos" }),
    ).findByRole("alert");
    expect(toast.textContent).toContain("PIN incorrecto");
    expect(toast.getAttribute("data-variant")).toBe("error");
    expect(screen.getAllByRole("alert")).toEqual([toast]);
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("[A] Entrar con el PIN correcto no arrastra el aviso de PIN incorrecto", async () => {
    await renderApp(<App />);
    await typePin("9999");
    const avisos = screen.getByRole("region", { name: "Avisos" });
    await within(avisos).findByRole("alert");
    await typePin("1111");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
    expect(within(avisos).queryByRole("alert")).toBeNull();
  });
});
