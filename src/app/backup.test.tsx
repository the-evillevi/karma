import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeServer } from "../data/fake-server.ts";
import { createMemoryStorage } from "../data/pos-store.ts";
import type { PosStore } from "../data/pos-store.ts";
import { closedSales } from "../domain/checkout.ts";
import { paidAccounts } from "../domain/testing.ts";
import { App } from "./App.tsx";
import {
  CAFE_USERS,
  carlos,
  fakeConnection,
  renderApp,
  typePin,
  usersBatch,
} from "./testing.tsx";

const NOTICE = "Inicia sesión para respaldar tus ventas";

function deviceWithSales() {
  return createMemoryStorage([usersBatch(CAFE_USERS), ...paidAccounts(5)]);
}

function pendingSales(store: PosStore): number {
  return store
    .pendingBatches()
    .flatMap(({ events }) => events)
    .filter(({ type }) => type === "sale-closed").length;
}

async function signInWith(email: string) {
  await userEvent.type(screen.getByLabelText("Correo"), email);
  await userEvent.type(screen.getByLabelText("Contraseña"), "secreta");
  await userEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
}

async function sellCoke() {
  await userEvent.click(
    within(screen.getByRole("region", { name: "Menú" })).getByRole("button", {
      name: /^Coca Cola/,
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: /^Cobrar · / }));
  const dialog = await screen.findByRole("dialog", { name: /^Cobrar/ });
  await userEvent.type(
    within(dialog).getByLabelText("Efectivo recibido"),
    "100",
  );
  await userEvent.click(
    within(dialog).getByRole("button", { name: "Registrar pago" }),
  );
  await screen.findByRole("dialog", { name: /cobrada/ });
}

describe("EVL-208 [A] Sesión del dispositivo", () => {
  it("[A] La sesión permanece al reabrir Karma", async () => {
    const authenticate = vi.fn(async () => carlos);
    await renderApp(<App />, {
      storage: deviceWithSales(),
      users: CAFE_USERS,
      business: fakeConnection({ authenticate }),
    });
    await typePin("1111");
    await screen.findByRole("heading", { name: "Venta" });
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(authenticate).not.toHaveBeenCalled();
  });

  it("[A] Un dispositivo ya autorizado inicia sesión una vez más", async () => {
    const business = fakeConnection({ kept: null });
    const { store } = await renderApp(<App />, {
      storage: deviceWithSales(),
      users: CAFE_USERS,
      business,
    });
    await typePin("1111");
    expect(await screen.findByText(NOTICE)).toBeDefined();
    expect(pendingSales(store)).toBe(5);
    await sellCoke();
    expect(closedSales(store.getState())).toHaveLength(6);
    expect(pendingSales(store)).toBe(6);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(
      screen.getByRole("button", { name: "Iniciar sesión" }),
    );
    await signInWith(carlos.email);
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(await business.accountId()).toBe(carlos.accountId);
  });

  it("[A] Sin sesión válida se sigue vendiendo", async () => {
    const business = fakeConnection();
    const { store } = await renderApp(<App />, {
      storage: deviceWithSales(),
      users: CAFE_USERS,
      business,
    });
    business.closeSession();
    await typePin("2222");
    await screen.findByRole("heading", { name: "Venta" });
    expect(screen.queryByText(NOTICE)).toBeNull();
    await sellCoke();
    expect(pendingSales(store)).toBe(6);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: "Salir" }));
    await typePin("1111");
    expect(await screen.findByText(NOTICE)).toBeDefined();
  });

  it("[A] Otra cuenta no puede conectar este dispositivo", async () => {
    const other = { accountId: "otro-negocio", email: "otra@ejemplo.com" };
    const business = fakeConnection({
      authenticate: async () => other,
      kept: null,
    });
    const server = fakeServer();
    const { store } = await renderApp(<App />, {
      storage: deviceWithSales(),
      users: CAFE_USERS,
      business,
      server,
    });
    const before = store.pendingBatches();
    await typePin("1111");
    await userEvent.click(
      await screen.findByRole("button", { name: "Iniciar sesión" }),
    );
    await signInWith(other.email);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Esa no es la cuenta de este dispositivo.",
    );
    expect(business.isConnected()).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(await screen.findByText(NOTICE)).toBeDefined();
    expect(store.pendingBatches()).toEqual(before);
    expect(server.pushed).toEqual([]);
    expect(server.devices).toEqual([]);
  });

  it("keeps the session of a new device and of a changed PIN", async () => {
    const newDevice = fakeConnection({ kept: null });
    const { unmount } = await renderApp(<App />, {
      users: [],
      business: newDevice,
    });
    await signInWith(carlos.email);
    await screen.findByRole("heading", { name: "Crea tu PIN de Admin" });
    await typePin("7391");
    await screen.findByRole("heading", { name: "Repite tu PIN" });
    await typePin("7391");
    await screen.findByRole("heading", { name: "Venta" });
    expect(await newDevice.accountId()).toBe(carlos.accountId);
    expect(screen.queryByText(NOTICE)).toBeNull();
    unmount();

    const forgotten = fakeConnection({ kept: null });
    await renderApp(<App />, { users: CAFE_USERS, business: forgotten });
    await userEvent.click(
      screen.getByRole("button", { name: "Olvidé mi PIN de Admin" }),
    );
    await signInWith(carlos.email);
    await screen.findByRole("heading", { name: "Crea tu PIN nuevo de Admin" });
    await typePin("8264");
    await screen.findByRole("heading", { name: "Repite tu PIN" });
    await typePin("8264");
    await screen.findByRole("heading", { name: "Venta" });
    expect(await forgotten.accountId()).toBe(carlos.accountId);
  });

  it("does not wait for the registration to let the Admin in", async () => {
    const server = {
      ...fakeServer(),
      registerDevice: () => new Promise<string>(() => {}),
    };
    const newDevice = await renderApp(<App />, {
      users: [],
      business: fakeConnection({ kept: null }),
      server,
    });
    await signInWith(carlos.email);
    await screen.findByRole("heading", { name: "Crea tu PIN de Admin" });
    await typePin("7391");
    await screen.findByRole("heading", { name: "Repite tu PIN" });
    await typePin("7391");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
    newDevice.unmount();

    await renderApp(<App />, {
      users: CAFE_USERS,
      business: fakeConnection({ kept: null }),
      server,
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Olvidé mi PIN de Admin" }),
    );
    await signInWith(carlos.email);
    await screen.findByRole("heading", { name: "Crea tu PIN nuevo de Admin" });
    await typePin("8264");
    await screen.findByRole("heading", { name: "Repite tu PIN" });
    await typePin("8264");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });
});
