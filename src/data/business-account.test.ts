import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCOUNT_KEY,
  AccountSignInError,
  BusinessAccount,
} from "./business-account.ts";
import type { Authenticate } from "./business-account.ts";
import { supabaseAuthenticate } from "./supabase-auth.ts";

const carlos = { accountId: "cuenta-1", email: "carlos@ejemplo.com" };

function accountWith(authenticate: Authenticate = async () => carlos) {
  return new BusinessAccount(window.localStorage, authenticate);
}

function reasonOf(attempt: Promise<unknown>) {
  return attempt.then(
    () => "signed in",
    (error: unknown) =>
      error instanceof AccountSignInError ? error.reason : error,
  );
}

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("EVL-118 [D] Cuenta del negocio en el dispositivo", () => {
  it("starts signed out and remembers the account across reloads", async () => {
    const account = accountWith();
    expect(account.current()).toBeNull();
    const heard = vi.fn();
    account.subscribe(heard);
    await account.signIn("carlos@ejemplo.com", "secreta");
    expect(account.current()).toEqual(carlos);
    expect(account.current()).toBe(account.current());
    expect(heard).toHaveBeenCalledTimes(1);
    expect(accountWith().current()).toEqual(carlos);
  });

  it("never stores the password", async () => {
    await accountWith().signIn("carlos@ejemplo.com", "muy-secreta");
    expect(JSON.stringify({ ...window.localStorage })).not.toContain(
      "muy-secreta",
    );
  });

  it("stays signed out when the sign-in fails", async () => {
    const account = accountWith(async () => {
      throw new AccountSignInError("wrong-credentials");
    });
    expect(await reasonOf(account.signIn("a@b.mx", "x"))).toBe(
      "wrong-credentials",
    );
    expect(account.current()).toBeNull();
  });

  it("confirms the device's own account without changing the record", async () => {
    const account = accountWith();
    await account.signIn("carlos@ejemplo.com", "secreta");
    const heard = vi.fn();
    account.subscribe(heard);
    expect(await account.confirm("carlos@ejemplo.com", "secreta")).toEqual(
      carlos,
    );
    expect(heard).not.toHaveBeenCalled();
  });

  it("does not confirm another account or a device without one", async () => {
    await accountWith().signIn("carlos@ejemplo.com", "secreta");
    const other = accountWith(async () => ({
      accountId: "cuenta-2",
      email: "otra@ejemplo.com",
    }));
    expect(await reasonOf(other.confirm("otra@ejemplo.com", "x"))).toBe(
      "other-account",
    );
    expect(other.current()).toEqual(carlos);
    window.localStorage.clear();
    expect(await reasonOf(accountWith().confirm("a@b.mx", "x"))).toBe(
      "other-account",
    );
  });

  it("hears a sign-in from another tab", () => {
    const account = accountWith();
    const heard = vi.fn();
    const stop = account.subscribe(heard);
    window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify(carlos));
    window.dispatchEvent(new StorageEvent("storage", { key: ACCOUNT_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(account.current()).toEqual(carlos);
    stop();
    window.dispatchEvent(new StorageEvent("storage", { key: ACCOUNT_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it.each(["{", "null", '{"email":"a@b.mx"}', '"texto"'])(
    "treats a damaged record as signed out: %s",
    (stored) => {
      window.localStorage.setItem(ACCOUNT_KEY, stored);
      expect(accountWith().current()).toBeNull();
    },
  );
});

describe("EVL-118 [D] Inicio de sesión con Supabase", () => {
  const config = {
    url: "https://karma.supabase.test",
    publishableKey: "sb_publishable_prueba",
  };

  function supabaseAnswers(status: number, body: unknown) {
    const fetched = vi.fn(
      async (...request: Parameters<typeof fetch>) =>
        new Response(JSON.stringify(body), {
          status,
          headers: {
            "content-type": "application/json",
            "x-requested": String(request[0]).length.toString(),
          },
        }),
    );
    vi.stubGlobal("fetch", fetched);
    return fetched;
  }

  it("signs in with email and password and returns the account", async () => {
    const fetched = supabaseAnswers(200, {
      access_token: "a.b.c",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "r",
      user: { id: "cuenta-1", email: "carlos@ejemplo.com" },
    });
    expect(
      await supabaseAuthenticate(config)("carlos@ejemplo.com", "secreta"),
    ).toEqual(carlos);
    expect({ ...window.localStorage }).toEqual({});
    const [url, init] = fetched.mock.calls[0];
    expect(String(url)).toBe(
      "https://karma.supabase.test/auth/v1/token?grant_type=password",
    );
    expect(JSON.parse(String(init?.body))).toMatchObject({
      email: "carlos@ejemplo.com",
      password: "secreta",
    });
  });

  it("tells wrong credentials from other answers", async () => {
    supabaseAnswers(400, {
      code: 400,
      error_code: "invalid_credentials",
      msg: "Invalid login credentials",
    });
    expect(await reasonOf(supabaseAuthenticate(config)("a@b.mx", "mala"))).toBe(
      "wrong-credentials",
    );
    supabaseAnswers(429, {
      code: 429,
      error_code: "over_request_rate_limit",
      msg: "Too many requests",
    });
    expect(await reasonOf(supabaseAuthenticate(config)("a@b.mx", "mala"))).toBe(
      "unavailable",
    );
  });

  it("says offline when the network does not answer", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await reasonOf(supabaseAuthenticate(config)("a@b.mx", "x"))).toBe(
      "offline",
    );
  });

  it("says not configured without the project's address or key", async () => {
    expect(
      await reasonOf(
        supabaseAuthenticate({ url: "", publishableKey: undefined })(
          "a@b.mx",
          "x",
        ),
      ),
    ).toBe("not-configured");
  });
});
