import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSignInError } from "../data/business-account.ts";
import type { Account, SignInFailure } from "../data/business-account.ts";
import { createMemoryStorage } from "../data/pos-store.ts";
import { saveOrder } from "../domain/commands.ts";
import { closeSale } from "../domain/checkout.ts";
import { emptyState, replay } from "../domain/journal.ts";
import type { Actor } from "../domain/journal.ts";
import { formatMXN } from "../domain/money.ts";
import { orderTotals } from "../domain/order.ts";
import { americano, linesOf, mesa, meta } from "../domain/testing.ts";
import { App } from "./App.tsx";
import { localIso } from "./clock.ts";
import {
  CAFE_USERS,
  carlos,
  renderApp,
  typePin,
  usersBatch,
} from "./testing.tsx";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

afterEach(() => {
  goTo("");
  window.localStorage.clear();
});

async function signInWith(email: string, password: string) {
  await userEvent.type(screen.getByLabelText("Correo"), email);
  await userEvent.type(screen.getByLabelText("Contraseña"), password);
  await userEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
}

async function chooseTwice(title: string, pin: string) {
  await screen.findByRole("heading", { name: title });
  await typePin(pin);
  await screen.findByRole("heading", { name: "Repite tu PIN" });
  await typePin(pin);
}

const NEW_PIN = "Crea tu PIN nuevo de Admin";

describe("EVL-118 [D] Cuenta del negocio", () => {
  it("[D] Un dispositivo nuevo pide iniciar sesión con correo", async () => {
    await renderApp(<App />, { users: [] });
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
      authenticate,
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
    expect(
      saved.flatMap(({ events }) => events.map(({ type }) => type)),
    ).toEqual(["user-created", "device-registered"]);
    expect(JSON.stringify(saved)).not.toContain('"7391"');

    await userEvent.click(screen.getByRole("button", { name: "Salir" }));
    await typePin("7391");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });

  it("[D] Los PIN no coinciden", async () => {
    const { storage } = await renderApp(<App />, { users: [] });
    await signInWith("carlos@ejemplo.com", "secreta");
    await screen.findByRole("heading", { name: "Crea tu PIN de Admin" });
    await typePin("7391");
    const repeat = await screen.findByRole("heading", {
      name: "Repite tu PIN",
    });
    expect(repeat.closest("[aria-live='polite']")).not.toBeNull();
    await typePin("7392");
    expect(
      await within(screen.getByRole("main")).findByText("Los PIN no coinciden"),
    ).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain(
      "Los PIN no coinciden",
    );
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
      await renderApp(<App />, { authenticate });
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
    ["offline", "Sin conexión. Para iniciar sesión necesitas internet."],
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
        authenticate: async () => {
          throw new AccountSignInError(reason);
        },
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
    const barra: Actor = { userId: "u-barra", name: "Barra", role: "barra" };
    const today = (commandId: string) => ({
      ...meta(commandId, barra),
      at: localIso(),
    });
    const saved = saveOrder(emptyState(), today("guardar"), {
      orderId: "o1",
      header: mesa(3),
      lines: linesOf([americano]),
    });
    const quick = saveOrder(replay([saved]), today("rapida"), {
      orderId: "o2",
      header: mesa(4),
      lines: linesOf([americano, 2]),
    });
    const sold = closeSale(
      replay([saved, quick]),
      today("cobrar"),
      {
        orderId: "o2",
        tipCents: 0,
        payment: { method: "cash", receivedCents: 100000 },
      },
      1600,
    );
    const storage = createMemoryStorage([saved, quick, sold]);
    await renderApp(<App />, { users: [], storage });
    await signInWith("carlos@ejemplo.com", "secreta");
    await chooseTwice("Crea tu PIN de Admin", "7391");
    await screen.findByRole("heading", { name: "Venta" });
    goTo("#/cuentas");
    expect(screen.getByText(/A-0001/)).toBeDefined();
    goTo("#/ventas");
    const sale = screen.getByRole("listitem", { name: "Venta A-0002" });
    expect(sale.textContent).toContain("Barra");
    expect(sale.textContent).toContain(
      formatMXN(orderTotals(linesOf([americano, 2]), 1600).totalCents),
    );
  });

  it("[D] Sólo quien inicia sesión define el primer PIN", async () => {
    const storage = createMemoryStorage();
    const abandoned = await renderApp(<App />, { users: [], storage });
    await signInWith("carlos@ejemplo.com", "secreta");
    await screen.findByRole("heading", { name: "Crea tu PIN de Admin" });
    abandoned.unmount();
    await renderApp(<App />, { users: [], storage });
    expect(
      screen.getByRole("heading", { name: "Iniciar sesión" }),
    ).toBeDefined();
    expect(screen.queryByText("Crea tu PIN de Admin")).toBeNull();
  });

  it("[D] Una respuesta tardía de otra cuenta no cambia la del dispositivo", async () => {
    const other = { accountId: "otro-negocio", email: "otra@ejemplo.com" };
    let answerLate!: (account: Account) => void;
    const authenticate = vi
      .fn(async (): Promise<Account> => carlos)
      .mockImplementationOnce(
        () => new Promise<Account>((resolve) => (answerLate = resolve)),
      );
    const { store } = await renderApp(<App />, { users: [], authenticate });
    await signInWith("otra@ejemplo.com", "secreta");
    await act(() => store.commit(usersBatch(CAFE_USERS)));
    await act(async () => answerLate(other));
    await userEvent.click(
      await screen.findByRole("button", { name: "Olvidé mi PIN de Admin" }),
    );
    await signInWith("carlos@ejemplo.com", "secreta");
    expect(
      await screen.findByRole("heading", {
        name: "Crea tu PIN nuevo de Admin",
      }),
    ).toBeDefined();
  });
});

