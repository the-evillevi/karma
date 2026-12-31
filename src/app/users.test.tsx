import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { pinDigest } from "../data/pin.ts";
import { createMemoryStorage } from "../data/pos-store.ts";
import { closeSale } from "../domain/checkout.ts";
import { saveOrder } from "../domain/commands.ts";
import type { Actor, CommandBatch, PosState } from "../domain/journal.ts";
import { applyBatch, emptyState } from "../domain/journal.ts";
import { americano, linesOf, meta, mostrador } from "../domain/testing.ts";
import type { UserChanges } from "../domain/users.ts";
import { App } from "./App.tsx";
import { localIso } from "./clock.ts";
import { renderApp, typePin } from "./testing.tsx";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

const click = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

async function fill(label: string, value: string) {
  const field = within(screen.getByRole("dialog")).getByLabelText(label);
  await userEvent.clear(field);
  await userEvent.type(field, value);
}

async function pickRole(role: string) {
  await userEvent.selectOptions(
    within(screen.getByRole("dialog")).getByLabelText("Rol"),
    role,
  );
}

const barraChange = (
  commandId: string,
  changes: UserChanges,
): CommandBatch => ({
  ...meta(commandId, { userId: "u-admin", name: "Admin", role: "admin" }),
  events: [{ type: "user-updated", userId: "u-barra", changes }],
});

async function createSofi() {
  await click("Nuevo usuario");
  await fill("Nombre", "Sofi");
  await pickRole("Mesero");
  await fill("PIN", "4821");
  await click("Guardar usuario");
  await screen.findByRole("listitem", { name: "Sofi" });
}

async function enterAs(pin: string) {
  await click("Salir");
  await typePin(pin);
}

afterEach(() => goTo(""));

