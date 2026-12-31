import { useState } from "react";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PosStore, createMemoryStorage } from "../data/pos-store.ts";
import { cancelOrder, voidSale } from "../domain/cancellations.ts";
import { closeSale } from "../domain/checkout.ts";
import { sendComanda } from "../domain/comanda.ts";
import { saveOrder } from "../domain/commands.ts";
import { emptyState, replay } from "../domain/journal.ts";
import type { Actor, CommandBatch, PosState } from "../domain/journal.ts";
import type { PaymentMethod } from "../domain/payment.ts";
import { markReviewed } from "../domain/reviews.ts";
import {
  admin,
  americano,
  capturedOn,
  catalog,
  journalOf,
  latte,
  linesOf,
  mesa,
  meta,
} from "../domain/testing.ts";
import type { JournalStorage } from "../data/pos-store.ts";
import { App } from "./App.tsx";
import { localIso } from "./clock.ts";
import { VoidSaleDialog } from "./cancel/VoidSaleDialog.tsx";
import { PILOT_USERS, renderApp, typePin, usersBatch } from "./testing.tsx";

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

beforeEach(() => window.localStorage.clear());
afterEach(() => goTo(""));

const luis: Actor = { userId: "u-barra", name: "Luis", role: "barra" };
const users = PILOT_USERS.map((user) =>
  user.userId === luis.userId ? { ...user, name: luis.name } : user,
);

const charge =
  (id: string, method: PaymentMethod, actor: Actor) =>
  (state: PosState): CommandBatch =>
    closeSale(
      state,
      meta(id, actor, "10:30"),
      { orderId: "o-1", tipCents: 0, payment: { method, receivedCents: 5000 } },
      catalog.taxRateBps,
    );

function chargedTwice(): CommandBatch[] {
  const known = journalOf(emptyState(), [
    (state) =>
      saveOrder(state, meta("abrir", luis), {
        orderId: "o-1",
        header: mesa(3),
        lines: linesOf([americano]),
      }),
  ]);
  return [
    usersBatch(users),
    ...known,
    ...capturedOn("tablet-1", known, charge("efectivo", "cash", admin)),
    ...capturedOn("tablet-2", known, charge("tarjeta", "card", luis)),
  ];
}

const inReview = () => createMemoryStorage(chargedTwice());
const click = (element: HTMLElement) => userEvent.click(element);
const link = () => screen.queryByRole("link", { name: /Requiere revisión/ });
const item = () =>
  screen.findByRole("listitem", { name: "Cobro de $50.00 · A-0001 · Mesa 3" });
const NOTICE =
  "Tu cobro de $50.00 de la mesa 3 requiere revisión. Avisa al Admin.";

async function openReviewDialog() {
  await click(
    within(await item()).getByRole("button", { name: "Marcar como revisado" }),
  );
  return within(await screen.findByRole("dialog"));
}