describe("EVL-118 [D] PIN de Admin olvidado", () => {
  async function forgetPin(
    authenticate = async (): Promise<Account> => carlos,
  ) {
    const app = await renderApp(<App />, {
      users: CAFE_USERS,
      authenticate,
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Olvidé mi PIN de Admin" }),
    );
    return app;
  }

  it("[D] El Admin que olvidó su PIN lo cambia con la cuenta del negocio", async () => {
    await forgetPin();
    await signInWith("carlos@ejemplo.com", "secreta");
    await chooseTwice(NEW_PIN, "8264");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Usuarios" })).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Salir" }));
    await typePin("1111");
    expect(
      await within(screen.getByRole("main")).findByText("PIN incorrecto"),
    ).toBeDefined();
    await typePin("8264");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });

  it.each<[SignInFailure, string]>([
    ["wrong-credentials", "Correo o contraseña incorrectos."],
    ["offline", "Sin conexión. Para iniciar sesión necesitas internet."],
  ])(
    "[D] Cambiar el PIN exige la cuenta de este dispositivo: %s",
    async (reason, message) => {
      const { storage } = await forgetPin(async () => {
        throw new AccountSignInError(reason);
      });
      const before = await storage.load();
      await signInWith("carlos@ejemplo.com", "mala");
      expect((await screen.findByRole("alert")).textContent).toBe(message);
      expect(screen.queryByText("Crea tu PIN nuevo de Admin")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
      expect(await storage.load()).toEqual(before);
      await typePin("1111");
      expect(
        await screen.findByRole("heading", { name: "Venta" }),
      ).toBeDefined();
    },
  );

  it("[D] Cambiar el PIN exige la cuenta de este dispositivo: other-account", async () => {
    await forgetPin(async () => ({
      accountId: "otro-negocio",
      email: "otra@ejemplo.com",
    }));
    await signInWith("otra@ejemplo.com", "secreta");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Esa no es la cuenta de este dispositivo.",
    );
    expect(screen.queryByText("Crea tu PIN nuevo de Admin")).toBeNull();
  });

  it("[D] El PIN nuevo no puede ser el de otra persona", async () => {
    await forgetPin();
    await signInWith("carlos@ejemplo.com", "secreta");
    await chooseTwice(NEW_PIN, "2222");
    expect(
      await within(screen.getByRole("main")).findByText(
        "Ese PIN ya está en uso.",
      ),
    ).toBeDefined();
    await chooseTwice(NEW_PIN, "8264");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });

  it("[D] El Admin puede arrepentirse antes de elegir su PIN nuevo", async () => {
    await forgetPin();
    await signInWith("carlos@ejemplo.com", "secreta");
    await screen.findByRole("heading", { name: NEW_PIN });
    await typePin("82");
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await typePin("1111");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });
});
