import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../App.tsx";
import { renderApp } from "../testing.tsx";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

beforeEach(() => window.localStorage.clear());
afterEach(() => goTo(""));

function dialog() {
  return within(screen.getByRole("dialog"));
}

async function typeName(name: string) {
  const field = dialog().getByLabelText("Nombre");
  await userEvent.clear(field);
  await userEvent.type(field, name);
}

describe("EVL-198 [C] Nombres de producto únicos", () => {
  it("[C] No se guarda un producto con un nombre que ya existe", async () => {
    const app = await renderApp(<App />, { as: "admin" });
    goTo("#/menu");

    await userEvent.click(
      screen.getByRole("button", { name: "Nuevo producto" }),
    );
    await typeName(" latte ");
    await userEvent.selectOptions(
      dialog().getByLabelText("Categoría"),
      "Bebidas",
    );
    await userEvent.type(dialog().getByLabelText("Precio"), "70");
    await userEvent.click(
      dialog().getByRole("button", { name: "Guardar producto" }),
    );
    expect(dialog().getByRole("alert").textContent).toBe(
      "Ya existe un producto con ese nombre.",
    );
    await userEvent.click(dialog().getByRole("button", { name: "Cancelar" }));

    const americano = within(
      screen.getByRole("listitem", { name: "Americano" }),
    );
    await userEvent.click(
      americano.getByRole("button", { name: "Editar Americano" }),
    );
    await typeName("Latte");
    await userEvent.click(
      dialog().getByRole("button", { name: "Guardar cambios" }),
    );
    expect(dialog().getByRole("alert").textContent).toBe(
      "Ya existe un producto con ese nombre.",
    );

    expect(app.store.getState().menu.created).toEqual([]);
    expect(app.store.getState().menu.products).toEqual({});
    app.store.close();
  });
});
