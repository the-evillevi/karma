import { describe, expect, it } from "vitest";
import { can, findUserByPinDigest } from "./access.ts";
import type { User } from "./access.ts";
import { closeSale } from "./checkout.ts";
import { saveOrder } from "./commands.ts";
import { applyBatch, emptyState, replay } from "./journal.ts";
import type { Actor, CommandBatch, PosState } from "./journal.ts";
import {
  admin,
  americano,
  journalOf,
  linesOf,
  luis,
  meta,
  mostrador,
  rejectionOf,
  sofi,
} from "./testing.ts";
import {
  activeUser,
  createUser,
  hasActiveAdmin,
  hasRepeatedPin,
  isPin,
  registerAdmin,
  resetAdminPin,
  updateUser,
} from "./users.ts";

const digest = (pin: string) => `huella-${pin}`;

const withAdmin = (state: PosState) =>
  registerAdmin(state, meta("alta-admin", admin), {
    pinDigest: digest("7391"),
  });
const withSofi = (state: PosState) =>
  createUser(state, meta("alta-sofi", admin), {
    userId: sofi.userId,
    name: "Sofi",
    role: "mesero",
    pinDigest: digest("4821"),
  });
const withLuis = (state: PosState) =>
  createUser(state, meta("alta-luis", admin), {
    userId: luis.userId,
    name: "Luis",
    role: "barra",
    pinDigest: digest("2222"),
  });

function cafe(...steps: ((state: PosState) => CommandBatch)[]): PosState {
  return replay(journalOf(emptyState(), [withAdmin, ...steps]));
}

function enter(state: PosState, pin: string): User | null {
  return findUserByPinDigest(state.users, digest(pin));
}