describe("EVL-206 [B] Requiere revisión en pantalla", () => {
  it("[B] Un conflicto se muestra y no se descarta", async () => {
    await renderApp(<App />, { as: "admin", storage: inReview() });
    expect(link()?.textContent).toBe("Requiere revisión 1");
    goTo("#/revision");
    expect(
      screen.getByRole("heading", { level: 1, name: "Requiere revisión" }),
    ).toBeDefined();
    const shown = within(await item());
    expect(shown.getByText("Cobro de $50.00")).toBeDefined();
    expect(shown.getByText("A-0001 · Mesa 3")).toBeDefined();
    expect(shown.getByText("Luis · 15 nov 10:30")).toBeDefined();
    const applied = shown.getByRole("group", { name: "Quedó en la cuenta" });
    expect(applied.textContent).toContain("1 × Americano");
    expect(applied.textContent).toContain("Cobrada con Efectivo por Admin");
    const held = shown.getByRole("group", { name: "No se aplicó" });
    expect(held.textContent).toContain("Tarjeta manual");
    expect(held.textContent).toContain("$50.00");
  });

  it("[B] Quien cobró se entera de que su cobro requiere revisión", async () => {
    const storage = createMemoryStorage(chargedTwice().slice(0, -1));
    await renderApp(<App />, { as: "barra", storage });
    expect(screen.queryByText(NOTICE)).toBeNull();
    const [last] = chargedTwice().slice(-1);
    await act(() => storage.append(last));
    expect(await screen.findByText(NOTICE)).toBeDefined();
    goTo("#/cocina");
    expect(screen.getByText(NOTICE)).toBeDefined();
  });

  it("does not show the charge of someone else", async () => {
    await renderApp(<App />, { as: "mesero", storage: inReview() });
    expect(screen.queryByText(/requiere revisión/)).toBeNull();
  });

  it("[B] Admin marca un conflicto como revisado", async () => {
    const storage = inReview();
    const other = await PosStore.open(storage);
    const { store } = await renderApp(<App />, { as: "admin", storage });
    const { orders } = store.getState();
    goTo("#/revision");
    const dialog = await openReviewDialog();
    expect(
      dialog.getByText(
        "Pregunta a Luis si este cobro ya se devolvió. Si no, devuelve $50.00 al cliente (Tarjeta manual) y anótalo en el motivo. No anules la venta: el primer pago es válido.",
      ),
    ).toBeDefined();
    await userEvent.type(
      dialog.getByLabelText("Motivo"),
      "Se devolvieron $50.00 al cliente",
    );
    await click(dialog.getByRole("button", { name: "Marcar como revisado" }));
    expect(await screen.findByText("Nada requiere revisión")).toBeDefined();
    expect(link()?.textContent).toBe("Requiere revisión");
    expect(store.getState().orders).toEqual(orders);
    for (const { held } of [store.getState(), other.getState()]) {
      expect(held).toMatchObject([
        {
          batch: { commandId: "tarjeta" },
          review: {
            by: { name: "Admin" },
            reason: "Se devolvieron $50.00 al cliente",
          },
        },
      ]);
    }
    other.close();
  });

  it("says the tip is missing when its device returned only the sale", async () => {
    const known = chargedTwice().slice(0, 2);
    const storage = createMemoryStorage([
      ...known,
      ...capturedOn("tablet-1", known, charge("efectivo", "cash", admin)),
      ...capturedOn(
        "tablet-2",
        known,
        (state) =>
          closeSale(
            state,
            meta("tarjeta", luis),
            {
              orderId: "o-1",
              tipCents: 1000,
              payment: { method: "card", receivedCents: 6000 },
            },
            catalog.taxRateBps,
          ),
        (state) =>
          voidSale(state, meta("anular", admin), {
            orderId: "o-1",
            refundMethod: "cash",
            reason: "Doble",
          }),
      ),
    ]);
    await renderApp(<App />, { as: "admin", storage });
    goTo("#/revision");
    const [charged] = await screen.findAllByRole("button", {
      name: "Marcar como revisado",
    });
    await click(charged);
    expect(
      within(await screen.findByRole("dialog")).getByText(
        "Al anular este cobro se indicó devolver $50.00 (Efectivo). Pregunta a Admin si el cliente ya los recibió. Si no, devuélvelos y anótalo en el motivo. La propina de $10.00 no se incluyó: si el cliente pagó dos veces, devuélvela también.",
      ),
    ).toBeDefined();
  });

  it.each([
    [
      "the sale is still paid",
      false,
      "Al anular se indicó devolver $50.00 (Efectivo), pero la venta sigue cobrada. Pregunta a Admin si el cliente ya los recibió. Si es así, anúlala en Ventas de hoy con reembolso en Efectivo y no entregues el dinero otra vez. Si la venta es de otro día, anótalo en el motivo.",
    ],
    [
      "the sale was already voided",
      true,
      "La venta ya estaba anulada. Revisa si se devolvieron $50.00 (Efectivo) dos veces y anótalo en el motivo.",
    ],
  ])(
    "says what happened to the refund of a held void when %s",
    async (_case, voidedFirst, advice) => {
      const known = chargedTwice().slice(0, 3);
      const annul = (id: string) => (state: PosState) =>
        voidSale(state, meta(id, admin), {
          orderId: "o-1",
          refundMethod: "cash",
          reason: "Se equivocó",
        });
      const send = (state: PosState) =>
        sendComanda(state, meta("envio", luis), {
          orderId: "o-1",
          comandaId: "c-1",
        });
      const storage = createMemoryStorage([
        ...known,
        ...capturedOn("telefono", known, voidedFirst ? annul("uno") : send),
        ...capturedOn("tablet", known, annul("dos")),
      ]);
      await renderApp(<App />, { as: "admin", storage });
      goTo("#/revision");
      await click(
        await screen.findByRole("button", { name: "Marcar como revisado" }),
      );
      expect(
        within(await screen.findByRole("dialog")).getByText(advice),
      ).toBeDefined();
    },
  );

  it("[B] Marcar como revisado exige un motivo", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: inReview(),
    });
    goTo("#/revision");
    const dialog = await openReviewDialog();
    await click(dialog.getByRole("button", { name: "Marcar como revisado" }));
    expect((await dialog.findByRole("alert")).textContent).toBe(
      "Escribe el motivo.",
    );
    await click(dialog.getByRole("button", { name: "Volver" }));
    expect(await item()).toBeDefined();
    expect(store.getState().held[0].review).toBeNull();
  });

  it("[B] Barra y Mesero no ven la lista", async () => {
    goTo("#/revision");
    for (const role of ["barra", "mesero"] as const) {
      const { unmount } = await renderApp(<App />, {
        as: role,
        storage: inReview(),
      });
      expect(link()).toBeNull();
      expect(
        screen.queryByRole("heading", { name: "Requiere revisión" }),
      ).toBeNull();
      expect(
        screen
          .getByRole("link", { name: "Venta" })
          .getAttribute("aria-current"),
      ).toBe("page");
      unmount();
    }
  });

  it("tells an Admin who charged where to review it", async () => {
    const mine = chargedTwice();
    const known = mine.slice(0, 2);
    const storage = createMemoryStorage([
      ...known,
      ...capturedOn("tablet-1", known, charge("efectivo", "cash", luis)),
      ...capturedOn("tablet-2", known, charge("tarjeta", "card", admin)),
    ]);
    await renderApp(<App />, { as: "admin", storage });
    expect(
      screen.getByText("Tu cobro de $50.00 de la mesa 3 requiere revisión."),
    ).toBeDefined();
    expect(screen.queryByText(/Avisa al Admin/)).toBeNull();
  });

  it("warns that the account is still open when its payment was held", async () => {
    const known = chargedTwice().slice(0, 2);
    const storage = createMemoryStorage([
      ...known,
      ...capturedOn("telefono", known, (state) =>
        saveOrder(state, meta("latte", luis), {
          orderId: "o-1",
          header: mesa(3),
          lines: linesOf([americano], [latte]),
        }),
      ),
      ...capturedOn("tablet-2", known, charge("tarjeta", "card", luis)),
    ]);
    await renderApp(<App />, { as: "admin", storage });
    goTo("#/revision");
    const dialog = await openReviewDialog();
    expect(
      dialog.getByText(
        "Se recibieron $50.00 (Tarjeta manual) y la cuenta sigue abierta. Aclara ese pago antes de cobrarla y anótalo en el motivo.",
      ),
    ).toBeDefined();
  });

  it("keeps the notices short when many charges need review", async () => {
    const batches = ["o-1", "o-2", "o-3", "o-4"].flatMap((orderId, index) => {
      const at = (id: string) => `${id}-${orderId}`;
      const pay = (id: string, actor: Actor) => (state: PosState) =>
        closeSale(
          state,
          meta(at(id), actor),
          {
            orderId,
            tipCents: 0,
            payment: { method: "card", receivedCents: 5000 },
          },
          catalog.taxRateBps,
        );
      const known = journalOf(
        { ...emptyState(), lastFolioNumbers: { A: index } },
        [
          (state) =>
            saveOrder(state, meta(at("abrir"), luis), {
              orderId,
              header: mesa(index + 1),
              lines: linesOf([americano]),
            }),
        ],
      );
      return [
        ...known,
        ...capturedOn("tablet-1", known, pay("primero", admin)),
        ...capturedOn("tablet-2", known, pay("segundo", luis)),
      ];
    });
    await renderApp(<App />, {
      as: "barra",
      storage: createMemoryStorage([usersBatch(users), ...batches]),
    });
    const notices = screen
      .getAllByText(/requieren? revisión/)
      .map((notice) => notice.textContent);
    expect(notices).toEqual([
      "Tu cobro de $50.00 de la mesa 1 requiere revisión. Avisa al Admin.",
      "Tu cobro de $50.00 de la mesa 2 requiere revisión. Avisa al Admin.",
      "Otros 2 cobros tuyos requieren revisión. Avisa al Admin.",
    ]);
  });

  it("closes the review when another device already did it", async () => {
    const { store } = await renderApp(<App />, {
      as: "admin",
      storage: inReview(),
    });
    goTo("#/revision");
    const dialog = await openReviewDialog();
    await act(() =>
      store.commit(
        markReviewed(store.getState(), meta("otra", admin, "11:00"), {
          operationId: "tarjeta",
          reason: "Ya se devolvió",
        }),
      ),
    );
    await waitFor(() =>
      expect(dialog.getByRole("alert").textContent).toBe(
        "Esto ya se marcó como revisado en otra pantalla.",
      ),
    );
    expect(
      dialog.queryByRole("button", { name: "Marcar como revisado" }),
    ).toBeNull();
    await click(dialog.getByRole("button", { name: "Volver" }));
    expect(await screen.findByText("Nada requiere revisión")).toBeDefined();
  });

  it("removes the notice once Admin reviewed the charge", async () => {
    const { store } = await renderApp(<App />, { storage: inReview() });
    await typePin("2222");
    expect(await screen.findByText(NOTICE)).toBeDefined();
    await act(() =>
      store.commit(
        markReviewed(store.getState(), meta("otra", admin, "11:00"), {
          operationId: "tarjeta",
          reason: "Ya se devolvió",
        }),
      ),
    );
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});

