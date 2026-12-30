// @vitest-environment node
import { describe, expect, it } from "vitest";
import { accountSummary } from "./accounts.ts";
import { cancelLine, cancelOrder, voidSale } from "./cancellations.ts";
import { closeSale } from "./checkout.ts";
import {
  acknowledgeCancellation,
  advancePreparation,
  kitchenComandas,
  sendComanda,
  timeInStatus,
  urgency,
} from "./comanda.ts";
import { saveOrder, saveOrderChanges } from "./commands.ts";
import { pendingReviews } from "./held-operations.ts";
import { applyBatch, emptyState, replay } from "./journal.ts";
import type {
  Actor,
  CommandBatch,
  PosEvent,
  PosState,
  PreparationStatus,
} from "./journal.ts";
import type { PaymentMethod } from "./payment.ts";
import {
  admin,
  americano,
  brownie,
  capturedOn,
  catalog,
  journalOf,
  latte,
  linesOf,
  luis,
  mesa,
  meta,
  received,
  sofi,
  rejectionOf,
  teNegro,
} from "./testing.ts";

const ana: Actor = { userId: "u-ana", name: "Ana", role: "barra" };

const save =
  (id: string, ...entries: Parameters<typeof linesOf>) =>
  (state: PosState): CommandBatch =>
    saveOrder(state, meta(id, sofi, "10:00"), {
      orderId: "o-1",
      header: mesa(3),
      lines: linesOf(...entries),
    });

const send =
  (id: string, comandaId: string) =>
  (state: PosState): CommandBatch =>
    sendComanda(state, meta(id, sofi, "10:05"), { orderId: "o-1", comandaId });

const advance =
  (id: string, comandaId: string, to: PreparationStatus, time = "10:06") =>
  (state: PosState): CommandBatch =>
    advancePreparation(state, meta(id, sofi, time), { comandaId, to });

const charge =
  (
    id: string,
    method: PaymentMethod,
    receivedCents: number,
    actor = luis,
    time = "10:30",
  ) =>
  (state: PosState): CommandBatch =>
    closeSale(
      state,
      meta(id, actor, time),
      { orderId: "o-1", tipCents: 0, payment: { method, receivedCents } },
      catalog.taxRateBps,
    );

const totalOf = (state: PosState) =>
  accountSummary(state.orders["o-1"], catalog.taxRateBps).totalCents;

const namesOf = (state: PosState) =>
  state.orders["o-1"].lines.map((line) => line.name);

const heldIds = (state: PosState) =>
  pendingReviews(state).map(({ batch }) => batch.commandId);

function onBothDevices(server: readonly CommandBatch[]): PosState[] {
  const reopened = replay(received(server));
  const oneByOne = received(server).reduce(applyBatch, emptyState());
  expect(oneByOne).toEqual(reopened);
  return [reopened, oneByOne];
}

const withAmericano = () =>
  journalOf(emptyState(), [save("abrir", [americano])]);

