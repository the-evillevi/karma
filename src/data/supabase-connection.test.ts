import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSignInError } from "./business-account.ts";
import { SESSION_KEY, connectSupabase } from "./supabase-connection.ts";

const carlos = { accountId: "cuenta-1", email: "carlos@ejemplo.com" };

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
      await connectSupabase(config).authenticate(
        "carlos@ejemplo.com",
        "secreta",
      ),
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
    expect(
      await reasonOf(connectSupabase(config).authenticate("a@b.mx", "mala")),
    ).toBe("wrong-credentials");
    supabaseAnswers(429, {
      code: 429,
      error_code: "over_request_rate_limit",
      msg: "Too many requests",
    });
    expect(
      await reasonOf(connectSupabase(config).authenticate("a@b.mx", "mala")),
    ).toBe("unavailable");
  });

  it("says offline when the network does not answer", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(
      await reasonOf(connectSupabase(config).authenticate("a@b.mx", "x")),
    ).toBe("offline");
  });

  it("says not configured without the project's address or key", async () => {
    expect(
      await reasonOf(
        connectSupabase({ url: "", publishableKey: undefined }).authenticate(
          "a@b.mx",
          "x",
        ),
      ),
    ).toBe("not-configured");
  });
});

describe("EVL-208 [A] Sesión del dispositivo", () => {
  const config = {
    url: "https://karma.supabase.test",
    publishableKey: "sb_publishable_prueba",
  };
  const now = () => Math.floor(Date.now() / 1000);

  function accessToken(expiresAt: number): string {
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    return [
      encode({ alg: "HS256", typ: "JWT" }),
      encode({ sub: carlos.accountId, exp: expiresAt }),
      "firma",
    ].join(".");
  }

  function answer(status: number, body: unknown) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  function supabase({ refresh }: { refresh: () => Response }) {
    const requests: string[] = [];
    const user = { id: carlos.accountId, email: carlos.email };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const { pathname, search } = new URL(String(input));
      requests.push(`${pathname}${search}`);
      if (search === "?grant_type=refresh_token") return refresh();
      if (pathname === "/auth/v1/user") return answer(200, user);
      return answer(200, {
        access_token: accessToken(now() + 3600),
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: "r",
        user,
      });
    });
    return requests;
  }

  const unreachable = () => {
    throw new TypeError("Failed to fetch");
  };

  async function connectedDevice() {
    const connection = connectSupabase(config);
    await connection.authenticate(carlos.email, "secreta");
    await connection.keepSession(carlos.accountId);
    return connection;
  }

  function expireSession() {
    const saved = JSON.parse(window.localStorage.getItem(SESSION_KEY) ?? "{}");
    window.localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        ...saved,
        access_token: accessToken(now() - 60),
        expires_at: now() - 60,
      }),
    );
  }

  it("[A] La sesión permanece al reabrir Karma", async () => {
    supabase({ refresh: unreachable });
    await connectedDevice();
    const requests = supabase({ refresh: unreachable });
    const reopened = connectSupabase(config);
    expect(reopened.isConnected()).toBe(true);
    expect(await reopened.accountId()).toBe(carlos.accountId);
    expect(requests).not.toContain("/auth/v1/token?grant_type=password");
  });

  it("keeps nothing until the account is accepted", async () => {
    supabase({ refresh: unreachable });
    const connection = connectSupabase(config);
    await connection.authenticate(carlos.email, "secreta");
    expect(connection.isConnected()).toBe(false);
    expect(await connection.accountId()).toBeNull();
    await expect(connection.keepSession("otro-negocio")).rejects.toThrow(
      AccountSignInError,
    );
    expect(connection.isConnected()).toBe(false);
  });

  it("notices when Supabase closed the session", async () => {
    supabase({
      refresh: () =>
        answer(400, {
          error_code: "refresh_token_not_found",
          msg: "Invalid Refresh Token",
        }),
    });
    await connectedDevice();
    expireSession();
    const reopened = connectSupabase(config);
    const heard = vi.fn();
    const stop = reopened.subscribe(heard);
    expect(await reopened.accountId()).toBeNull();
    expect(reopened.isConnected()).toBe(false);
    expect(heard).toHaveBeenCalled();
    stop();
  });

  it("does not take a failed connection for a closed session", async () => {
    supabase({ refresh: () => answer(503, { msg: "unavailable" }) });
    await connectedDevice();
    expireSession();
    vi.useFakeTimers({ now: Date.now(), shouldAdvanceTime: true });
    try {
      const reopened = connectSupabase(config);
      const asked = reopened.accountId();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await asked).toBeNull();
      expect(reopened.isConnected()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hears a session kept by another tab", async () => {
    supabase({ refresh: unreachable });
    const connection = connectSupabase(config);
    const heard = vi.fn();
    const stop = connection.subscribe(heard);
    window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY }));
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
