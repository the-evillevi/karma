import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PosStore, createMemoryStorage } from "../data/pos-store.ts";
import type { JournalStorage } from "../data/pos-store.ts";
import { sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import type { CommandBatch, PosState } from "../domain/journal.ts";
import {
  amareto,
  brownie,
  latte,
  linesOf,
  mesa,
  meta,
  mostrador,
  sofi,
} from "../domain/testing.ts";
import { App } from "./App.tsx";
import { loadDraft } from "./draft.ts";
import { renderApp } from "./testing.tsx";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

beforeEach(() => window.localStorage.clear());
afterEach(() => goTo(""));

const click = (element: HTMLElement) => userEvent.click(element);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const dialog = async () => within(await screen.findByRole("dialog"));
const orders = (store: PosStore) => store.getState().orders;

async function storageWith(
  ...steps: ((state: PosState) => CommandBatch)[]
): Promise<JournalStorage> {
  const storage = createMemoryStorage();
  const store = await PosStore.open(storage);
  for (const step of steps) await store.commit(step(store.getState()));
  store.close();
  return storage;
}

const mesa3Lines = () => linesOf([latte, 1, [amareto]], [brownie]);

const saved = (state: PosState) =>
  saveOrder(state, meta("save", sofi), {
    orderId: "o-1",
    header: mesa(3),
    lines: mesa3Lines(),
  });

const sent = (state: PosState) =>
  sendComanda(state, meta("send", sofi, "10:05"), {
    orderId: "o-1",
    comandaId: "c-1",
  });

async function openAccount() {
  goTo("#/cuentas");
  await click(button("Abrir"));
  await screen.findByRole("heading", { name: "Cuenta A-0001" });
}

describe("EVL-125 [A] Cancelar una cuenta en pantalla", () => {
  it("[A] Admin cancela una cuenta abierta con motivo", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved, sent),
    });
    goTo("#/cuentas");
    await click(button("Cancelar A-0001"));
    const form = await dialog();
    expect(form.getByText("Cancelar cuenta A-0001")).toBeDefined();
    expect(form.getByText(/Mesa 3 · \$113\.00/)).toBeDefined();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));

    await screen.findByText("Cuenta A-0001 cancelada");
    expect(screen.getByText("No hay cuentas abiertas")).toBeDefined();
    expect(orders(store)["o-1"].cancellation).toMatchObject({
      reason: "El cliente se fue",
      by: { name: "Admin", role: "admin" },
    });
  });

  it("[A] Cancelar la cuenta cancela sus comandas pendientes en cocina", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved, sent),
    });
    await openAccount();
    await click(button("Cancelar cuenta"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));
    await screen.findByText("Cuenta A-0001 cancelada");
    expect(loadDraft()).toMatchObject({ orderId: null, lines: [] });

    goTo("#/cocina");
    const comanda = within(
      screen.getByRole("listitem", { name: "Comanda A-0001" }),
    );
    expect(comanda.getByText("Cancelada")).toBeDefined();
    expect(comanda.getByText("Latte")).toBeDefined();
    expect(comanda.queryByRole("button")).toBeNull();
    expect(screen.getByText("0 comandas pendientes")).toBeDefined();
  });

  it("[A] Sin motivo no se cancela", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    goTo("#/cuentas");
    await click(button("Cancelar A-0001"));
    const form = await dialog();
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));
    expect((await form.findByRole("alert")).textContent).toBe(
      "Escribe el motivo.",
    );
    expect(orders(store)["o-1"].status).toBe("open");
  });

  it.each(["barra", "mesero"] as const)(
    "[A] Barra y Mesero no cancelan: %s",
    async (role) => {
      await renderApp(<App />, { as: role, storage: await storageWith(saved) });
      goTo("#/cuentas");
      expect(screen.queryByRole("button", { name: /^Cancelar/ })).toBeNull();
      await openAccount();
      expect(screen.queryByRole("button", { name: /^Cancelar/ })).toBeNull();
    },
  );

  it("[A] Cerrar el diálogo no cambia nada", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    goTo("#/cuentas");
    const before = store.getState();
    for (const close of [
      async () => click(button("Volver")),
      async () => userEvent.keyboard("{Escape}"),
    ]) {
      await click(button("Cancelar A-0001"));
      const form = await dialog();
      await userEvent.type(form.getByLabelText("Motivo"), "Me equivoqué");
      await close();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(document.activeElement).toBe(button("Cancelar A-0001"));
    }
    expect(store.getState()).toBe(before);
    expect(orders(store)["o-1"].lines).toEqual(mesa3Lines());
  });

  it("cancelling from Cuentas also empties the station when it had that account open", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    await openAccount();
    goTo("#/cuentas");
    await click(button("Cancelar A-0001"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));
    await screen.findByText("Cuenta A-0001 cancelada");
    expect(loadDraft()).toMatchObject({ orderId: null, lines: [] });
  });

  it("offers no cancellation for an order that was never saved", async () => {
    await renderApp(<App />, { as: "admin" });
    await click(button(/^Coca Cola/));
    expect(screen.queryByRole("button", { name: /^Cancelar/ })).toBeNull();
  });
});

