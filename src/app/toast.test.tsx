import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.tsx";
import { renderApp } from "./testing.tsx";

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

function strayNotices(): Element[] {
  const region = avisos();
  return Array.from(
    document.querySelectorAll('[role="alert"], [role="status"]'),
  ).filter(
    (element) =>
      !region.contains(element) &&
      !element.closest('[role="dialog"]') &&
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
    expect(strayNotices()).toEqual([]);

    await userEvent.click(button(/^Coca Cola/));
    await userEvent.click(button("Guardar cuenta"));
    await successToast("Cuenta guardada · Mostrador");
    expect(strayNotices()).toEqual([]);

    await userEvent.click(button(/^Coca Cola/));
    await userEvent.click(button("Enviar comanda"));
    await successToast("Comanda de A-0002 enviada a cocina");
    expect(strayNotices()).toEqual([]);

    await fillDeliveryWithoutAddress((element) => userEvent.click(element));
    await userEvent.click(button(/^Cobrar/));
    await errorToast("Falta la dirección");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(strayNotices()).toEqual([]);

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
    expect(strayNotices()).toEqual([]);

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
    expect(strayNotices()).toEqual([]);
  });
});