describe("EVL-206 [A] Detectar el conflicto y conservar las dos versiones", () => {
  it("[A] La segunda edición de la misma cuenta queda en revisión", () => {
    const known = withAmericano();
    const tablet = capturedOn(
      "tablet",
      known,
      save("brownie", [americano], [brownie]),
    );
    const telefono = capturedOn(
      "telefono",
      known,
      save("latte", [americano], [latte]),
    );
    for (const state of onBothDevices([...known, ...tablet, ...telefono])) {
      expect(totalOf(state)).toBe(8800);
      const [held, ...others] = pendingReviews(state);
      expect(others).toEqual([]);
      expect(held.batch).toEqual(telefono[0]);
      expect(held.account?.lines).toEqual(linesOf([americano], [brownie]));
      expect(held.orderId).toBe("o-1");
      expect(held.review).toBeNull();
    }
  });

  it("[A] Las ediciones que siguen a una en revisión también quedan en revisión", () => {
    const known = withAmericano();
    const tablet = capturedOn(
      "tablet",
      known,
      save("brownie", [americano], [brownie]),
    );
    const telefono = capturedOn(
      "telefono",
      known,
      save("latte", [americano], [latte]),
      save("te", [americano], [latte], [teNegro]),
    );
    for (const state of onBothDevices([...known, ...tablet, ...telefono])) {
      expect(namesOf(state)).toEqual(["Americano", "Brownie"]);
      expect(totalOf(state)).toBe(8800);
      expect(heldIds(state)).toEqual(["latte", "te"]);
    }
  });

  it("[A] Varias ediciones seguidas del mismo dispositivo no son un conflicto", () => {
    const known = withAmericano();
    const telefono = capturedOn(
      "telefono",
      known,
      save("latte", [americano], [latte]),
      save("brownie", [americano], [latte], [brownie]),
    );
    for (const state of onBothDevices([...known, ...telefono])) {
      expect(totalOf(state)).toBe(15300);
      expect(pendingReviews(state)).toEqual([]);
    }
  });

  it("[A] Un segundo cobro no reemplaza al primero", () => {
    const known = withAmericano();
    const primera = capturedOn(
      "tablet-1",
      known,
      charge("efectivo", "cash", 5000),
    );
    const segunda = capturedOn(
      "tablet-2",
      known,
      charge("tarjeta", "card", 5000, ana),
    );
    for (const state of onBothDevices([...known, ...primera, ...segunda])) {
      const { sale, status } = state.orders["o-1"];
      expect(status).toBe("paid");
      expect(sale?.paymentId).toBe("efectivo");
      expect(sale?.settlement).toMatchObject({
        method: "cash",
        netCents: 5000,
      });
      expect(pendingReviews(state).map(({ batch }) => batch)).toMatchObject([
        {
          commandId: "tarjeta",
          actor: { name: "Ana" },
          at: "2026-11-15T10:30:00.000-06:00",
          events: [{ settlement: { method: "card", netCents: 5000 } }],
        },
      ]);
    }
  });

  it("keeps the charge the server received first, whatever the clocks say", () => {
    const known = withAmericano();
    const early = capturedOn(
      "tablet",
      known,
      charge("temprano", "card", 5000, luis, "10:20"),
    );
    const late = capturedOn(
      "telefono",
      known,
      charge("tarde", "cash", 5000, ana, "10:40"),
    );
    const lateFirst = replay([...known, ...late, ...early]);
    expect(lateFirst.orders["o-1"].sale?.paymentId).toBe("tarde");
    expect(heldIds(lateFirst)).toEqual(["temprano"]);
    const earlyFirst = replay([...known, ...early, ...late]);
    expect(earlyFirst.orders["o-1"].sale?.paymentId).toBe("temprano");
    expect(heldIds(earlyFirst)).toEqual(["tarde"]);
  });

  it("holds a charge on an account that is already paid, whatever it was based on", () => {
    const paid = journalOf(emptyState(), [
      save("abrir", [americano]),
      charge("efectivo", "cash", 5000),
    ]);
    const [first] = paid[1].events;
    const again: CommandBatch = {
      ...meta("otra-vez", ana, "10:31"),
      events: [{ ...first, baseCommandId: "efectivo" } as PosEvent],
    };
    const state = replay([...paid, again]);
    expect(state.orders["o-1"].sale?.paymentId).toBe("efectivo");
    expect(heldIds(state)).toEqual(["otra-vez"]);
  });

  it("[A] Un cobro sobre una cuenta que ya cambió queda en revisión", () => {
    const known = withAmericano();
    const telefono = capturedOn(
      "telefono",
      known,
      save("latte", [americano], [latte]),
    );
    const tablet = capturedOn("tablet", known, charge("cobro", "cash", 5000));
    for (const state of onBothDevices([...known, ...telefono, ...tablet])) {
      expect(state.orders["o-1"].status).toBe("open");
      expect(totalOf(state)).toBe(11500);
      expect(heldIds(state)).toEqual(["cobro"]);
    }
  });

  it("[A] La misma comanda enviada desde dos dispositivos no se duplica", () => {
    const known = journalOf(emptyState(), [save("abrir", [latte])]);
    const tablet = capturedOn("tablet", known, send("envio-1", "c-1"));
    const telefono = capturedOn("telefono", known, send("envio-2", "c-2"));
    for (const state of onBothDevices([...known, ...tablet, ...telefono])) {
      expect(kitchenComandas(state)).toMatchObject([
        { comandaId: "c-1", lines: [{ name: "Latte", quantity: 1 }] },
      ]);
      expect(state.orders["o-1"].sentQuantities).toEqual({ l1: 1 });
      expect(heldIds(state)).toEqual(["envio-2"]);
    }
  });

  it("[A] Una operación que depende de otra en revisión no detiene a Karma", () => {
    const known = journalOf(emptyState(), [save("abrir", [latte])]);
    const tablet = capturedOn("tablet", known, send("envio-1", "c-1"));
    const telefono = capturedOn(
      "telefono",
      known,
      send("envio-2", "c-2"),
      advance("preparando", "c-2", "preparing"),
    );
    const synced = [...known, ...tablet, ...telefono];
    const later = capturedOn(
      "tablet",
      synced,
      advance("empezar", "c-1", "preparing"),
      save("brownie", [latte], [brownie]),
    );
    for (const state of onBothDevices([...synced, ...later])) {
      expect(heldIds(state)).toEqual(["envio-2", "preparando"]);
      expect(pendingReviews(state)[1].orderId).toBe("o-1");
      expect(state.comandas["c-1"].status).toBe("preparing");
      expect(totalOf(state)).toBe(10300);
    }
  });

  it("[A] Todos los dispositivos llegan al mismo resultado", () => {
    const known = withAmericano();
    const server = [
      ...known,
      ...capturedOn("tablet-1", known, charge("efectivo", "cash", 5000)),
      ...capturedOn("tablet-2", known, charge("tarjeta", "card", 5000, ana)),
    ];
    const [tablet1, tablet2] = onBothDevices(server);
    expect(totalOf(tablet1)).toBe(totalOf(tablet2));
    expect(tablet1.orders["o-1"].sale).toEqual(tablet2.orders["o-1"].sale);
    expect(heldIds(tablet1)).toEqual(["tarjeta"]);
    expect(pendingReviews(tablet1)).toEqual(pendingReviews(tablet2));
  });

  it("[A] Avanzar tarde una comanda no es un conflicto", () => {
    const known = journalOf(emptyState(), [
      save("abrir", [latte]),
      send("envio", "c-1"),
    ]);
    const tablet = capturedOn(
      "tablet",
      known,
      advance("t-preparando", "c-1", "preparing", "10:06"),
      advance("t-lista", "c-1", "ready", "10:10"),
    );
    const telefono = capturedOn(
      "telefono",
      known,
      advance("f-preparando", "c-1", "preparing", "10:12"),
    );
    for (const state of onBothDevices([...known, ...tablet, ...telefono])) {
      const comanda = state.comandas["c-1"];
      expect(comanda.status).toBe("ready");
      expect(comanda.statusHistory).toContainEqual({
        status: "preparing",
        at: "2026-11-15T10:12:00.000-06:00",
        late: true,
      });
      expect(pendingReviews(state)).toEqual([]);
      const now = "2026-11-15T10:13:00.000-06:00";
      expect(timeInStatus(comanda, now)).toEqual([
        { status: "queued", minutes: 1, current: false },
        { status: "preparing", minutes: 4, current: false },
        { status: "ready", minutes: 3, current: true },
      ]);
      expect(urgency(comanda, now)).toBe("overdue");
    }
  });

  it("[A] Las ventas anteriores a este cambio se conservan", () => {
    const before = received(
      journalOf(emptyState(), [
        save("abrir", [americano]),
        send("envio", "c-1"),
        charge("cobro", "cash", 5000),
      ]),
    ).map((batch) => ({
      ...batch,
      events: batch.events.map((event) => {
        const old = { ...event };
        if ("baseCommandId" in old) delete old.baseCommandId;
        if ("table" in old) delete old.table;
        return old;
      }),
    }));
    expect(Object.keys(before[2].events[0]).sort()).toEqual([
      "orderId",
      "settlement",
      "tipCents",
      "totals",
      "type",
    ]);
    expect(JSON.stringify(before)).not.toContain("baseCommandId");
    const state = replay(before);
    expect(state.orders["o-1"]).toMatchObject({
      folio: "A-0001",
      status: "paid",
      sale: { totals: { totalCents: 5000 } },
    });
    expect(pendingReviews(state)).toEqual([]);

    const voided = applyBatch(
      state,
      voidSale(state, meta("anular", admin, "11:00"), {
        orderId: "o-1",
        refundMethod: "cash",
        reason: "Se equivocó",
      }),
    );
    expect(voided.orders["o-1"].status).toBe("void");
    expect(pendingReviews(voided)).toEqual([]);
  });
});

