// @vitest-environment node
import { describe, expect, it } from "vitest";
import { saveOrder } from "./commands.ts";
import { folioLetterOf, registerDevice } from "./devices.ts";
import { applyBatch, emptyState, replay } from "./journal.ts";
import type { Actor, CommandBatch, PosState } from "./journal.ts";
import {
  admin,
  americano,
  linesOf,
  luis,
  meta,
  mostrador,
  received,
  rejectionOf,
  sofi,
} from "./testing.ts";

function device(deviceId: string, start: PosState = emptyState()) {
  let state = start;
  const journal: CommandBatch[] = [];
  let operations = 0;
  const on = (actor: Actor) => {
    operations += 1;
    return { ...meta(`${deviceId}-${operations}`, actor), deviceId };
  };
  function apply(batch: CommandBatch | null) {
    if (batch === null) return;
    journal.push(batch);
    state = applyBatch(state, batch);
  }
  return {
    journal,
    state: () => state,
    hear: (batches: CommandBatch[]) => {
      for (const batch of received(batches)) state = applyBatch(state, batch);
    },
    register: (letter: string) =>
      apply(registerDevice(state, on(admin), { letter })),
    newAccount: () => {
      const orderId = `${deviceId}-cuenta-${operations}`;
      apply(
        saveOrder(state, on(sofi), {
          orderId,
          header: mostrador,
          lines: linesOf([americano]),
        }),
      );
      return state.orders[orderId].folio;
    },
  };
}

function withAccounts(name: string, letter: string, count: number) {
  const subject = device(name);
  subject.register(letter);
  for (let index = 0; index < count; index += 1) subject.newAccount();
  return subject;
}

describe("EVL-208 [B] Letra de folio por dispositivo", () => {
  it("[B] Cada dispositivo usa su propia letra", () => {
    const tablet = device("tablet");
    tablet.register("A");
    const phone = device("telefono");
    phone.register("B");
    expect(phone.newAccount()).toBe("B-0001");
    expect(tablet.newAccount()).toBe("A-0001");
  });

  it("[B] Sin internet no se repiten folios", () => {
    const tablet = withAccounts("tablet", "A", 4);
    const phone = withAccounts("telefono", "B", 4);
    tablet.hear(phone.journal);
    phone.hear(tablet.journal);
    expect(tablet.newAccount()).toBe("A-0005");
    expect(phone.newAccount()).toBe("B-0005");
  });

  it("[B] Los folios que ya existen no cambian", () => {
    const phone = device("telefono");
    expect([phone.newAccount(), phone.newAccount()]).toEqual([
      "A-0001",
      "A-0002",
    ]);
    phone.register("B");
    expect(phone.newAccount()).toBe("B-0001");
    const folios = Object.values(replay(phone.journal).orders).map(
      ({ folio }) => folio,
    );
    expect(folios).toEqual(["A-0001", "A-0002", "B-0001"]);
  });

  it("[B] Iniciar sesión otra vez conserva la letra", () => {
    const phone = withAccounts("telefono", "B", 2);
    const before = phone.state();
    phone.register("B");
    expect(phone.state()).toBe(before);
    expect(phone.newAccount()).toBe("B-0003");
  });

  it("keeps the folio of an account that is saved again", () => {
    const phone = device("telefono");
    phone.newAccount();
    const [orderId] = Object.keys(phone.state().orders);
    phone.register("B");
    const again = saveOrder(phone.state(), meta("otra-vez", sofi), {
      orderId,
      header: mostrador,
      lines: linesOf([americano, 2]),
    });
    expect(applyBatch(phone.state(), again).orders[orderId].folio).toBe(
      "A-0001",
    );
  });

  it("counts apart the letters of the device 27 and later", () => {
    const device27 = withAccounts("equipo-27", "AA", 1);
    const tablet = withAccounts("tablet", "A", 3);
    device27.hear(tablet.journal);
    expect(device27.newAccount()).toBe("AA-0002");
  });

  it("knows the letter of each registered device", () => {
    const phone = withAccounts("telefono", "B", 0);
    expect(folioLetterOf(phone.state(), "telefono")).toBe("B");
    expect(folioLetterOf(phone.state(), "tablet")).toBeNull();
    expect(folioLetterOf(phone.state(), "toString")).toBeNull();
  });

  it("only lets the Admin register a device", () => {
    const rejection = rejectionOf(() =>
      registerDevice(emptyState(), meta("op-1", luis), { letter: "B" }),
    );
    expect(rejection).toBe("not-allowed");
  });
});
