// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cancelLine, cancelOrder, voidSale } from "./cancellations.ts";
import { closeSale } from "./checkout.ts";
import { advancePreparation, sendComanda } from "./comanda.ts";
import { saveOrder } from "./commands.ts";
import { pendingReviews } from "./held-operations.ts";
import { applyBatch, emptyState, replay } from "./journal.ts";
import type { CommandBatch, OrderHeader, PosState } from "./journal.ts";
import type { PaymentMethod } from "./payment.ts";
import { chargesUnderReview, describeReview, markReviewed } from "./reviews.ts";
import type { Review } from "./reviews.ts";
import { daySummary } from "./sales.ts";
import {
  admin,
  amareto,
  americano,
  brownie,
  capturedOn,
  catalog,
  entrega,
  journalOf,
  latte,
  linesOf,
  luis,
  mesa,
  meta,
  mostrador,
  received,
  rejectionOf,
  sofi,
  teNegro,
} from "./testing.ts";

const ana = { userId: "u-ana", name: "Ana", role: "barra" as const };

const saveAs =
  (id: string, header: OrderHeader, ...entries: Parameters<typeof linesOf>) =>
  (state: PosState): CommandBatch =>
    saveOrder(state, meta(id, sofi, "10:00"), {
      orderId: "o-1",
      header,
      lines: linesOf(...entries),
    });

const save = (id: string, ...entries: Parameters<typeof linesOf>) =>
  saveAs(id, mesa(3), ...entries);

const send = (id: string, comandaId: string) => (state: PosState) =>
  sendComanda(state, meta(id, sofi, "10:05"), { orderId: "o-1", comandaId });

const charge =
  (id: string, method: PaymentMethod, actor = luis, tipCents = 0) =>
  (state: PosState): CommandBatch =>
    closeSale(
      state,
      meta(id, actor, "10:30"),
      {
        orderId: "o-1",
        tipCents,
        payment: { method, receivedCents: 5000 + tipCents },
      },
      catalog.taxRateBps,
    );

function afterBoth(
  known: CommandBatch[],
  first: ((state: PosState) => CommandBatch)[],
  second: ((state: PosState) => CommandBatch)[],
): PosState {
  return replay([
    ...known,
    ...capturedOn("tablet", known, ...first),
    ...capturedOn("telefono", known, ...second),
  ]);
}

const open = (header = mesa(3)) =>
  journalOf(emptyState(), [saveAs("abrir", header, [americano])]);

const chargedTwice = (header = mesa(3), tipCents = 0) =>
  afterBoth(
    open(header),
    [charge("efectivo", "cash", ana)],
    [charge("tarjeta", "card", luis, tipCents)],
  );

const reviewsOf = (state: PosState): Review[] =>
  pendingReviews(state).map((operation) => describeReview(state, operation));

const mark =
  (operationId: string, reason: string, id = "revisar", actor = admin) =>
  (state: PosState): CommandBatch =>
    markReviewed(state, meta(id, actor, "11:00"), { operationId, reason });