describe("saving on top of a version from another device", () => {
  it("refuses a draft based on an edit that was held, even at the same count of changes", () => {
    const known = journalOf(emptyState(), [save("abrir", [americano])]);
    const phone = capturedOn(
      "telefono",
      known,
      save("latte", [americano], [latte]),
    );
    const { version } = replay([...known, ...phone]).orders["o-1"];
    const synced = replay([
      ...known,
      ...capturedOn("tablet", known, save("brownie", [americano], [brownie])),
      ...phone,
    ]);
    expect(
      rejectionOf(() =>
        saveOrder(synced, meta("te", luis), {
          orderId: "o-1",
          expectedVersion: version,
          header: mesa(3),
          lines: linesOf([americano], [latte], [teNegro]),
        }),
      ),
    ).toBe("account-changed");
  });

  it("records nothing when the account already has that content", () => {
    const state = replay(
      journalOf(emptyState(), [
        save("abrir", [americano, 2, [], "sin azúcar"]),
      ]),
    );
    const again = (quantity: number) =>
      saveOrderChanges(state, meta("otra", luis), {
        orderId: "o-1",
        expectedVersion: "abrir",
        header: mesa(3),
        lines: linesOf([americano, quantity, [], "sin azúcar"]),
      });
    expect(again(2)).toBeNull();
    expect(again(3)?.events[0].type).toBe("order-saved");
    expect(
      rejectionOf(() =>
        saveOrderChanges(state, meta("otra", luis), {
          orderId: "o-1",
          expectedVersion: "vieja",
          header: mesa(3),
          lines: linesOf([americano, 2, [], "sin azúcar"]),
        }),
      ),
    ).toBe("account-changed");
  });
});