describe("voiding a sale whose payment was replaced", () => {
  it("does not reopen for a later payment of the same account", async () => {
    const today = (id: string, actor: Actor) => ({
      ...meta(id, actor),
      at: localIso(new Date()),
    });
    const pay = (id: string, receivedCents: number) => (state: PosState) =>
      closeSale(
        state,
        today(id, luis),
        {
          orderId: "o-1",
          tipCents: 0,
          payment: { method: "card", receivedCents },
        },
        catalog.taxRateBps,
      );
    const start = chargedTwice().slice(0, 2);
    const [first] = capturedOn("tablet", start, pay("tarjeta", 5000));
    const [edit] = capturedOn("telefono", start, (state) =>
      saveOrder(state, today("latte", admin), {
        orderId: "o-1",
        header: mesa(3),
        lines: linesOf([americano], [latte]),
      }),
    );
    const reopened = [...start, edit, first];
    const [second] = capturedOn("telefono", reopened, pay("efectivo", 11500));

    let stored = [...start, first];
    let notify!: () => void;
    const storage: JournalStorage = {
      ...createMemoryStorage(),
      load: async () => structuredClone(stored),
      count: async () => stored.length,
      subscribe: (listener) => {
        notify = () => listener(second, -1);
        return () => {};
      },
    };
    const { store } = await renderApp(<App />, { as: "admin", storage });
    goTo("#/ventas");
    await click(screen.getByRole("button", { name: "Anular A-0001" }));
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Anular venta",
      }),
    ).toBeDefined();

    stored = reopened;
    act(() => notify());
    await waitFor(() =>
      expect(store.getState().orders["o-1"].status).toBe("open"),
    );
    stored = [...reopened, second];
    act(() => notify());
    await waitFor(() =>
      expect(store.getState().orders["o-1"].status).toBe("paid"),
    );
    expect(screen.queryByRole("button", { name: "Anular venta" })).toBeNull();
  });

  it("asks to review the account instead of voiding the other payment", async () => {
    const known = chargedTwice();
    const paidBy = (charged: CommandBatch) =>
      replay([...known.slice(0, 2), charged]).orders["o-1"];
    const [first, second] = known.slice(-2).map(paidBy);
    function Screen() {
      const [order, setOrder] = useState(second);
      return (
        <>
          <button onClick={() => setOrder(first)}>Llega el otro cobro</button>
          {order.sale && (
            <VoidSaleDialog
              order={order}
              sale={order.sale}
              openedPaymentId="tarjeta"
              returnFocus={document.body}
              onClose={() => {}}
            />
          )}
        </>
      );
    }
    await renderApp(<Screen />, { as: "admin", storage: inReview() });
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Anular venta" })).toBeDefined();
    fireEvent.click(screen.getByText("Llega el otro cobro"));
    expect(dialog.getByRole("alert").textContent).toBe(
      "El cobro de esta cuenta cambió en otra pantalla. Vuelve y revísalo antes de anular.",
    );
    expect(dialog.queryByRole("button", { name: "Anular venta" })).toBeNull();
  });
});

