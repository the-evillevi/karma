import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSignInError } from "./business-account.ts";
import { supabaseAuthenticate } from "./supabase-auth.ts";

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