describe("what counts as a change to the account", () => {
  const changes: Record<string, (state: PosState) => CommandBatch> = {
    save: save("cambio", [latte], [brownie]),
    send: send("cambio", "c-9"),
    charge: charge("cambio", "card", 6500),
    cancelOrder: (state) =>
      cancelOrder(state, meta("cambio", admin), {
        orderId: "o-1",
        reason: "Se fue",
      }),
  };
  const known = () => journalOf(emptyState(), [save("abrir", [latte])]);

  it.each(Object.keys(changes))("holds an edit made before a %s", (name) => {
    const server = [
      ...known(),
      ...capturedOn("tablet", known(), changes[name]),
      ...capturedOn("telefono", known(), save("tarde", [latte], [teNegro])),
    ];
    expect(heldIds(replay(server))).toEqual(["tarde"]);
  });

  it("holds an edit made before a line was cancelled and a second void", () => {
    const sent = journalOf(emptyState(), [
      save("abrir", [latte, 2]),
      send("envio", "c-1"),
    ]);
    const cancelled = capturedOn("tablet", sent, (state) =>
      cancelLine(state, meta("quitar", admin), {
        orderId: "o-1",
        lineId: "l1",
        quantity: 1,
        reason: "Se equivocó",
      }),
    );
    const edit = capturedOn("telefono", sent, save("tarde", [latte, 3]));
    expect(heldIds(replay([...sent, ...cancelled, ...edit]))).toEqual([
      "tarde",
    ]);

    const paid = journalOf(emptyState(), [
      save("abrir", [americano]),
      charge("cobro", "cash", 5000),
    ]);
    const annul = (id: string) => (state: PosState) =>
      voidSale(state, meta(id, admin), {
        orderId: "o-1",
        refundMethod: "cash",
        reason: id,
      });
    const twice = replay([
      ...paid,
      ...capturedOn("tablet", paid, annul("anular-1")),
      ...capturedOn("telefono", paid, annul("anular-2")),
    ]);
    expect(twice.orders["o-1"].saleVoid?.reason).toBe("anular-1");
    expect(heldIds(twice)).toEqual(["anular-2"]);
  });

  it("does not count advancing a comanda", () => {
    const sent = journalOf(emptyState(), [
      save("abrir", [latte]),
      send("envio", "c-1"),
    ]);
    const server = [
      ...sent,
      ...capturedOn("cocina", sent, advance("p", "c-1", "preparing")),
      ...capturedOn("caja", sent, charge("cobro", "card", 6500)),
    ];
    const state = replay(server);
    expect(state.orders["o-1"].status).toBe("paid");
    expect(pendingReviews(state)).toEqual([]);
  });

  it("decides once for a batch with several changes to the same account", () => {
    const opened = save("abrir", [latte])(emptyState());
    const sent = send("abrir", "c-1")(applyBatch(emptyState(), opened)).events;
    const batch = { ...opened, events: [...opened.events, ...sent] };
    const state = replay([batch]);
    expect(kitchenComandas(state)).toHaveLength(1);
    expect(pendingReviews(state)).toEqual([]);

    const edit = capturedOn("tablet", [batch], save("edita", [latte, 2]));
    const [saved] = capturedOn("telefono", [batch], save("dos", [latte, 3]));
    const [comanda] = capturedOn(
      "telefono",
      [batch, saved],
      send("dos-envio", "c-2"),
    );
    const both = { ...saved, events: [...saved.events, ...comanda.events] };
    const after = replay([batch, ...edit, both]);
    expect(kitchenComandas(after)).toHaveLength(1);
    expect(after.orders["o-1"].lines[0].quantity).toBe(2);
    expect(heldIds(after)).toEqual(["dos"]);
  });
});