describe("acknowledging a cancellation that was replaced", () => {
  it("does not acknowledge a cancellation the kitchen has not seen", async () => {
    const known = [
      ...chargedTwice().slice(0, 2),
      ...capturedOn("tablet-1", chargedTwice().slice(0, 2), (state) =>
        sendComanda(state, meta("envio", luis), {
          orderId: "o-1",
          comandaId: "c-1",
        }),
      ),
    ];
    const cancel = (id: string, deviceId: string) =>
      capturedOn(deviceId, known, (state) =>
        cancelOrder(state, meta(id, admin), {
          orderId: "o-1",
          reason: "Se fue",
        }),
      );
    let stored = [...known, ...cancel("vista", "tablet-1")];
    const storage: JournalStorage = {
      ...createMemoryStorage(),
      load: async () => structuredClone(stored),
      count: async () => stored.length,
      subscribe: () => () => {},
    };
    const { store } = await renderApp(<App />, { as: "barra", storage });
    goTo("#/cocina");
    const seen = await screen.findByRole("button", { name: /Enterado/ });
    stored = [
      ...known,
      ...cancel("nueva", "tablet-2"),
      ...cancel("vista", "tablet-1"),
    ];
    await click(seen);
    expect(
      await screen.findByText(
        "La cancelación de esta comanda cambió. Revísala y vuelve a confirmar.",
      ),
    ).toBeDefined();
    expect(store.getState().comandas["c-1"]).toMatchObject({
      cancellationId: "nueva",
      acknowledged: null,
    });
  });
});