describe("EVL-118 [C] Panel de usuarios", () => {
  it("[C] Admin crea una sub-cuenta con rol y PIN", async () => {
    const app = await renderApp(<App />, { as: "admin" });
    await userEvent.click(screen.getByRole("link", { name: "Usuarios" }));
    goTo("#/usuarios");
    await createSofi();
    const row = within(screen.getByRole("listitem", { name: "Sofi" }));
    expect(row.getByText("Mesero")).toBeDefined();
    expect(row.getByText("Activo")).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(JSON.stringify(await app.storage.load())).not.toContain('"4821"');

    await enterAs("4821");
    await screen.findByRole("navigation", { name: "Secciones" });
    const header = within(screen.getByRole("banner"));
    expect(header.getByText("Sofi")).toBeDefined();
    expect(header.getByText("Mesero")).toBeDefined();
  });

  it("[C] Un PIN repetido se rechaza", async () => {
    await renderApp(<App />, { as: "admin" });
    goTo("#/usuarios");
    await click("Nuevo usuario");
    await fill("Nombre", "Otra");
    await fill("PIN", "2222");
    await click("Guardar usuario");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Ese PIN ya está en uso.",
    );
    await click("Cancelar");
    expect(screen.queryByRole("listitem", { name: "Otra" })).toBeNull();
  });

  it("[C] Un PIN incompleto no se guarda", async () => {
    await renderApp(<App />, { as: "admin" });
    goTo("#/usuarios");
    await click("Nuevo usuario");
    await fill("Nombre", "Otra");
    await fill("PIN", "48a2");
    await click("Guardar usuario");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "El PIN debe tener 4 dígitos.",
    );
  });

  it("[C] Admin cambia el rol de una sub-cuenta", async () => {
    await renderApp(<App />, { as: "admin" });
    goTo("#/usuarios");
    await createSofi();
    await click("Editar Sofi");
    await pickRole("Barra");
    await click("Guardar cambios");
    await within(
      await screen.findByRole("listitem", { name: "Sofi" }),
    ).findByText("Barra");

    goTo("");
    await enterAs("4821");
    await screen.findByRole("navigation", { name: "Secciones" });
    await userEvent.click(screen.getByRole("button", { name: /^Coca Cola/ }));
    expect(screen.getByRole("button", { name: /^Cobrar/ })).toBeDefined();
  });

  it("[C] Admin cambia el PIN de una sub-cuenta", async () => {
    await renderApp(<App />, { as: "admin" });
    goTo("#/usuarios");
    await createSofi();
    await click("Editar Sofi");
    await fill("PIN nuevo", "5937");
    await click("Guardar cambios");
    await enterAs("4821");
    expect(
      await within(screen.getByRole("main")).findByText("PIN incorrecto"),
    ).toBeDefined();
    await typePin("5937");
    await screen.findByRole("navigation", { name: "Secciones" });
  });

  it("[C] Desactivar una sub-cuenta conserva su historial", async () => {
    const barra: Actor = { userId: "u-barra", name: "Barra", role: "barra" };
    const at = localIso();
    const steps: ((state: PosState) => CommandBatch)[] = [
      (state) =>
        saveOrder(
          state,
          { ...meta("guardar", barra), at },
          {
            orderId: "o7",
            header: mostrador,
            lines: linesOf([americano]),
          },
        ),
      (state) =>
        closeSale(
          state,
          { ...meta("cobrar", barra), at },
          {
            orderId: "o7",
            tipCents: 0,
            payment: { method: "cash", receivedCents: 100000 },
          },
          1600,
        ),
    ];
    let state: PosState = { ...emptyState(), lastFolioNumbers: { A: 6 } };
    const batches = steps.map((step) => {
      const batch = step(state);
      state = applyBatch(state, batch);
      return batch;
    });
    await renderApp(<App />, {
      as: "admin",
      storage: createMemoryStorage(batches),
    });
    goTo("#/usuarios");
    await click("Desactivar Barra");
    const row = within(await screen.findByRole("listitem", { name: "Barra" }));
    expect(await row.findByText("Inactivo")).toBeDefined();

    goTo("#/ventas");
    expect(
      within(
        await screen.findByRole("listitem", { name: "Venta A-0007" }),
      ).getByText(/Barra/),
    ).toBeDefined();

    await enterAs("2222");
    expect(
      await within(screen.getByRole("main")).findByText("PIN incorrecto"),
    ).toBeDefined();
  });

  it("[C] Activar de nuevo devuelve el acceso", async () => {
    await renderApp(<App />, { as: "admin" });
    goTo("#/usuarios");
    await click("Desactivar Barra");
    await userEvent.click(
      await screen.findByRole("button", { name: "Activar Barra" }),
    );
    await screen.findByRole("button", { name: "Desactivar Barra" });
    await enterAs("2222");
    await screen.findByRole("navigation", { name: "Secciones" });
  });

  it("[C] Siempre queda al menos un Admin activo", async () => {
    await renderApp(<App />, { as: "admin" });
    goTo("#/usuarios");
    await click("Desactivar Admin");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Debe quedar al menos un Admin activo.",
    );
    expect(screen.getByRole("heading", { name: "Usuarios" })).toBeDefined();
  });

  it.each(["barra", "mesero"] as const)(
    "[C] Sólo Admin administra usuarios (%s)",
    async (role) => {
      await renderApp(<App />, { as: role });
      expect(screen.queryByRole("link", { name: "Usuarios" })).toBeNull();
      goTo("#/usuarios");
      expect(screen.queryByRole("heading", { name: "Usuarios" })).toBeNull();
      expect(screen.getByRole("heading", { name: "Venta" })).toBeDefined();
    },
  );

  it("[C] Una sesión abierta termina al desactivar a esa persona", async () => {
    const { store } = await renderApp(<App />, { as: "barra" });
    const setActive = (commandId: string, active: boolean) =>
      store.commit(barraChange(commandId, { active }));
    await act(() => setActive("baja", false));
    expect(screen.getByText("Captura tu PIN para entrar")).toBeDefined();
    await act(() => setActive("alta", true));
    expect(screen.getByText("Captura tu PIN para entrar")).toBeDefined();
    await act(async () => {
      await setActive("baja-2", false);
      await setActive("alta-2", true);
    });
    await typePin("2222");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
    await act(async () => {
      await setActive("baja-3", false);
      await setActive("alta-3", true);
    });
    expect(screen.getByText("Captura tu PIN para entrar")).toBeDefined();
  });

  it("[C] Una pestaña atrasada no acepta el PIN anterior", async () => {
    const backing = createMemoryStorage();
    await renderApp(<App />, {
      storage: { ...backing, subscribe: () => () => {} },
    });
    await backing.append(
      barraChange("pin", { pinDigest: await pinDigest("4444") }),
    );
    await typePin("2222");
    expect(
      await within(screen.getByRole("main")).findByText("PIN incorrecto"),
    ).toBeDefined();
    await typePin("4444");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });

  it("the keypad stays usable when the journal cannot be read", async () => {
    const backing = createMemoryStorage();
    let broken = false;
    await renderApp(<App />, {
      storage: {
        ...backing,
        count: async () => {
          if (broken) throw new Error("closed");
          return backing.count();
        },
      },
    });
    broken = true;
    await typePin("2222");
    expect((await screen.findByRole("alert")).textContent).not.toContain(
      "PIN incorrecto",
    );
    broken = false;
    await typePin("2222");
    expect(await screen.findByRole("heading", { name: "Venta" })).toBeDefined();
  });
});