describe("EVL-118 [C] Usuarios", () => {
  it("[C] Admin crea una sub-cuenta con rol y PIN", () => {
    const state = cafe(withSofi);
    expect(
      state.users.map((user) => [user.name, user.role, user.active]),
    ).toEqual([
      ["Admin", "admin", true],
      ["Sofi", "mesero", true],
    ]);
    expect(enter(state, "4821")).toMatchObject({
      name: "Sofi",
      role: "mesero",
    });
  });

  it("[C] Un PIN repetido se rechaza", () => {
    const state = cafe(withLuis);
    const repeated = {
      userId: "u-otra",
      name: "Otra",
      role: "mesero",
      pinDigest: digest("2222"),
    } as const;
    expect(
      rejectionOf(() => createUser(state, meta("c1", admin), repeated)),
    ).toBe("duplicate-pin");
    expect(
      rejectionOf(() =>
        updateUser(cafe(withLuis, withSofi), meta("c2", admin), {
          userId: sofi.userId,
          pinDigest: digest("2222"),
        }),
      ),
    ).toBe("duplicate-pin");
  });

  it("[C] El PIN de una sub-cuenta desactivada sigue apartado", () => {
    const state = cafe(withSofi, (current) =>
      updateUser(current, meta("baja", admin), {
        userId: sofi.userId,
        active: false,
      }),
    );
    expect(
      rejectionOf(() =>
        createUser(state, meta("c1", admin), {
          userId: "u-otra",
          name: "Otra",
          role: "mesero",
          pinDigest: digest("4821"),
        }),
      ),
    ).toBe("duplicate-pin");
  });

  it("[C] Admin cambia el rol de una sub-cuenta", () => {
    const state = cafe(withSofi, (current) =>
      updateUser(current, meta("cambio", admin), {
        userId: sofi.userId,
        role: "barra",
      }),
    );
    const entered = enter(state, "4821");
    expect(entered).toMatchObject({ name: "Sofi", role: "barra" });
    expect(can(entered?.role ?? "", "charge")).toBe(true);
  });

  it("[C] Desactivar una sub-cuenta conserva su historial", () => {
    const sofiInBar: Actor = { ...sofi, role: "barra" };
    const before = {
      ...cafe(withSofi, (current) =>
        updateUser(current, meta("cambio", admin), {
          userId: sofi.userId,
          role: "barra",
        }),
      ),
      lastFolioNumbers: { A: 6 },
    };
    const batches = journalOf(before, [
      (state) =>
        saveOrder(state, meta("guardar", sofiInBar), {
          orderId: "o7",
          header: mostrador,
          lines: linesOf([americano]),
        }),
      (state) =>
        closeSale(
          state,
          meta("cobrar", sofiInBar),
          {
            orderId: "o7",
            tipCents: 0,
            payment: { method: "cash", receivedCents: 100000 },
          },
          1600,
        ),
      (state) =>
        updateUser(state, meta("baja", admin), {
          userId: sofi.userId,
          active: false,
        }),
    ]);
    const state = batches.reduce(applyBatch, before as PosState);
    expect(enter(state, "4821")).toBeNull();
    expect(activeUser(state, sofi.userId)).toBeUndefined();
    expect(state.orders.o7).toMatchObject({
      folio: "A-0007",
      sale: { closedBy: { name: "Sofi" } },
    });
  });

  it.each([luis, sofi])(
    "[C] Sólo Admin administra usuarios ($role)",
    (actor) => {
      const state = cafe(withLuis, withSofi);
      const attempts = [
        () =>
          createUser(state, meta("c1", actor), {
            userId: "u-otra",
            name: "Otra",
            role: "admin",
            pinDigest: digest("5555"),
          }),
        () =>
          updateUser(state, meta("c2", actor), {
            userId: actor.userId,
            role: "admin",
          }),
        () =>
          updateUser(state, meta("c3", actor), {
            userId: luis.userId,
            active: false,
          }),
      ];
      expect(attempts.map(rejectionOf)).toEqual([
        "not-allowed",
        "not-allowed",
        "not-allowed",
      ]);
    },
  );

  it("[C] Siempre queda al menos un Admin activo", () => {
    const state = cafe(withSofi);
    const leave = (changes: { active?: boolean; role?: "barra" }) =>
      rejectionOf(() =>
        updateUser(state, meta("c1", admin), {
          userId: admin.userId,
          ...changes,
        }),
      );
    expect(leave({ active: false })).toBe("last-admin");
    expect(leave({ role: "barra" })).toBe("last-admin");
    const withTwo = cafe(withSofi, (current) =>
      updateUser(current, meta("ascenso", admin), {
        userId: sofi.userId,
        role: "admin",
      }),
    );
    expect(
      rejectionOf(() =>
        updateUser(withTwo, meta("c2", admin), {
          userId: admin.userId,
          active: false,
        }),
      ),
    ).toBe("not rejected");
  });

  it("[C] Una sub-cuenta necesita nombre y no puede ser desconocida", () => {
    const state = cafe(withSofi);
    expect(
      rejectionOf(() =>
        createUser(state, meta("c1", admin), {
          userId: "u-otra",
          name: "  ",
          role: "mesero",
          pinDigest: digest("5555"),
        }),
      ),
    ).toBe("invalid-user-name");
    expect(
      rejectionOf(() =>
        updateUser(state, meta("c2", admin), {
          userId: sofi.userId,
          name: "",
        }),
      ),
    ).toBe("invalid-user-name");
    expect(
      rejectionOf(() =>
        updateUser(state, meta("c3", admin), { userId: "u-nadie", name: "X" }),
      ),
    ).toBe("unknown-user");
  });

  it("creating a user never replaces an existing one", () => {
    expect(
      rejectionOf(() =>
        createUser(cafe(), meta("c1", admin), {
          userId: admin.userId,
          name: "Otra",
          role: "mesero",
          pinDigest: digest("5555"),
        }),
      ),
    ).toBe("duplicate-user");
  });

  it("[C] Un PIN tiene cuatro dígitos", () => {
    expect(["4821", "0000"].map(isPin)).toEqual([true, true]);
    expect(["482", "48210", "48a1", "", " 482"].map(isPin)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("EVL-118 [D] Primer Admin", () => {
  it("[D] En su primer inicio de sesión el Admin define su PIN", () => {
    expect(hasActiveAdmin(emptyState().users)).toBe(false);
    const state = cafe();
    expect(hasActiveAdmin(state.users)).toBe(true);
    expect(enter(state, "7391")).toEqual({
      userId: admin.userId,
      name: "Admin",
      role: "admin",
      pinDigest: digest("7391"),
      active: true,
    });
  });

  it("[D] Con un Admin registrado nadie más se registra como Admin", () => {
    expect(
      rejectionOf(() =>
        registerAdmin(
          cafe(),
          meta("otro", { userId: "u-otro", name: "Otro", role: "admin" }),
          { pinDigest: digest("5555") },
        ),
      ),
    ).toBe("admin-registered");
  });
});

describe("EVL-118 [D] PIN de Admin olvidado", () => {
  const reset = (pin: string) => (state: PosState) =>
    resetAdminPin(state, meta("pin-nuevo", admin), { pinDigest: digest(pin) });

  it("[D] El Admin que olvidó su PIN lo cambia con la cuenta del negocio", () => {
    const state = cafe(withSofi, reset("8264"));
    expect(enter(state, "8264")).toMatchObject({
      userId: admin.userId,
      role: "admin",
    });
    expect(enter(state, "7391")).toBeNull();
    expect(enter(state, "4821")).toMatchObject({ name: "Sofi" });
  });

  it("[D] El PIN nuevo no puede ser el de otra persona", () => {
    expect(rejectionOf(() => reset("4821")(cafe(withSofi)))).toBe(
      "duplicate-pin",
    );
  });

  it.each([{ active: false }, { role: "mesero" } as const])(
    "[D] La cuenta del negocio recupera el acceso de Admin (%o)",
    (loss) => {
      const state = cafe(
        withSofi,
        (current) =>
          updateUser(current, meta("ascenso", admin), {
            userId: sofi.userId,
            role: "admin",
          }),
        (current) =>
          updateUser(current, meta("baja", { ...sofi, role: "admin" }), {
            userId: admin.userId,
            name: "Carlos",
            ...loss,
          }),
        reset("8264"),
      );
      expect(enter(state, "8264")).toMatchObject({
        userId: admin.userId,
        name: "Carlos",
        role: "admin",
        active: true,
      });
    },
  );
});

describe("EVL-209 [B] PIN repetido", () => {
  const person = (userId: string, pin: string, active = true): User => ({
    userId,
    name: "Sofi",
    role: "mesero",
    pinDigest: digest(pin),
    active,
  });

  it("[B] La misma persona creada en dos dispositivos no se une sola", () => {
    const [first, second, other] = [
      person("sofi-1", "4821"),
      person("sofi-2", "4821"),
      person("luis", "2222"),
    ];
    const users = [first, second, other];
    expect(users.filter((user) => hasRepeatedPin(users, user))).toEqual([
      first,
      second,
    ]);
    expect(findUserByPinDigest(users, digest("4821"))).toEqual(first);
  });

  it("stops warning once only one of them is active", () => {
    const users = [person("sofi-1", "4821"), person("sofi-2", "4821", false)];
    expect(users.some((user) => hasRepeatedPin(users, user))).toBe(false);
  });
});
