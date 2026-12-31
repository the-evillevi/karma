import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pinDigest } from "../data/pin.ts";
import { fakeServer } from "../data/fake-server.ts";
import { openOrders } from "../domain/accounts.ts";
import { sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import type { CommandBatch, PosEvent, PosState } from "../domain/journal.ts";
import { emptyState, replay } from "../domain/journal.ts";
import { setProductPrice } from "../domain/menu.ts";
import {
  admin,
  catalog,
  latte,
  linesOf,
  mesa,
  meta,
  sofi,
} from "../domain/testing.ts";
import { App } from "./App.tsx";
import {
  CAFE_USERS,
  carlos,
  fakeConnection,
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

beforeEach(() => window.localStorage.clear());
afterEach(() => goTo(""));

const onPhone = (commandId: string, actor = sofi) => ({
  ...meta(commandId, actor),
  deviceId: "telefono",
});

const mesa3 = (state: PosState = emptyState()) =>
  saveOrder(state, onPhone("mesa-3"), {
    orderId: "mesa-3",
    header: mesa(3),
    lines: linesOf([latte]),
  });

async function openTablet() {
  const server = fakeServer();
  const app = await renderApp(<App />, {
    as: "barra",
    users: CAFE_USERS,
    business: fakeConnection(),
    server,
  });
  const receive = (batch: ReturnType<typeof mesa3>) =>
    act(async () => {
      await server.push(batch);
    });
  return { ...app, server, receive };
}

async function signInWith(email: string) {
  await userEvent.type(screen.getByLabelText("Correo"), email);
  await userEvent.type(screen.getByLabelText("Contraseña"), "secreta");
  await userEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
}

async function openNewPhone(server = fakeServer()) {
  const business = fakeConnection({ kept: null });
  const app = await renderApp(<App />, { users: [], business, server });
  return { ...app, business, server };
}

const userChange = (
  commandId: string,
  event: PosEvent,
  deviceId = "tablet",
): CommandBatch => ({ ...meta(commandId, admin), deviceId, events: [event] });

const sofiWith4821 = async (userId: string): Promise<PosEvent> => ({
  type: "user-created",
  user: {
    userId,
    name: "Sofi",
    role: "mesero",
    pinDigest: await pinDigest("4821"),
    active: true,
  },
});

const PIN_SCREEN = "Captura tu PIN para entrar";

const menu = () => within(screen.getByRole("region", { name: "Menú" }));
const order = () =>
  within(screen.getByRole("region", { name: "Orden actual" }));

describe("EVL-209 [A] Las pantallas reciben operaciones", () => {
  it("[A] Una operación ajena no borra lo que estoy capturando", async () => {
    const { store, receive } = await openTablet();
    await userEvent.click(
      menu().getByRole("button", { name: /^Latte\s*\$65\.00/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Agregar · $65.00" }),
    );
    await receive(mesa3());
    await waitFor(() => expect(openOrders(store.getState())).toHaveLength(1));
    expect(order().getAllByText(/^Latte/)).not.toHaveLength(0);
    expect(
      screen.getByRole("button", { name: "Cobrar · $65.00" }),
    ).toBeDefined();
  });

  it("[A] Una comanda enviada desde un teléfono aparece en Cocina", async () => {
    const { receive } = await openTablet();
    goTo("#/cocina");
    expect(screen.queryByRole("article")).toBeNull();
    const saved = mesa3();
    await receive(saved);
    await receive(
      sendComanda(replay([saved]), onPhone("enviar"), {
        orderId: "mesa-3",
        comandaId: "c-1",
      }),
    );
    expect(await screen.findByLabelText(/^Comanda /)).toBeDefined();
    expect(screen.getAllByText(/Latte/)).not.toHaveLength(0);
  });

  it("[A] Un cambio de precio de otro dispositivo no toca lo ya capturado", async () => {
    const { receive } = await openTablet();
    await receive(mesa3());
    await receive(
      setProductPrice(
        emptyState(),
        onPhone("precio", admin),
        { productId: latte.id, priceCents: 7000 },
        catalog,
      ),
    );
    expect(
      await menu().findByRole("button", { name: /^Latte\s*\$70\.00/ }),
    ).toBeDefined();
    goTo("#/cuentas");
    const account = await screen.findByLabelText(/^Cuenta /);
    expect(account.textContent).toContain("$65.00");
  });
});

describe("EVL-209 [B] Un solo equipo", () => {
  it("[B] Un dispositivo nuevo recibe al equipo antes de pedir un PIN", async () => {
    const { business } = await openNewPhone(
      fakeServer([
        usersBatch(CAFE_USERS),
        userChange("crear-sofi", await sofiWith4821("sofi")),
      ]),
    );
    await signInWith(carlos.email);
    expect(await screen.findByText(PIN_SCREEN)).toBeDefined();
    expect(screen.queryByText("Crea tu PIN de Admin")).toBeNull();
    expect(await business.accountId()).toBe(carlos.accountId);
    await typePin("4821");
    await screen.findByRole("heading", { name: "Venta" });
    expect(within(screen.getByRole("banner")).getByText("Sofi")).toBeDefined();
  });

  it("does not offer a new PIN when it could not receive the team", async () => {
    const server = fakeServer([usersBatch(CAFE_USERS)]);
    server.setReachable(false);
    const { store } = await openNewPhone(server);
    await signInWith(carlos.email);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "No se pudo recibir a tu equipo. Revisa tu conexión e intenta de nuevo.",
    );
    expect(screen.queryByText("Crea tu PIN de Admin")).toBeNull();
    expect(store.pendingBatches()).toEqual([]);

    server.setReachable(true);
    await userEvent.click(
      screen.getByRole("button", { name: "Iniciar sesión" }),
    );
    expect(await screen.findByText(PIN_SCREEN)).toBeDefined();
  });

  it("[B] La misma persona creada en dos dispositivos no se une sola", async () => {
    const { store, receive } = await openTablet();
    await receive(userChange("sofi-tablet", await sofiWith4821("sofi-tablet")));
    await receive(
      userChange("sofi-tel", await sofiWith4821("sofi-tel"), "telefono"),
    );
    const sale = saveOrder(
      store.getState(),
      onPhone("venta-sofi", {
        userId: "sofi-tel",
        name: "Sofi",
        role: "mesero",
      }),
      { orderId: "de-sofi", header: mesa(3), lines: linesOf([latte]) },
    );
    await receive(sale);
    await userEvent.click(screen.getByRole("button", { name: "Salir" }));
    await typePin("1111");
    await screen.findByRole("heading", { name: "Venta" });
    goTo("#/usuarios");
    const rows = await screen.findAllByRole("listitem", { name: "Sofi" });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(within(row).getByText("PIN repetido")).toBeDefined();
    }
    expect(screen.getAllByText("PIN repetido")).toHaveLength(2);

    await userEvent.click(
      within(rows[1]).getByRole("button", { name: "Desactivar Sofi" }),
    );
    await waitFor(() => expect(screen.queryByText("PIN repetido")).toBeNull());
    const { orders, users } = store.getState();
    expect(orders["de-sofi"].openedBy.userId).toBe("sofi-tel");
    expect(
      users.filter(({ name, active }) => name === "Sofi" && active),
    ).toMatchObject([{ userId: "sofi-tablet" }]);
  });

  it("[B] Desactivar a una persona llega a los demás dispositivos", async () => {
    const { receive } = await openTablet();
    await receive(userChange("crear-sofi", await sofiWith4821("sofi")));
    await userEvent.click(screen.getByRole("button", { name: "Salir" }));
    await typePin("4821");
    await screen.findByRole("heading", { name: "Venta" });
    await receive(
      userChange("baja-sofi", {
        type: "user-updated",
        userId: "sofi",
        changes: { active: false },
      }),
    );
    expect(await screen.findByText(PIN_SCREEN)).toBeDefined();
    await typePin("4821");
    expect(
      await within(screen.getByRole("main")).findByText("PIN incorrecto"),
    ).toBeDefined();
  });
});
