import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeServer } from "../data/fake-server.ts";
import { openOrders } from "../domain/accounts.ts";
import { sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import type { PosState } from "../domain/journal.ts";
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
import { CAFE_USERS, fakeConnection, renderApp } from "./testing.tsx";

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
