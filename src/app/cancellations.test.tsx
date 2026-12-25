import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PosStore, createMemoryStorage } from "../data/pos-store.ts";
import type { JournalStorage } from "../data/pos-store.ts";
import { cancelLine, cancelOrder, voidSale } from "../domain/cancellations.ts";
import { closeSale } from "../domain/checkout.ts";
import { advancePreparation, sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import type { CommandBatch, PosState } from "../domain/journal.ts";
import type { PaymentMethod } from "../domain/payment.ts";
import {
  admin,
  americano,
  amareto,
  brownie,
  catalog,
  latte,
  linesOf,
  mesa,
  meta,
  mostrador,
  sofi,
} from "../domain/testing.ts";
import { App } from "./App.tsx";
import { localIso } from "./clock.ts";
import { loadDraft, removeCancelledLine, storeDraft } from "./draft.ts";
import type { Draft } from "./draft.ts";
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
    expect(
      comanda.getAllByRole("button").map((action) => action.textContent),
    ).toEqual(["Enterado"]);
    expect(screen.getByText("0 comandas pendientes")).toBeDefined();
  });

  it("[A] Cocina confirma una comanda cancelada", async () => {
    const { store } = await renderApp(<App />, {
      as: "mesero",
      storage: await storageWith(saved, sent, (state) =>
        cancelOrder(state, meta("cancel", admin, "10:30"), {
          orderId: "o-1",
          reason: "El cliente se fue",
        }),
      ),
    });
    goTo("#/cocina");
    await click(button("Enterado"));
    await screen.findByText("Sin comandas pendientes");
    expect(store.getState().comandas["c-1"].acknowledged?.by.name).toBe(
      "Mesero",
    );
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

  it("returns the focus to the item after cancelling part of it", async () => {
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
    await waitFor(() =>
      expect(document.activeElement).toBe(button("Cancelar Latte")),
    );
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

const today = (commandId: string) => ({
  ...meta(commandId, admin),
  at: localIso(),
});

const soldToday = (orderId: string, method: PaymentMethod = "cash") => [
  (state: PosState) =>
    saveOrder(state, today(`save-${orderId}`), {
      orderId,
      header: mostrador,
      lines: linesOf([americano]),
    }),
  (state: PosState) =>
    closeSale(
      state,
      today(`pay-${orderId}`),
      { orderId, tipCents: 0, payment: { method, receivedCents: 5000 } },
      catalog.taxRateBps,
    ),
];

const sale = (folio: string) =>
  within(screen.getByRole("listitem", { name: `Venta ${folio}` }));

async function annul(folio: string, reason: string, refund?: string) {
  await click(sale(folio).getByRole("button", { name: `Anular ${folio}` }));
  const form = await dialog();
  if (refund) await click(form.getByRole("radio", { name: refund }));
  await userEvent.type(form.getByLabelText("Motivo"), reason);
  await click(form.getByRole("button", { name: "Anular venta" }));
  await screen.findByText(new RegExp(`^Venta ${folio} anulada\\.`));
}

describe("EVL-125 [C] Anular una venta en pantalla", () => {
  it("[C] Admin anula una venta cerrada", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1"), ...soldToday("o-2")),
    });
    goTo("#/ventas");
    await annul("A-0002", "Cobro duplicado");

    expect(sale("A-0002").getByText("Anulada")).toBeDefined();
    expect(
      sale("A-0002").queryByRole("button", { name: /^Anular/ }),
    ).toBeNull();
    expect(sale("A-0001").queryByText("Anulada")).toBeNull();
    expect(orders(store)["o-2"].saleVoid).toMatchObject({
      amountCents: 5000,
      refundMethod: "cash",
      reason: "Cobro duplicado",
      paymentId: "pay-o-2",
    });
    await click(
      sale("A-0002").getByRole("button", { name: "Ver ticket de A-0002" }),
    );
    const ticket = within(
      await screen.findByRole("article", { name: "Ticket A-0002" }),
    );
    expect(ticket.getByText(/Venta anulada/)).toBeDefined();
  });

  it("starts from the original payment method and lets Admin change it", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1", "card")),
    });
    goTo("#/ventas");
    await click(button("Anular A-0001"));
    const form = await dialog();
    expect(form.getByRole("radio", { name: "Tarjeta manual" })).toHaveProperty(
      "checked",
      true,
    );
    await click(form.getByRole("button", { name: "Volver" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await annul("A-0001", "Cobro duplicado", "Efectivo");
    expect(orders(store)["o-1"].saleVoid?.refundMethod).toBe("cash");
  });

  it("only offers it to Admin", async () => {
    await renderApp(<App />, {
      as: "barra",
      storage: await storageWith(...soldToday("o-1")),
    });
    goTo("#/ventas");
    expect(sale("A-0001").getByText("$50.00")).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Anular/ })).toBeNull();
  });
});

