import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PosStore, createMemoryStorage } from "../data/pos-store.ts";
import { cancelLine, cancelOrder, voidSale } from "../domain/cancellations.ts";
import { closeSale } from "../domain/checkout.ts";
import { sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import type { CommandBatch, PosState } from "../domain/journal.ts";
import { orderTotals } from "../domain/order.ts";
import {
  admin,
  catalog,
  latte,
  linesOf,
  mesa,
  meta,
} from "../domain/testing.ts";
import { App } from "./App.tsx";
import { localIso } from "./clock.ts";
import { renderApp } from "./testing.tsx";

type Step = (state: PosState) => CommandBatch;

const today = (commandId: string) => ({
  ...meta(commandId, admin),
  at: localIso(),
});

const charge: Step = (state) =>
  closeSale(
    state,
    today("charge"),
    {
      orderId: "o-1",
      tipCents: 0,
      payment: {
        method: "card",
        receivedCents: orderTotals(
          state.orders["o-1"].lines,
          catalog.taxRateBps,
        ).totalCents,
      },
    },
    catalog.taxRateBps,
  );

const twoLattesSent: Step[] = [
  (state) =>
    saveOrder(state, today("save"), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf([latte, 2]),
    }),
  (state) =>
    sendComanda(state, today("send"), { orderId: "o-1", comandaId: "c-1" }),
];

const changes: Record<string, Step> = {
  "cancels one item": (state) =>
    cancelLine(state, today("other"), {
      orderId: "o-1",
      lineId: "l1",
      quantity: 1,
      reason: "Se cayó",
    }),
  "cancels the account": (state) =>
    cancelOrder(state, today("other"), {
      orderId: "o-1",
      reason: "El cliente se fue",
    }),
  "charges the account": charge,
  "voids the sale": (state) =>
    voidSale(state, today("other"), {
      orderId: "o-1",
      refundMethod: "cash",
      reason: "Cobro duplicado",
    }),
};

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

async function openAccount() {
  goTo("#/cuentas");
  press("Abrir");
  await screen.findByRole("heading", { name: "Cuenta A-0001" });
}

const dialogs: Record<string, () => Promise<void> | void> = {
  "cancel the account": async () => {
    await openAccount();
    press("Cancelar cuenta");
  },
  "cancel the account from the list": () => {
    goTo("#/cuentas");
    press("Cancelar A-0001");
  },
  "cancel an item": async () => {
    await openAccount();
    press("Cancelar Latte");
  },
  charge: async () => {
    await openAccount();
    press(/^Cobrar/);
    const checkout = within(await screen.findByRole("dialog"));
    fireEvent.click(checkout.getByRole("radio", { name: "Tarjeta manual" }));
    checkout.getByText(/^Cobra \$130\.00 en la terminal/);
  },
  "void the sale": () => {
    goTo("#/ventas");
    press("Anular A-0001");
  },
};

const accountDialogs = Object.keys(dialogs).filter(
  (dialog) => dialog !== "void the sale",
);
const accountChanges = Object.keys(changes).filter(
  (change) => change !== "voids the sale",
);
const cases = [
  ...accountDialogs.flatMap((dialog) =>
    accountChanges.map((change) => ({ dialog, change })),
  ),
  { dialog: "void the sale", change: "voids the sale" },
];

beforeEach(() => window.localStorage.clear());
afterEach(() => goTo(""));

describe("EVL-204 [B] Un diálogo abierto respeta lo que hizo otra pestaña", () => {
  it.each(cases)(
    "[B] $dialog is open and another tab $change",
    async ({ dialog, change }) => {
      const storage = createMemoryStorage();
      const otherTab = await PosStore.open(storage);
      const steps =
        dialog === "void the sale" ? [...twoLattesSent, charge] : twoLattesSent;
      for (const step of steps) await otherTab.run(step);
      const { container } = await renderApp(<App />, { as: "admin", storage });
      await dialogs[dialog]();
      const open = await screen.findByRole("dialog");

      await act(async () => {
        await otherTab.run(changes[change]);
      });
      otherTab.close();

      expect(container.childElementCount).toBeGreaterThan(0);
      const stillPayable = dialog === "charge" && change === "cancels one item";
      const finish = within(open).queryAllByRole("button", {
        name: /^(Cancelar (cuenta|\d)|Registrar pago|Anular venta)/,
      });
      expect(finish).toHaveLength(stillPayable ? 1 : 0);
      if (stillPayable) {
        await waitFor(() =>
          expect(within(open).getByTestId("checkout-due").textContent).toBe(
            "$65.00",
          ),
        );
        expect(open.textContent).toContain("Cobra $65.00 en la terminal");
        expect(open.textContent).not.toContain("Cobra $130.00");
      } else {
        expect(document.body.textContent).not.toMatch(/(Cobra|Devuelve) \$/);
      }
      expect(
        screen.getByRole("region", { name: "Avisos", hidden: true })
          .textContent,
      ).toBe("");
      const notice = within(open).getByRole("alert").textContent;
      expect(notice).toMatch(/otra pantalla|cambió/);
      expect(notice).not.toMatch(/sin guardar/);
    },
  );
});