describe("comandas that two devices moved at the same time", () => {
  const sent = () =>
    journalOf(emptyState(), [save("abrir", [latte, 2]), send("envio", "c-1")]);
  const cancelAll = (state: PosState) =>
    cancelOrder(state, meta("cancelar", admin, "10:20"), {
      orderId: "o-1",
      reason: "Se fue",
    });
  const acknowledge = (id: string, actor: Actor) => (state: PosState) =>
    acknowledgeCancellation(state, meta(id, actor, "10:21"), {
      comandaId: "c-1",
      cancellationId: state.comandas["c-1"].cancellationId,
    });

  it("keeps a comanda on screen when the cancellation it acknowledges was held", () => {
    const server = [
      ...sent(),
      ...capturedOn("tablet", sent(), save("edita", [latte, 3])),
      ...capturedOn("telefono", sent(), cancelAll, acknowledge("visto", sofi)),
    ];
    const state = replay(server);
    expect(kitchenComandas(state)).toMatchObject([
      { comandaId: "c-1", status: "queued", acknowledged: null },
    ]);
    expect(heldIds(state)).toEqual(["cancelar", "visto"]);
  });

  it("does not acknowledge a cancellation nobody in the kitchen has seen", () => {
    const state = replay([
      ...sent(),
      ...capturedOn("tablet", sent(), (known) => ({
        ...cancelAll(known),
        commandId: "cancelar-primero",
      })),
      ...capturedOn("telefono", sent(), cancelAll, acknowledge("visto", sofi)),
    ]);
    expect(kitchenComandas(state)).toMatchObject([
      { comandaId: "c-1", status: "cancelled", acknowledged: null },
    ]);
    expect(heldIds(state)).toEqual(["cancelar", "visto"]);
  });

  it("has nothing to review when the acknowledged comanda was already served", () => {
    const state = replay([
      ...sent(),
      ...capturedOn(
        "cocina",
        sent(),
        advance("1", "c-1", "preparing"),
        advance("2", "c-1", "ready"),
        advance("3", "c-1", "served"),
      ),
      ...capturedOn("caja", sent(), cancelAll, acknowledge("visto", sofi)),
    ]);
    expect(pendingReviews(state)).toEqual([]);
    expect(state.comandas["c-1"]).toMatchObject({
      status: "served",
      acknowledged: null,
    });
  });

  it("applies acknowledgements recorded before they named their cancellation", () => {
    const cancelled = [...sent(), ...capturedOn("tablet", sent(), cancelAll)];
    const [{ events, ...rest }] = capturedOn(
      "tablet",
      cancelled,
      acknowledge("visto", sofi),
    );
    const old = {
      ...rest,
      events: events.map(() => ({
        type: "cancellation-acknowledged" as const,
        comandaId: "c-1",
      })),
    };
    const state = replay([...cancelled, old]);
    expect(state.comandas["c-1"].acknowledged?.by.name).toBe("Sofi");
    expect(pendingReviews(state)).toEqual([]);
  });

  it("refuses to acknowledge a cancellation other than the one on screen", () => {
    const state = replay([
      ...sent(),
      ...capturedOn("tablet", sent(), cancelAll),
    ]);
    const attempt = (cancellationId: string) =>
      rejectionOf(() =>
        acknowledgeCancellation(state, meta("visto", sofi), {
          comandaId: "c-1",
          cancellationId,
        }),
      );
    expect(attempt("otra")).toBe("cancellation-changed");
    expect(attempt("cancelar")).toBe("not rejected");
  });

  it("keeps the first acknowledgement", () => {
    const cancelled = [...sent(), ...capturedOn("tablet", sent(), cancelAll)];
    const state = replay([
      ...cancelled,
      ...capturedOn("tablet", cancelled, acknowledge("visto-1", sofi)),
      ...capturedOn("telefono", cancelled, acknowledge("visto-2", ana)),
    ]);
    expect(state.comandas["c-1"].acknowledged?.by.name).toBe("Sofi");
    expect(pendingReviews(state)).toEqual([]);
  });

  it("leaves a served comanda served when the account is cancelled later", () => {
    const served = capturedOn(
      "cocina",
      sent(),
      advance("1", "c-1", "preparing"),
      advance("2", "c-1", "ready"),
      advance("3", "c-1", "served"),
    );
    const cancelled = replay([
      ...sent(),
      ...served,
      ...capturedOn("caja", sent(), cancelAll),
    ]);
    expect(cancelled.orders["o-1"].status).toBe("void");
    expect(cancelled.comandas["c-1"].status).toBe("served");

    const oneLess = replay([
      ...sent(),
      ...served,
      ...capturedOn("caja", sent(), (state) =>
        cancelLine(state, meta("quitar", admin), {
          orderId: "o-1",
          lineId: "l1",
          quantity: 1,
          reason: "Se equivocó",
        }),
      ),
    ]);
    expect(oneLess.orders["o-1"].lines[0].quantity).toBe(1);
    expect(oneLess.comandas["c-1"]).toMatchObject({
      status: "served",
      cancelledQuantities: {},
    });
  });

  it("does not bring back a cancelled comanda", () => {
    const state = replay([
      ...sent(),
      ...capturedOn("caja", sent(), cancelAll),
      ...capturedOn("cocina", sent(), advance("1", "c-1", "preparing")),
    ]);
    expect(state.comandas["c-1"].status).toBe("cancelled");
    expect(pendingReviews(state)).toEqual([]);
  });
});