describe("EVL-125 [D] Anulaciones en Ventas de hoy en pantalla", () => {
  const tiles = () =>
    (
      screen.getByRole("heading", { name: "Ventas de hoy" })
        .nextElementSibling as HTMLElement
    ).textContent;

  it("[D] El corte distingue ventas, anulaciones y neto", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1"), ...soldToday("o-2")),
    });
    goTo("#/ventas");
    expect(tiles()).not.toContain("Anulado");
    await annul("A-0002", "Cobro duplicado");

    expect(tiles()).toContain("Vendido$100.00");
    expect(tiles()).toContain("Anulado$50.00");
    expect(tiles()).toContain("Neto$50.00");
    expect(tiles()).toContain("Efectivo neto$50.00");
    const list = within(
      screen.getByRole("list", { name: "Cancelaciones y anulaciones" }),
    );
    const [entry] = list.getAllByRole("listitem");
    expect(entry.textContent).toContain("A-0002 · Venta anulada");
    expect(entry.textContent).toContain("Cobro duplicado");
    expect(entry.textContent).toContain("Admin");
    expect(entry.textContent).toContain("$50.00");
  });

  it("shows today's cancelled accounts even when nothing was sold", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    goTo("#/cuentas");
    await click(button("Cancelar A-0001"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));
    await screen.findByText("Cuenta A-0001 cancelada");
    goTo("#/ventas");
    expect(screen.getByText("Aún no hay ventas cerradas hoy")).toBeDefined();
    expect(
      screen.getByRole("list", { name: "Cancelaciones y anulaciones" })
        .textContent,
    ).toContain("El cliente se fue");
  });
});

