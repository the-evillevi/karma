import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSignInError } from "./business-account.ts";
import { paidAccounts } from "../domain/testing.ts";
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

  it("does not wait forever to renew the session", async () => {
    supabase({ refresh: unreachable });
    await connectedDevice();
    expireSession();
    const limited: boolean[] = [];
    vi.stubGlobal("fetch", async (_input: unknown, init?: RequestInit) => {
      limited.push(init?.signal instanceof AbortSignal);
      return answer(400, { error_code: "refresh_token_not_found", msg: "no" });
    });
    await connectSupabase(config).accountId();
    expect(limited).toEqual([true]);
  });

  it("hears a session kept or lost in another tab, not its renewals", async () => {
    supabase({ refresh: unreachable });
    const connection = connectSupabase(config);
    const heard = vi.fn();
    const stop = connection.subscribe(heard);
    const otherTab = (oldValue: string | null, newValue: string | null) =>
      window.dispatchEvent(
        new StorageEvent("storage", { key: SESSION_KEY, oldValue, newValue }),
      );
    otherTab(null, "{}");
    expect(heard).toHaveBeenCalledTimes(1);
    otherTab("{}", '{"renewed":true}');
    expect(heard).toHaveBeenCalledTimes(1);
    otherTab("{}", null);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    otherTab(null, "{}");
    expect(heard).toHaveBeenCalledTimes(2);
  });

  const renewed = () =>
    answer(200, {
      access_token: accessToken(now() + 3600),
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "renovado",
      user: { id: carlos.accountId, email: carlos.email },
    });
  const savedSession = () =>
    JSON.parse(window.localStorage.getItem(SESSION_KEY) ?? "null") as {
      access_token: string;
      refresh_token: string;
    } | null;

  it("renews an expired session without announcing a change", async () => {
    supabase({ refresh: unreachable });
    await connectedDevice();
    expireSession();
    const requests = supabase({ refresh: renewed });
    const reopened = connectSupabase(config);
    const heard = vi.fn();
    const stop = reopened.subscribe(heard);
    expect(await reopened.accountId()).toBe(carlos.accountId);
    expect(await reopened.accountId()).toBe(carlos.accountId);
    expect(requests).toEqual(["/auth/v1/token?grant_type=refresh_token"]);
    expect(savedSession()?.refresh_token).toBe("renovado");
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  function supabaseThatExpires(refresh: () => Response) {
    const tokens: (string | null)[] = [];
    let renewals = 0;
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes("/auth/v1/token")) {
          renewals += 1;
          return refresh();
        }
        tokens.push(new Headers(init?.headers).get("authorization"));
        return tokens.length === 1
          ? answer(401, { code: "PGRST303", message: "JWT expired" })
          : answer(200, "accepted");
      },
    );
    return { tokens, renewals: () => renewals };
  }

  const sale = paidAccounts(1)[0];

  it("renews the session when Supabase says it expired, even if the clock is behind", async () => {
    supabase({ refresh: unreachable });
    const connection = await connectedDevice();
    const { tokens, renewals } = supabaseThatExpires(renewed);
    expect(await connection.push(sale)).toBe("accepted");
    expect(renewals()).toBe(1);
    expect(tokens).toHaveLength(2);
    expect(tokens[1]).toBe(`Bearer ${savedSession()?.access_token}`);
  });

  it("[A] Sin sesión válida se sigue vendiendo", async () => {
    supabase({ refresh: unreachable });
    const connection = await connectedDevice();
    const heard = vi.fn();
    const stop = connection.subscribe(heard);
    supabaseThatExpires(() =>
      answer(400, { error_code: "refresh_token_not_found", msg: "no" }),
    );
    await expect(connection.push(sale)).rejects.toBeDefined();
    expect(connection.isConnected()).toBe(false);
    expect(heard).toHaveBeenCalled();
    stop();
  });

  it.each([
    ["no tokens", () => answer(200, { status: "temporarily unavailable" })],
    ["a wrong key", () => answer(401, { message: "Invalid API key" })],
    ["too many requests", () => answer(429, { error_code: "over_limit" })],
  ])("keeps the session when a renewal answers %s", async (_name, refresh) => {
    supabase({ refresh: unreachable });
    await connectedDevice();
    expireSession();
    supabase({ refresh });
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

  it("[C] Reconectar envía cada operación una sola vez", async () => {
    supabase({ refresh: unreachable });
    await connectedDevice();
    expireSession();
    vi.useFakeTimers({ now: Date.now(), shouldAdvanceTime: true });
    try {
      const reopened = connectSupabase(config);
      const offline = reopened.accountId();
      await vi.advanceTimersByTimeAsync(40_000);
      expect(await offline).toBeNull();

      supabase({ refresh: renewed });
      window.dispatchEvent(new Event("online"));
      expect(await reopened.accountId()).toBe(carlos.accountId);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("EVL-208 [B] Llamadas a Supabase", () => {
  const config = {
    url: "https://karma.supabase.test",
    publishableKey: "sb_publishable_prueba",
  };
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  function supabaseReplies(reply: () => Response) {
    const calls: { path: string; token: string | null; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(String(input));
        if (pathname === "/auth/v1/token") {
          return answer(200, {
            access_token: "e30.e30.e30",
            token_type: "bearer",
            expires_in: 3600,
            refresh_token: "r",
            user: { id: carlos.accountId, email: carlos.email },
          });
        }
        calls.push({
          path: pathname,
          token: new Headers(init?.headers).get("authorization"),
          body: JSON.parse(String(init?.body)),
        });
        return reply();
      },
    );
    return calls;
  }

  async function connected() {
    const connection = connectSupabase(config);
    await connection.authenticate(carlos.email, "secreta");
    await connection.keepSession(carlos.accountId);
    return connection;
  }

  const sale = paidAccounts(1)[0];

  it("registers the device and sends the operation as the business", async () => {
    const calls = supabaseReplies(() => answer(200, "B"));
    const connection = await connected();
    expect(await connection.registerDevice("telefono")).toBe("B");
    supabaseReplies(() => answer(200, "accepted"));
    expect(calls).toEqual([
      {
        path: "/rest/v1/rpc/register_device",
        token: "Bearer e30.e30.e30",
        body: { device_id: "telefono" },
      },
    ]);
    expect(await connection.push(sale)).toBe("accepted");
  });

  it.each([
    ["an error", () => answer(400, { code: "22P02", message: "no" })],
    ["too many requests", () => answer(429, { message: "slow down" })],
    ["an unknown answer", () => answer(200, "tal vez")],
    ["a list with a confirmation", () => answer(200, ["accepted"])],
    ["a list with a letter", () => answer(200, ["B"])],
    [
      "the page of a Wi-Fi network",
      () =>
        new Response("<html>Acepta los términos</html>", {
          headers: { "content-type": "text/html" },
        }),
    ],
  ])("does not take %s for a confirmation", async (_name, reply) => {
    supabaseReplies(reply);
    const connection = await connected();
    await expect(connection.push(sale)).rejects.toBeDefined();
    await expect(connection.registerDevice("telefono")).rejects.toBeDefined();
    expect(connection.isConnected()).toBe(true);
  });

  it("asks only for what it is missing", async () => {
    const page = { batches: [{ serverSeq: 11, batch: sale }], hasMore: true };
    const calls = supabaseReplies(() => answer(200, page));
    const connection = await connected();
    expect(await connection.batchesAfter(10)).toEqual(page);
    expect(calls).toMatchObject([
      { path: "/rest/v1/rpc/batches_after", body: { after_seq: 10 } },
    ]);
  });

  it.each([
    ["nothing", null],
    ["a list", []],
    ["operations without their place", { batches: [{}], hasMore: false }],
    ["a page that does not say if it is the last", { batches: [] }],
  ])("does not take %s for a page of operations", async (_name, reply) => {
    supabaseReplies(() => answer(200, reply));
    const connection = await connected();
    await expect(connection.batchesAfter(0)).rejects.toThrow("Unexpected");
  });

  it("does not call anyone without the address of the project", async () => {
    const connection = connectSupabase({ url: "", publishableKey: "" });
    await expect(connection.push(sale)).rejects.toThrow(AccountSignInError);
  });
});
