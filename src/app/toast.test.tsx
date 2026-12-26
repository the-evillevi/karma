import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.tsx";
import { renderApp } from "./testing.tsx";
import { PosStore, createMemoryStorage } from "../data/pos-store.ts";
import type { JournalStorage } from "../data/pos-store.ts";
import { advancePreparation, sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import {
  americano,
  linesOf,
  luis,
  mesa,
  meta,
  mostrador,
} from "../domain/testing.ts";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  goTo("");
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });

function panel() {
  return within(screen.getByRole("complementary"));
}

function avisos() {
  return screen.getByRole("region", { name: "Avisos" });
}

async function successToast(message: string) {
  const toast = await within(avisos()).findByRole("status");
  expect(toast.textContent).toContain(message);
  expect(toast.getAttribute("data-variant")).toBe("success");
  return toast;
}

async function errorToast(message: string) {
  const toast = await within(avisos()).findByRole("alert");
  expect(toast.textContent).toContain(message);
  expect(toast.getAttribute("data-variant")).toBe("error");
  return toast;
}

function isTheAccountsPersistentState(element: Element): boolean {
  return element.getAttribute("data-testid") === "account-changed";
}

function noticesOutsideTheToastBesidesTheAccountsState(): Element[] {
  const region = avisos();
  return Array.from(
    document.querySelectorAll('[role="alert"], [role="status"]'),
  ).filter(
    (element) =>
      !region.contains(element) &&
      !element.closest('[role="dialog"]') &&
      !isTheAccountsPersistentState(element) &&
      (element.getAttribute("role") === "alert" ||
        ((element.textContent ?? "").trim() !== "" &&
          !(element.textContent ?? "").startsWith("Avisos "))),
  );
}

async function fillDeliveryWithoutAddress(click: (el: HTMLElement) => unknown) {
  await click(button(/^Coca Cola/));
  await click(panel().getByRole("radio", { name: "Entrega" }));
  await userEvent.type(panel().getByLabelText("Nombre del cliente"), "Ana");
  await userEvent.type(panel().getByLabelText("Teléfono"), "4421234567");
}