describe("EVL-206 [B] Lista de lo que requiere revisión", () => {
  it("[B] Un conflicto se muestra y no se descarta", () => {
    expect(reviewsOf(chargedTwice())).toEqual([
      {
        operationId: "tarjeta",
        account: "A-0001 · Mesa 3",
        what: "Cobro de $50.00",
        at: "2026-11-15T10:30:00.000-06:00",
        by: "Luis",
        applied: {
          notes: ["Cobrada con Efectivo por Ana"],
          lines: [
            { key: "l1", text: "1 × Americano", detail: "", amountCents: 5000 },
          ],
          totalCents: 5000,
        },
        held: {
          notes: ["Tarjeta manual"],
          lines: [],
          totalCents: 5000,
        },
        payment: {
          amountCents: 5000,
          method: "card",
          situation: "already-paid",
          returned: null,
        },
        refund: null,
      },
    ]);
  });

  it("[B] Quien cobró se entera de que su cobro requiere revisión", () => {
    const state = chargedTwice();
    expect(chargesUnderReview(state, luis.userId)).toEqual([
      { operationId: "tarjeta", amountCents: 5000, account: "de la mesa 3" },
    ]);
    expect(chargesUnderReview(state, ana.userId)).toEqual([]);
    expect(
      chargesUnderReview(chargedTwice(mostrador, 500), luis.userId),
    ).toEqual([
      {
        operationId: "tarjeta",
        amountCents: 5500,
        account: "de la cuenta A-0001",
      },
    ]);
  });

  it("[B] Admin marca un conflicto como revisado", () => {
    const before = chargedTwice();
    const batch = mark("tarjeta", " Se devolvieron $50.00 al cliente ")(before);
    const after = applyBatch(before, batch);
    expect(pendingReviews(after)).toEqual([]);
    expect(chargesUnderReview(after, luis.userId)).toEqual([]);
    expect(after.held).toEqual([
      {
        ...before.held[0],
        review: {
          at: "2026-11-15T11:00:00.000-06:00",
          by: admin,
          reason: "Se devolvieron $50.00 al cliente",
        },
      },
    ]);
    expect(after.orders).toEqual(before.orders);
    expect(daySummary(after, "2026-11-15")).toEqual(
      daySummary(before, "2026-11-15"),
    );
    const known = open();
    const elsewhere = replay(
      received([
        ...known,
        ...capturedOn("tablet", known, charge("efectivo", "cash", ana)),
        ...capturedOn("telefono", known, charge("tarjeta", "card")),
        batch,
      ]),
    );
    expect(pendingReviews(elsewhere)).toEqual([]);
  });

  it("[B] Marcar como revisado exige un motivo", () => {
    const state = chargedTwice();
    expect(rejectionOf(() => mark("tarjeta", "  ")(state))).toBe(
      "reason-required",
    );
    expect(pendingReviews(state)).toHaveLength(1);
  });

  it("[B] Barra y Mesero no ven la lista", () => {
    const state = chargedTwice();
    for (const actor of [luis, sofi]) {
      expect(
        rejectionOf(() => mark("tarjeta", "Listo", "r", actor)(state)),
      ).toBe("not-allowed");
    }
  });

  it("refuses to review twice or to review what is not held", () => {
    const state = chargedTwice();
    expect(rejectionOf(() => mark("efectivo", "Listo")(state))).toBe(
      "unknown-review",
    );
    const reviewed = applyBatch(state, mark("tarjeta", "Listo")(state));
    expect(rejectionOf(() => mark("tarjeta", "Otra vez", "r2")(reviewed))).toBe(
      "already-reviewed",
    );
  });

  it("keeps the first review when two devices mark the same operation", () => {
    const state = chargedTwice();
    const after = [
      mark("tarjeta", "Primera", "r1")(state),
      mark("tarjeta", "Segunda", "r2")(state),
    ].reduce(applyBatch, state);
    expect(after.held).toHaveLength(1);
    expect(after.held[0].review?.reason).toBe("Primera");
  });
});