describe("Correcciones de la revisión de EVL-125", () => {
  const lattesAndBrownie = (state: PosState) =>
    saveOrder(state, meta("save", sofi), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf([latte, 2], [brownie]),
    });

  const reachServed = (["preparing", "ready", "served"] as const).map(
    (to) => (state: PosState) =>
      advancePreparation(state, meta(`to-${to}`, sofi, "10:10"), {
        comandaId: "c-1",
        to,
      }),
  );

  const UNSAVED =
    "Esta cuenta tiene cambios sin guardar. Guárdala o deja de editarla antes de cancelarla.";

  it("does not cancel an account that has unsaved changes", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    await openAccount();
    await click(button(/^Coca Cola/));
    await click(button("Cancelar cuenta"));
    await screen.findByText(UNSAVED);
    expect(screen.queryByRole("dialog")).toBeNull();

    goTo("#/cuentas");
    await click(button("Cancelar A-0001"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(orders(store)["o-1"].status).toBe("open");
    expect(loadDraft().lines.map((line) => line.name)).toEqual([
      "Latte",
      "Brownie",
      "Coca Cola",
    ]);

    goTo("#/");
    await click(button("Quitar uno de Coca Cola"));
    await click(button("Cancelar cuenta"));
    expect(await screen.findByRole("dialog")).toBeDefined();
  });

  it("keeps an open ticket up to date when another tab voids the sale", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1")),
    });
    goTo("#/ventas");
    await click(button("Ver ticket de A-0001"));
    await screen.findByText("Venta A-0001 cobrada");
    await act(async () => {
      await store.run((state) =>
        voidSale(state, today("void"), {
          orderId: "o-1",
          refundMethod: "cash",
          reason: "Cobro duplicado",
        }),
      );
    });
    expect(screen.getByText("Venta A-0001 anulada")).toBeDefined();
    expect(screen.getByText(/Venta anulada ·/)).toBeDefined();
  });

  it("keeps the table the account had when an item was cancelled", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(lattesAndBrownie, sent),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    await screen.findByText("1 × Latte cancelado de A-0001");
    await act(async () => {
      await store.run((state) =>
        saveOrder(state, today("move"), {
          orderId: "o-1",
          header: mesa(4),
          lines: state.orders["o-1"].lines,
        }),
      );
    });
    goTo("#/ventas");
    const list = screen.getByRole("list", {
      name: "Cancelaciones y anulaciones",
    });
    expect(list.textContent).toContain("Mesa 3");
    expect(list.textContent).not.toContain("Mesa 4");
  });

  it("only promises a kitchen notice for units that were not served", async () => {
    const first = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(lattesAndBrownie, sent),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    expect((await dialog()).getByText(/Se avisa a cocina\./)).toBeDefined();
    first.unmount();
    window.localStorage.clear();
    goTo("");

    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(lattesAndBrownie, sent, ...reachServed),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    const form = await dialog();
    expect(
      form.getByText(/Ya se entregó, así que cocina no recibe aviso\./),
    ).toBeDefined();
    expect(form.queryByText(/Se avisa a cocina/)).toBeNull();
  });

  it("moves the focus to the section heading when the button is gone", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(lattesAndBrownie, sent, ...soldToday("o-2")),
    });
    const heading = (name: string) => screen.getByRole("heading", { name });
    goTo("#/ventas");
    await annul("A-0002", "Cobro duplicado");
    await waitFor(() =>
      expect(document.activeElement).toBe(heading("Ventas de hoy")),
    );

    await openAccount();
    await click(button("Cancelar Latte"));
    let form = await dialog();
    await click(form.getByRole("button", { name: "Cancelar uno más" }));
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 2 × Latte" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(heading("Cuenta A-0001")),
    );

    goTo("#/cuentas");
    await click(button("Cancelar A-0001"));
    form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(heading("Cuentas abiertas")),
    );
  });

  async function inAnotherTab(
    storage: JournalStorage,
    decide: (state: PosState) => CommandBatch,
  ) {
    const other = await PosStore.open(storage);
    await act(async () => {
      await other.run(decide);
    });
    other.close();
  }

  it("stops asking for a refund when another tab already voided the sale", async () => {
    const { storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1")),
    });
    goTo("#/ventas");
    await click(button("Anular A-0001"));
    const form = await dialog();
    await inAnotherTab(storage, (state) =>
      voidSale(state, today("void"), {
        orderId: "o-1",
        refundMethod: "cash",
        reason: "Cobro duplicado",
      }),
    );
    expect((await form.findByRole("alert")).textContent).toBe(
      "Esta venta ya se anuló en otra pantalla. No devuelvas el dinero otra vez.",
    );
    expect(form.queryByLabelText("Motivo")).toBeNull();
    expect(form.queryByRole("button", { name: "Anular venta" })).toBeNull();
    await click(form.getByRole("button", { name: "Volver" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each([
    {
      how: "cancelled",
      decide: (state: PosState) =>
        cancelOrder(state, meta("cancel", admin), {
          orderId: "o-1",
          reason: "El cliente se fue",
        }),
      message: "Esta cuenta se canceló en otra pantalla. No la cobres.",
    },
    {
      how: "charged",
      decide: (state: PosState) =>
        closeSale(
          state,
          meta("pay", admin),
          {
            orderId: "o-1",
            tipCents: 0,
            payment: { method: "card", receivedCents: 11300 },
          },
          catalog.taxRateBps,
        ),
      message:
        "Esta cuenta ya se cobró en otra pantalla. No la cobres otra vez.",
    },
  ])(
    "stops asking for the payment when another tab $how the account",
    async ({ decide, message }) => {
      const { storage } = await renderApp(<App />, {
        as: "admin",
        storage: await storageWith(saved),
      });
      await openAccount();
      await click(button(/^Cobrar/));
      const checkout = await dialog();
      await click(checkout.getByRole("radio", { name: "Tarjeta manual" }));
      expect(checkout.getByText(/Cobra \$113\.00 en la/)).toBeDefined();
      await inAnotherTab(storage, decide);
      await waitFor(() =>
        expect(checkout.getByRole("alert").textContent).toBe(message),
      );
      expect(checkout.queryByText(/en la terminal/)).toBeNull();
      expect(checkout.queryByTestId("checkout-due")).toBeNull();
      expect(
        checkout.queryByRole("button", { name: "Registrar pago" }),
      ).toBeNull();
      await click(checkout.getByRole("button", { name: "Entendido" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    },
  );

  it("checks for unsaved changes again when the cancellation is confirmed", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    await openAccount();
    await click(button("Cancelar cuenta"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    act(() => {
      const draft = loadDraft();
      storeDraft({
        ...draft,
        lines: [...draft.lines, { ...linesOf([americano])[0], lineId: "new" }],
      });
    });
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));
    expect((await form.findByRole("alert")).textContent).toBe(UNSAVED);
    expect(orders(store)["o-1"].status).toBe("open");
    expect(loadDraft().lines).toHaveLength(3);
  });

  const onlyLatte = (state: PosState) =>
    saveOrder(state, meta("save-1", sofi), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf([latte]),
    });
  const withBrownie = (state: PosState) =>
    saveOrder(state, meta("save-2", sofi, "10:06"), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf([latte], [brownie]),
    });

  it("does not leave the order empty when an unsaved removal is pending", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(onlyLatte, sent, withBrownie),
    });
    await openAccount();
    await click(button("Quitar uno de Brownie"));
    await click(button("Cancelar Latte"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    expect((await form.findByRole("alert")).textContent).toBe(
      "Quitaste partidas sin guardar y la cuenta quedaría vacía. Guarda la cuenta antes de cancelar esta partida.",
    );
    expect(orders(store)["o-1"].lines).toHaveLength(2);
    expect(loadDraft().lines.map((line) => line.name)).toEqual(["Latte"]);
  });

  const cancelInAnotherTab = (
    storage: JournalStorage,
    lineId: string,
    quantity: number,
  ) =>
    inAnotherTab(storage, (state) =>
      cancelLine(state, meta("cancel-line", admin, "10:20"), {
        orderId: "o-1",
        lineId,
        quantity,
        reason: "Pedido por error",
      }),
    );

  const REVIEW_THE_ACCOUNT =
    "Esta cuenta cambió en otra pantalla. Vuelve y revísala antes de cancelar.";

  async function expectOnlyTheNotice(message: string) {
    const form = await dialog();
    await waitFor(() =>
      expect(form.getByRole("alert").textContent).toBe(message),
    );
    expect(form.queryByLabelText("Motivo")).toBeNull();
    expect(form.queryByRole("button", { name: /^Cancelar/ })).toBeNull();
    await click(form.getByRole("button", { name: "Volver" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }

  it("survives another tab cancelling the same item", async () => {
    const { storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(lattesAndBrownie, sent),
    });
    await openAccount();
    const brownieLine = loadDraft().lines[1];
    await click(button("Cancelar Brownie"));
    act(() =>
      storeDraft({
        ...loadDraft(),
        baseVersion: 2,
        lines: [loadDraft().lines[0]],
      }),
    );
    expect(screen.getByRole("dialog")).toBeDefined();
    await cancelInAnotherTab(storage, brownieLine.lineId, 1);
    await expectOnlyTheNotice(REVIEW_THE_ACCOUNT);
    expect(
      screen.getByRole("heading", { name: "Cuenta A-0001" }),
    ).toBeDefined();
  });

  it("does not blame an unsaved removal for what another tab cancelled", async () => {
    const { storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(
        (state) =>
          saveOrder(state, meta("save", sofi), {
            orderId: "o-1",
            header: mesa(3),
            lines: linesOf([latte, 2]),
          }),
        sent,
      ),
    });
    await openAccount();
    const [line] = loadDraft().lines;
    await click(button("Cancelar Latte"));
    act(() =>
      storeDraft({
        ...loadDraft(),
        baseVersion: 2,
        lines: [{ ...line, quantity: 1 }],
      }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await cancelInAnotherTab(storage, line.lineId, 1);
    await expectOnlyTheNotice(REVIEW_THE_ACCOUNT);
  });

  it.each([
    {
      how: "changed",
      decide: (state: PosState) =>
        saveOrder(state, meta("move", sofi, "10:20"), {
          orderId: "o-1",
          header: mesa(4),
          lines: state.orders["o-1"].lines,
        }),
      message: REVIEW_THE_ACCOUNT,
    },
    {
      how: "cancelled",
      decide: (state: PosState) =>
        cancelOrder(state, meta("cancel", admin, "10:20"), {
          orderId: "o-1",
          reason: "El cliente se fue",
        }),
      message: "Esta cuenta ya se canceló en otra pantalla.",
    },
    {
      how: "charged",
      decide: (state: PosState) =>
        closeSale(
          state,
          meta("pay", admin, "10:20"),
          {
            orderId: "o-1",
            tipCents: 0,
            payment: { method: "card", receivedCents: 11300 },
          },
          catalog.taxRateBps,
        ),
      message: "Esta cuenta ya se cobró en otra pantalla.",
    },
  ])(
    "stops an account cancellation when another tab $how the account",
    async ({ decide, message }) => {
      const { storage } = await renderApp(<App />, {
        as: "admin",
        storage: await storageWith(saved),
      });
      goTo("#/cuentas");
      await click(button("Cancelar A-0001"));
      await dialog();
      await inAnotherTab(storage, decide);
      await expectOnlyTheNotice(message);
    },
  );

  function holdSaves(storage: JournalStorage): () => Promise<void> {
    let release = () => {};
    const held = storage.exclusive(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    return () =>
      act(async () => {
        release();
        await held;
      });
  }

  async function whileSaving(
    storage: JournalStorage,
    submit: () => Promise<void>,
    change: () => void,
  ) {
    const letSave = holdSaves(storage);
    await submit();
    act(change);
    await letSave();
  }

  function writeDraftBeforeItsEventArrives(draft: Draft) {
    window.localStorage.setItem("karma.draft.v3", JSON.stringify(draft));
  }

  const withAmericano = (draft: Draft): Draft => ({
    ...draft,
    lines: [...draft.lines, { ...linesOf([americano])[0], lineId: "new" }],
  });

  it("does not cancel an account that gets a new item while it is being saved", async () => {
    const { store, storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    await openAccount();
    await click(button("Cancelar cuenta"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    await whileSaving(
      storage,
      () => click(form.getByRole("button", { name: "Cancelar cuenta" })),
      () => {
        const draft = loadDraft();
        const added = { ...linesOf([americano])[0], lineId: "new" };
        storeDraft({ ...draft, lines: [...draft.lines, added] });
      },
    );
    expect((await form.findByRole("alert")).textContent).toBe(UNSAVED);
    await waitFor(() =>
      expect(form.getByRole("button", { name: "Volver" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(orders(store)["o-1"].status).toBe("open");
    expect(loadDraft()).toMatchObject({ orderId: "o-1" });
    expect(loadDraft().lines).toHaveLength(3);
  });

  it("does not cancel an item whose order is being emptied while it is saved", async () => {
    const { store, storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(onlyLatte, sent, withBrownie),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await whileSaving(
      storage,
      () => click(form.getByRole("button", { name: "Cancelar 1 × Latte" })),
      () => {
        const draft = loadDraft();
        storeDraft({ ...draft, lines: [draft.lines[0]] });
      },
    );
    expect((await form.findByRole("alert")).textContent).toBe(
      "Quitaste partidas sin guardar y la cuenta quedaría vacía. Guarda la cuenta antes de cancelar esta partida.",
    );
    await waitFor(() =>
      expect(form.getByRole("button", { name: "Volver" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    expect(orders(store)["o-1"].lines).toHaveLength(2);
    expect(loadDraft().lines).toHaveLength(1);
  });

  it("sees an item another tab just added even before the browser announces it", async () => {
    const { store, storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    await openAccount();
    await click(button("Cancelar cuenta"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    await whileSaving(
      storage,
      () => click(form.getByRole("button", { name: "Cancelar cuenta" })),
      () => writeDraftBeforeItsEventArrives(withAmericano(loadDraft())),
    );
    expect((await form.findByRole("alert")).textContent).toBe(UNSAVED);
    expect(orders(store)["o-1"].status).toBe("open");
    expect(loadDraft().lines).toHaveLength(3);
  });

  it("still sees the captured items when the browser refuses to store them", async () => {
    const { store, storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    await openAccount();
    await click(button("Cancelar cuenta"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "El cliente se fue");
    const refusal = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
    await whileSaving(
      storage,
      () => click(form.getByRole("button", { name: "Cancelar cuenta" })),
      () => storeDraft(withAmericano(loadDraft())),
    );
    refusal.mockRestore();
    expect((await form.findByRole("alert")).textContent).toBe(UNSAVED);
    expect(orders(store)["o-1"].status).toBe("open");
    expect(loadDraft().lines).toHaveLength(3);
  });

  it("does not subtract a cancelled item twice from an account reopened in another tab", async () => {
    const { store, storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(lattesAndBrownie, sent),
    });
    await openAccount();
    const [line] = loadDraft().lines;
    await cancelInAnotherTab(storage, line.lineId, 1);
    await waitFor(() => expect(orders(store)["o-1"].version).toBe(2));
    const current = orders(store)["o-1"];
    act(() =>
      storeDraft({
        ...loadDraft(),
        baseVersion: current.version,
        lines: current.lines,
      }),
    );
    act(() => removeCancelledLine(current, line.lineId, 1));
    expect(loadDraft().lines.map((each) => [each.name, each.quantity])).toEqual(
      [
        ["Latte", 1],
        ["Brownie", 1],
      ],
    );
  });

  it("drops the empty account warning once the quantity is lowered", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(
        (state) =>
          saveOrder(state, meta("save", sofi), {
            orderId: "o-1",
            header: mesa(3),
            lines: linesOf([latte, 2]),
          }),
        sent,
      ),
    });
    await openAccount();
    await click(button("Cancelar Latte"));
    const form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar uno más" }));
    await click(form.getByRole("button", { name: "Cancelar 2 × Latte" }));
    await form.findByRole("alert");
    await click(form.getByRole("button", { name: "Cancelar uno menos" }));
    expect(form.queryByRole("alert")).toBeNull();
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    await screen.findByText("1 × Latte cancelado de A-0001");
    expect(orders(store)["o-1"].lines[0].quantity).toBe(1);
  });

  it("drops the missing reason warning once the reason is written", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(saved),
    });
    goTo("#/cuentas");
    await click(button("Cancelar A-0001"));
    const form = await dialog();
    await click(form.getByRole("button", { name: "Cancelar cuenta" }));
    await form.findByRole("alert");
    await userEvent.type(form.getByLabelText("Motivo"), "E");
    expect(form.queryByRole("alert")).toBeNull();
  });

  it("does not let the refund change while the void is being saved", async () => {
    const { store, storage } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1")),
    });
    goTo("#/ventas");
    await click(button("Anular A-0001"));
    const form = await dialog();
    const reason = form.getByLabelText("Motivo");
    await userEvent.type(reason, "Cobro duplicado");
    const letSave = holdSaves(storage);
    await click(form.getByRole("button", { name: "Anular venta" }));
    await click(form.getByRole("radio", { name: "Tarjeta manual" }));
    await userEvent.type(reason, " de la mesa");
    expect(form.getByRole("radio", { name: "Efectivo" })).toHaveProperty(
      "checked",
      true,
    );
    expect(reason).toHaveProperty("value", "Cobro duplicado");
    await letSave();
    await screen.findByText(/Venta A-0001 anulada\. .* \(Efectivo\)\./);
    expect(orders(store)["o-1"].saleVoid).toMatchObject({
      reason: "Cobro duplicado",
    });
  });

  it("asks to save the new items before cancelling the only sent one", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(
        (state) =>
          saveOrder(state, meta("save", sofi), {
            orderId: "o-1",
            header: mesa(3),
            lines: linesOf([latte]),
          }),
        sent,
      ),
    });
    await openAccount();
    await click(button(/^Coca Cola/));
    await click(button("Cancelar Latte"));
    let form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    expect(form.getByRole("alert").textContent).toBe(
      "Hay productos nuevos sin guardar. Guarda la cuenta antes de cancelar esta partida.",
    );
    await click(form.getByRole("button", { name: "Volver" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await click(button("Guardar cuenta"));
    await screen.findByText("Cuenta guardada · Mesa 3");

    await openAccount();
    await click(button("Cancelar Latte"));
    form = await dialog();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    await screen.findByText("1 × Latte cancelado de A-0001");
    expect(orders(store)["o-1"].lines.map((line) => line.name)).toEqual([
      "Coca Cola",
    ]);
  });

  it("only asks to return the money once the void is saved", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1", "card")),
    });
    goTo("#/ventas");
    await click(button("Anular A-0001"));
    const form = await dialog();
    expect(screen.queryByText(/Devuelve/)).toBeNull();
    expect(
      form.getByText(/No devuelvas el dinero hasta ver la confirmación\./),
    ).toBeDefined();
    await click(form.getByRole("radio", { name: "Efectivo" }));
    await userEvent.type(form.getByLabelText("Motivo"), "Cobro duplicado");
    await click(form.getByRole("button", { name: "Anular venta" }));
    expect(
      await screen.findByText(
        "Venta A-0001 anulada. Devuelve $50.00 al cliente (Efectivo).",
      ),
    ).toBeDefined();
  });

  it("tells apart two lines of the same product", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(
        (state) =>
          saveOrder(state, today("save"), {
            orderId: "o-1",
            header: mesa(3),
            lines: linesOf([latte], [latte, 1, [amareto]]),
          }),
        sent,
      ),
    });
    await openAccount();
    const second = screen.getAllByRole("button", { name: "Cancelar Latte" })[1];
    const described = document.getElementById(
      second.getAttribute("aria-describedby") ?? "",
    );
    expect(described?.textContent).toBe("Amareto");
    await click(second);
    const form = await dialog();
    expect(form.getByText(/^Amareto · Cuenta A-0001/)).toBeDefined();
    await userEvent.type(form.getByLabelText("Motivo"), "Pedido por error");
    await click(form.getByRole("button", { name: "Cancelar 1 × Latte" }));
    await screen.findByText("1 × Latte cancelado de A-0001");
    goTo("#/ventas");
    const list = screen.getByRole("list", {
      name: "Cancelaciones y anulaciones",
    });
    expect(within(list).getByText("Amareto")).toBeDefined();
  });

  it("shows how a voided sale was refunded", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1", "card")),
    });
    goTo("#/ventas");
    await annul("A-0001", "Cobro duplicado", "Efectivo");
    const list = screen.getByRole("list", {
      name: "Cancelaciones y anulaciones",
    });
    expect(within(list).getByText("Reembolso: Efectivo")).toBeDefined();
    await click(button("Ver ticket de A-0001"));
    const ticket = within(
      await screen.findByRole("article", { name: "Ticket A-0001" }),
    );
    expect(ticket.getByText("Reembolso: Efectivo")).toBeDefined();
  });

  it("starts the refund dialog on the selected method", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith(...soldToday("o-1", "card")),
    });
    goTo("#/ventas");
    await click(button("Anular A-0001"));
    const form = await dialog();
    expect(document.activeElement).toBe(
      form.getByRole("radio", { name: "Tarjeta manual" }),
    );
  });

  it("does not take a trailing space in the customer's name for a change", async () => {
    await renderApp(<App />, {
      as: "admin",
      storage: await storageWith((state) =>
        saveOrder(state, meta("save", sofi), {
          orderId: "o-1",
          header: {
            type: "recoger",
            table: null,
            customer: { name: "Ana ", phone: "5512345678", address: "" },
          },
          lines: mesa3Lines(),
        }),
      ),
    });
    await openAccount();
    act(() => {
      const draft = loadDraft();
      storeDraft({
        ...draft,
        header: {
          ...draft.header,
          customer: { ...draft.header.customer, name: "Ana " },
        },
      });
    });
    await click(button("Cancelar cuenta"));
    expect((await dialog()).getByText("Cancelar cuenta A-0001")).toBeDefined();
  });
});