describe("EVL-194 [A] Avisos con el Toast", () => {
  it("[A] Un aviso positivo se ve en verde", async () => {
    await renderApp(<App />, { as: "mesero" });
    await userEvent.click(button(/^Coca Cola/));
    await userEvent.click(panel().getByRole("radio", { name: "Mesa" }));
    await userEvent.click(panel().getByRole("radio", { name: "Mesa 3" }));
    await userEvent.click(button("Guardar cuenta"));

    const toast = await successToast("Cuenta guardada · Mesa 3");
    expect(within(toast).getByText("Cuenta guardada · Mesa 3")).toBeDefined();
    expect(toast.className).toContain("bg-success");
    expect(toast.className).toContain("text-success-foreground");
    const icon = toast.querySelector("svg.lucide-circle-check");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
  });

  it("[A] Un error se ve en rojo y no se pierde", async () => {
    const { store } = await renderApp(<App />, { as: "barra" });
    await fillDeliveryWithoutAddress((element) => userEvent.click(element));

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    fireEvent.click(button("Guardar cuenta"));
    await act(() => vi.advanceTimersByTimeAsync(0));

    const toast = within(avisos()).getByRole("alert");
    expect(toast.textContent).toContain("Falta la dirección");
    expect(within(toast).getByText("Falta la dirección")).toBeDefined();
    expect(toast.getAttribute("data-variant")).toBe("error");
    expect(toast.className).toContain("bg-danger");
    expect(toast.className).toContain("text-danger-foreground");
    const icon = toast.querySelector("svg.lucide-circle-alert");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(Object.keys(store.getState().orders)).toEqual([]);

    await act(() => vi.advanceTimersByTimeAsync(7_900));
    expect(within(avisos()).getByRole("alert").textContent).toContain(
      "Falta la dirección",
    );
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(within(avisos()).queryByRole("alert")).toBeNull();

    fireEvent.click(button("Guardar cuenta"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const again = within(avisos()).getByRole("alert");
    const close = within(again).getByRole("button", { name: "Cerrar aviso" });
    expect(close.className).toContain("size-11");
    fireEvent.click(close);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(within(avisos()).queryByRole("alert")).toBeNull();
  });

  it("[A] Todos los avisos de la app usan el mismo componente", async () => {
    await renderApp(<App />, { as: "admin" });
    expect(screen.getAllByRole("region", { name: "Avisos" })).toHaveLength(1);
    expect(noticesOutsideTheToastBesidesTheAccountsState()).toEqual([]);

    await userEvent.click(button(/^Coca Cola/));
    await userEvent.click(button("Guardar cuenta"));
    await successToast("Cuenta guardada · Mostrador");
    expect(noticesOutsideTheToastBesidesTheAccountsState()).toEqual([]);

    await userEvent.click(button(/^Coca Cola/));
    await userEvent.click(button("Enviar comanda"));
    await successToast("Comanda de A-0002 enviada a cocina");
    expect(noticesOutsideTheToastBesidesTheAccountsState()).toEqual([]);

    await fillDeliveryWithoutAddress((element) => userEvent.click(element));
    await userEvent.click(button(/^Cobrar/));
    await errorToast("Falta la dirección");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(noticesOutsideTheToastBesidesTheAccountsState()).toEqual([]);

    goTo("#/cuentas");
    await userEvent.click(
      within(screen.getByRole("listitem", { name: "Cuenta A-0001" })).getByRole(
        "button",
        { name: "Abrir" },
      ),
    );
    await errorToast(
      "Hay una orden en captura. Guárdala o vacíala en Venta antes de abrir otra cuenta.",
    );
    expect(noticesOutsideTheToastBesidesTheAccountsState()).toEqual([]);

    goTo("#/menu");
    await userEvent.click(
      within(screen.getByRole("listitem", { name: "Latte" })).getByRole(
        "button",
        { name: "Editar Latte" },
      ),
    );
    const editor = within(
      screen.getByRole("dialog", { name: "Editar producto" }),
    );
    const price = editor.getByLabelText("Precio de Latte");
    await userEvent.clear(price);
    await userEvent.type(price, "70");
    await userEvent.click(
      editor.getByRole("button", { name: "Guardar cambios" }),
    );
    await successToast("Cambios guardados");
    expect(screen.getAllByRole("region", { name: "Avisos" })).toHaveLength(1);
    expect(noticesOutsideTheToastBesidesTheAccountsState()).toEqual([]);
  });
});

async function flush() {
  await act(() => vi.advanceTimersByTimeAsync(0));
}

async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function sheet() {
  return within(screen.getByRole("dialog", { name: "Orden actual" }));
}

async function deafStorageWithQueuedComanda(): Promise<{
  storage: JournalStorage;
  other: PosStore;
}> {
  const backing = createMemoryStorage();
  const other = await PosStore.open(backing);
  await other.commit(
    saveOrder(other.getState(), meta("save", luis), {
      orderId: "o-1",
      header: mostrador,
      lines: linesOf([americano]),
    }),
  );
  await other.commit(
    sendComanda(other.getState(), meta("send", luis), {
      orderId: "o-1",
      comandaId: "c-1",
    }),
  );
  return {
    storage: { ...backing, subscribe: () => () => {} },
    other,
  };
}

describe("EVL-194 [A] Avisos con el Toast: revisión", () => {
  it("the order sheet labels its own customer fields", async () => {
    await renderApp(<App />, { as: "barra" });
    await userEvent.click(button(/^Coca Cola/));
    await userEvent.click(button(/^Ver orden/));
    await userEvent.click(sheet().getByRole("radio", { name: "Entrega" }));
    const name = sheet().getByLabelText("Nombre del cliente");
    await userEvent.type(name, "Ana");
    expect(name).toHaveProperty("value", "Ana");
  });

  it("an error raised from the open order sheet is shown inside it and can be closed", async () => {
    await renderApp(<App />, { as: "barra" });
    await userEvent.click(button(/^Coca Cola/));
    await userEvent.click(button(/^Ver orden/));
    await userEvent.click(sheet().getByRole("radio", { name: "Entrega" }));
    await userEvent.type(sheet().getByLabelText("Nombre del cliente"), "Ana");
    await userEvent.type(sheet().getByLabelText("Teléfono"), "4421234567");
    await userEvent.click(
      sheet().getByRole("button", { name: "Guardar cuenta" }),
    );

    const region = sheet().getByRole("region", { name: "Avisos" });
    const toast = await within(region).findByRole("alert");
    expect(toast.textContent).toBe("Falta la dirección");
    expect(toast.closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.getAllByRole("region", { name: "Avisos" })).toHaveLength(1);
    const close = within(toast).getByRole("button", { name: "Cerrar aviso" });
    act(() => close.focus());
    expect(document.activeElement).toBe(close);
    await userEvent.click(close);
    expect(within(region).queryByRole("alert")).toBeNull();
  });

  it("a success does not remove an error that is still showing", async () => {
    const { storage, other } = await deafStorageWithQueuedComanda();
    await renderApp(<App />, { as: "barra", storage });
    goTo("#/cocina");
    await other.commit(
      advancePreparation(other.getState(), meta("elsewhere", luis), {
        comandaId: "c-1",
        to: "preparing",
      }),
    );

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    fireEvent.click(button("Empezar"));
    await flush();
    expect(within(avisos()).getByRole("alert").textContent).toBe(
      "La comanda cambió; revisa su estado.",
    );

    await advance(1_000);
    goTo("#/");
    fireEvent.click(button(/^Coca Cola/));
    fireEvent.click(button("Guardar cuenta"));
    await flush();
    const shown = () =>
      Array.from(avisos().querySelectorAll("li")).map((toast) =>
        toast.getAttribute("role"),
      );
    expect(shown()).toEqual(["alert", "status"]);
    expect(within(avisos()).getByRole("status").textContent).toBe(
      "Cuenta guardada · Mostrador",
    );

    await advance(4_100);
    expect(shown()).toEqual(["alert", "status"]);
    await advance(200);
    expect(shown()).toEqual(["alert"]);
    await advance(2_600);
    expect(shown()).toEqual(["alert"]);
    await advance(100);
    expect(shown()).toEqual([]);
    other.close();
  });

  it("an account changed elsewhere says so in the order panel until it is reopened", async () => {
    const seed = saveOrder(
      (await PosStore.open(createMemoryStorage())).getState(),
      meta("seed", luis),
      { orderId: "o", header: mesa(3), lines: linesOf([americano]) },
    );
    const storage = createMemoryStorage([seed]);
    const app = await renderApp(<App />, { as: "barra", storage });
    const other = await PosStore.open(storage);
    goTo("#/cuentas");
    await userEvent.click(button("Abrir"));
    await screen.findByRole("heading", { name: "Cuenta A-0001" });
    expect(panel().queryByTestId("account-changed")).toBeNull();

    await act(async () => {
      await other.run((state) =>
        saveOrder(state, meta("other", luis), {
          orderId: "o",
          header: mesa(3),
          lines: linesOf([americano, 2]),
        }),
      );
    });
    const line = panel().getByTestId("account-changed");
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toBe(
      "Esta cuenta cambió en otra pantalla. Ábrela de nuevo desde Cuentas abiertas. Si tenías cambios sin guardar, anótalos: se pierden al abrirla.",
    );
    expect(line.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    fireEvent.click(button("Guardar cuenta"));
    await flush();
    expect(within(avisos()).getByRole("alert")).toBeDefined();
    await advance(8_000);
    expect(within(avisos()).queryByRole("alert")).toBeNull();
    expect(panel().getByTestId("account-changed")).toBeDefined();
    app.store.close();
    other.close();
  });
});