describe("both versions of each kind of operation", () => {
  const only = (state: PosState): Review => {
    const [review, ...others] = reviewsOf(state);
    expect(others).toEqual([]);
    return review;
  };

  it("describes an edit, with the table it moved to", () => {
    const review = only(
      afterBoth(
        open(),
        [save("brownie", [americano], [brownie])],
        [saveAs("latte", mesa(5), [americano], [latte, 2, [amareto]])],
      ),
    );
    expect(review).toMatchObject({
      account: "A-0001 · Mesa 3",
      what: "Edición de la cuenta",
      by: "Sofi",
      applied: { notes: ["Cuenta abierta", "Mesa 3"], totalCents: 8800 },
      held: {
        notes: ["Mesa 5"],
        lines: [
          { text: "1 × Americano", amountCents: 5000 },
          { text: "2 × Latte", detail: "Amareto", amountCents: 15000 },
        ],
        totalCents: 20000,
      },
      payment: null,
    });
  });

  it("describes a charge on an account that changed, with its tip", () => {
    const review = only(
      afterBoth(
        open(),
        [save("latte", [americano], [latte])],
        [charge("cobro", "card", luis, 500)],
      ),
    );
    expect(review).toMatchObject({
      what: "Cobro de $55.00",
      applied: { notes: ["Cuenta abierta"], totalCents: 11500 },
      held: {
        notes: ["Tarjeta manual", "Incluye propina de $5.00"],
        totalCents: 5500,
      },
      payment: {
        amountCents: 5500,
        method: "card",
        situation: "open",
        returned: null,
      },
    });
  });

  it("describes a comanda and the step that depended on it", () => {
    const [comanda, step] = reviewsOf(
      afterBoth(
        open(),
        [send("envio-1", "c-1")],
        [
          send("envio-2", "c-2"),
          (state) =>
            advancePreparation(state, meta("paso", sofi, "10:06"), {
              comandaId: "c-2",
              to: "preparing",
            }),
        ],
      ),
    );
    expect(comanda).toMatchObject({
      what: "Envío a cocina",
      applied: { lines: [{ text: "1 × Americano", detail: "1 en cocina" }] },
      held: {
        notes: [],
        lines: [{ text: "1 × Americano", amountCents: null }],
        totalCents: null,
      },
    });
    expect(step).toMatchObject({
      account: "A-0001 · Mesa 3",
      what: "Comanda: Preparando",
    });
  });

  it("describes cancellations and voids with their reason", () => {
    const cancelAll = (state: PosState) =>
      cancelOrder(state, meta("cancelar", admin), {
        orderId: "o-1",
        reason: "Se fue",
      });
    const edit = save("brownie", [americano], [brownie]);
    expect(only(afterBoth(open(), [edit], [cancelAll]))).toMatchObject({
      what: "Cancelación de la cuenta",
      held: { notes: ["Motivo: Se fue"], lines: [], totalCents: null },
    });
    expect(only(afterBoth(open(), [cancelAll], [edit]))).toMatchObject({
      applied: { notes: ["Cuenta cancelada: Se fue", "Mesa 3"] },
    });

    const annul = (id: string, reason: string) => (state: PosState) =>
      voidSale(state, meta(id, admin), {
        orderId: "o-1",
        refundMethod: "cash",
        reason,
      });
    const paid = journalOf(emptyState(), [
      save("abrir", [americano]),
      charge("cobro", "cash"),
    ]);
    expect(
      only(afterBoth(paid, [annul("a", "Uno")], [annul("b", "Dos")])),
    ).toMatchObject({
      what: "Anulación de la venta",
      applied: { notes: ["Venta anulada: Uno"] },
      held: {
        notes: ["Reembolso: Efectivo", "Motivo: Dos"],
        totalCents: 5000,
      },
    });
  });

  it("names a cancelled product that only the other device had", () => {
    const [, , line] = reviewsOf(
      afterBoth(
        open(),
        [save("brownie", [americano], [brownie])],
        [
          save("latte", [americano], [latte, 2]),
          send("envio", "c-1"),
          (state) =>
            cancelLine(state, meta("quitar", admin), {
              orderId: "o-1",
              lineId: "l2",
              quantity: 1,
              reason: "Se equivocó",
            }),
        ],
      ),
    );
    expect(line).toMatchObject({
      what: "Cancelación de una partida",
      held: {
        notes: ["Motivo: Se equivocó"],
        lines: [{ text: "1 × Latte", amountCents: null }],
      },
    });
  });

  it("names a product that the applied cancellation removed", () => {
    const quit = (id: string) => (state: PosState) =>
      cancelLine(state, meta(id, admin), {
        orderId: "o-1",
        lineId: "l2",
        quantity: 1,
        reason: "Se equivocó",
      });
    const known = journalOf(emptyState(), [
      save("abrir", [americano], [brownie]),
      send("envio", "c-1"),
    ]);
    expect(
      only(afterBoth(known, [quit("quitar-1")], [quit("quitar-2")])).held.lines,
    ).toMatchObject([{ text: "1 × Brownie" }]);
  });

  it("names a cancelled product that only the held comanda had", () => {
    const known = journalOf(emptyState(), [
      save("abrir", [americano], [brownie]),
    ]);
    const [, line] = reviewsOf(
      afterBoth(
        known,
        [save("quitar", [americano])],
        [
          send("envio", "c-1"),
          (state) =>
            cancelLine(state, meta("cancelar", admin), {
              orderId: "o-1",
              lineId: "l2",
              quantity: 1,
              reason: "Se equivocó",
            }),
        ],
      ),
    );
    expect(line.held.lines).toMatchObject([{ text: "1 × Brownie" }]);
  });

  it("tells a charge without a table from the table the account moved to", () => {
    const state = afterBoth(
      open(mostrador),
      [saveAs("mover", mesa(5), [americano])],
      [charge("cobro", "card")],
    );
    expect(only(state).held.notes).toEqual(["Sin mesa", "Tarjeta manual"]);
    expect(chargesUnderReview(state, luis.userId)).toMatchObject([
      { account: "de la cuenta A-0001" },
    ]);
  });

  it("shows the paid amount with its tip on both sides", () => {
    const review = only(
      afterBoth(
        open(),
        [charge("efectivo", "cash", ana, 1000)],
        [charge("tarjeta", "card")],
      ),
    );
    expect(review.applied).toMatchObject({
      notes: ["Cobrada con Efectivo por Ana", "Incluye propina de $10.00"],
      totalCents: 6000,
    });
    expect(review.held.totalCents).toBe(5000);
  });

  it("shows phone and address when they are part of the edit", () => {
    const at = (address: string) => entrega("Ana", "555 123", address);
    const review = only(
      afterBoth(
        open(at("Calle 1")),
        [saveAs("brownie", at("Calle 1"), [americano], [brownie])],
        [saveAs("direccion", at("Calle 99"), [americano])],
      ),
    );
    expect(review.applied?.notes).toEqual([
      "Cuenta abierta",
      "Entrega · Ana",
      "Teléfono: 555 123",
      "Dirección: Calle 1",
    ]);
    expect(review.held.notes).toEqual([
      "Entrega · Ana",
      "Teléfono: 555 123",
      "Dirección: Calle 99",
    ]);
  });

  it("names the table where the charge was made, even if the account moved", () => {
    const state = afterBoth(
      open(),
      [saveAs("mover", mesa(5), [americano])],
      [charge("cobro", "card")],
    );
    expect(chargesUnderReview(state, luis.userId)).toMatchObject([
      { account: "de la mesa 3" },
    ]);
    expect(only(state)).toMatchObject({
      account: "A-0001 · Mesa 5",
      held: { notes: ["Mesa 3", "Tarjeta manual"] },
    });
  });
});