describe("EVL-125 [B] Cancelar partidas en pantalla", () => {
  const twoLattes = (state: PosState) =>
    saveOrder(state, meta("save", sofi), {
      orderId: "o-1",
      header: mostrador,
      lines: linesOf([latte, 2]),
    });

  it("[B] Admin quita una partida ya enviada a cocina", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(twoLattes, sent),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    const form = await dialog();
    expect(form.getByLabelText("Cantidad a cancelar").textContent).toBe("1");
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));

    await screen.findByText("1 × Latte cancelado de A-0001");
    expect(screen.getAllByTestId("order-total")[0].textContent).toBe("$65.00");
    expect(screen.getByLabelText("Cantidad de Latte").textContent).toBe("1");
    expect(screen.queryByTestId("account-changed")).toBeNull();
    expect(orders(store)["o-1"].cancelledLines).toMatchObject([
      { reason: "Pedido por error", by: { name: "Admin" } },
    ]);
  });

  it("keeps products captured but not saved when a sent one is cancelled", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(twoLattes, sent),
    });
    await openAccount();
    await click(button(/^Coca Cola/));
    await click(button("Cancelar Latte"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    await screen.findByText("1 × Latte cancelado de A-0001");
    expect(screen.getAllByTestId("order-total")[0].textContent).toBe("$90.00");
    await click(button("Guardar cuenta"));
    await screen.findByText("Cuenta guardada · Mostrador");
    expect(
      orders(store)["o-1"].lines.map((line) => [line.name, line.quantity]),
    ).toEqual([
      ["Latte", 1],
      ["Coca Cola", 1],
    ]);
  });

  it("only lets the sent quantity be cancelled and explains the last line", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(twoLattes, sent),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    const form = await dialog();
    const more = form.getByRole("button", { name: "Cancelar uno más" });
    await click(more);
    expect(more).toHaveProperty("disabled", true);
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 2 × Latte" }));
    expect((await form.findByRole("alert")).textContent).toBe(
      "La cuenta no puede quedar vacía. Cancela la cuenta completa.",
    );
    expect(orders(store)["o-1"].lines[0].quantity).toBe(2);
  });

  it("[B] Cocina se entera de la cancelación", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(twoLattes, sent),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    await screen.findByText("1 × Latte cancelado de A-0001");
    goTo("#/cocina");
    const comanda = within(
      screen.getByRole("listitem", { name: "Comanda A-0001" }),
    );
    expect(comanda.getByText("1×")).toBeDefined();
    expect(comanda.getByText("1 cancelado")).toBeDefined();
    expect(comanda.getByRole("button", { name: "Empezar" })).toBeDefined();
  });
});