describe("an account that keeps changing after the conflict", () => {
  it("shows where the account is now next to what was kept then", () => {
    const known = open();
    const server = [
      ...known,
      ...capturedOn("tablet", known, save("brownie", [americano], [brownie])),
      ...capturedOn("telefono", known, save("latte", [americano], [latte])),
    ];
    const moved = replay([
      ...server,
      ...capturedOn(
        "tablet",
        server,
        saveAs("mover", mesa(5), [americano], [brownie], [teNegro]),
      ),
    ]);
    expect(reviewsOf(moved)[0].applied).toMatchObject({
      notes: ["Cuenta abierta", "Mesa 3", "Ahora: Mesa 5 · $133.00"],
      totalCents: 8800,
    });
  });
});

describe("what to do with a held payment", () => {
  const annul =
    (id: string, refundMethod: PaymentMethod) => (state: PosState) =>
      voidSale(state, meta(id, admin, "11:00"), {
        orderId: "o-1",
        refundMethod,
        reason: "Se equivocó",
      });
  const reviewOf = (state: PosState, operationId: string) =>
    reviewsOf(state).find((review) => review.operationId === operationId);

  it("keeps the second charge in sight when the first is voided later", () => {
    const state = chargedTwice();
    const voided = applyBatch(state, annul("anular", "cash")(state));
    expect(reviewOf(voided, "tarjeta")).toMatchObject({
      applied: {
        notes: [
          "Cobrada con Efectivo por Ana",
          "Ahora: Venta anulada: Se equivocó",
        ],
      },
      payment: { amountCents: 5000, method: "card", situation: "closed" },
    });
  });

  it("does not ask to return a charge its own device already voided", () => {
    const state = afterBoth(
      open(),
      [charge("efectivo", "cash", ana)],
      [charge("tarjeta", "card"), annul("anular", "card")],
    );
    expect(reviewOf(state, "tarjeta")?.payment?.returned).toEqual({
      amountCents: 5000,
      method: "card",
      missingCents: 0,
      by: "Admin",
    });
    expect(reviewOf(state, "anular")).toMatchObject({
      what: "Anulación de la venta",
      held: {
        notes: [
          "Del cobro de $50.00 con Tarjeta manual",
          "Reembolso: Tarjeta manual",
          "Motivo: Se equivocó",
        ],
      },
    });
  });

  it("says which part of a charge its own device returned", () => {
    const state = afterBoth(
      open(),
      [charge("efectivo", "cash", ana)],
      [charge("tarjeta", "card", luis, 1000), annul("anular", "cash")],
    );
    expect(reviewOf(state, "tarjeta")?.payment).toEqual({
      amountCents: 6000,
      method: "card",
      situation: "already-paid",
      returned: {
        amountCents: 5000,
        method: "cash",
        missingCents: 1000,
        by: "Admin",
      },
    });
  });

  it("warns when the account was charged after the held payment", () => {
    const known = open();
    const server = [
      ...known,
      ...capturedOn("telefono", known, save("latte", [americano], [latte])),
      ...capturedOn("tablet", known, charge("cobro-1", "card")),
    ];
    const state = replay([
      ...server,
      ...capturedOn("telefono", server, (current) =>
        closeSale(
          current,
          meta("cobro-2", ana, "10:40"),
          {
            orderId: "o-1",
            tipCents: 0,
            payment: { method: "cash", receivedCents: 11500 },
          },
          catalog.taxRateBps,
        ),
      ),
    ]);
    expect(reviewOf(state, "cobro-1")).toMatchObject({
      applied: {
        notes: ["Cuenta abierta", "Ahora: Cobrada con Efectivo por Ana"],
      },
      payment: { situation: "paid-later" },
    });
  });
});
