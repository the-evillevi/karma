import { createClient, isAuthApiError } from "@supabase/supabase-js";
import type { AuthError, SupabaseClient } from "@supabase/supabase-js";
import { AccountSignInError } from "./business-account.ts";
import type { BusinessConnection, SignInFailure } from "./business-account.ts";
import type { SyncServer } from "./sync.ts";
import type { PushResult } from "../domain/sync.ts";

export type SupabaseConnection = BusinessConnection & SyncServer;

export type SupabaseConfig = {
  url: string | undefined;
  publishableKey: string | undefined;
};

export const SESSION_KEY = "karma.session.v1";
const TRIAL_KEY = `${SESSION_KEY}.trial`;

function failureOf(error: AuthError): SignInFailure {
  if (error.code === "invalid_credentials") return "wrong-credentials";
  if (error.name === "AuthRetryableFetchError" && !error.status) {
    return "offline";
  }
  return "unavailable";
}

function storedSession(): string | null {
  try {
    return window.localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function accountOf(session: string | undefined): string | null {
  const saved = JSON.parse(session ?? "null") as {
    user?: { id?: string };
  } | null;
  return saved?.user?.id ?? null;
}

const ANSWER_LIMIT_MS = 10_000;
const PUSH_RESULTS: readonly unknown[] = ["accepted", "duplicate", "conflict"];

function isPushResult(answer: unknown): answer is PushResult {
  return PUSH_RESULTS.includes(answer);
}

function unexpectedAnswer(answer: unknown): Error {
  return new Error(
    `Unexpected answer from Supabase: ${JSON.stringify(answer)}`,
  );
}

const SESSION_REFUSED = 401;
const TOO_MANY_REQUESTS = 429;
const RENEWAL_PATH = "/auth/v1/token";

type RenewalAnswer = {
  access_token?: unknown;
  refresh_token?: unknown;
  error_code?: unknown;
  code?: unknown;
};

async function decidesTheSession(response: Response): Promise<boolean> {
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as RenewalAnswer | null;
  return response.ok
    ? Boolean(body?.access_token && body.refresh_token)
    : [body?.error_code, body?.code].some((code) => typeof code === "string");
}

async function isConclusive(url: string, response: Response) {
  if (response.status === TOO_MANY_REQUESTS) return false;
  if (new URL(url).pathname === RENEWAL_PATH) {
    return decidesTheSession(response);
  }
  const type = response.headers.get("content-type") ?? "";
  return response.ok || type.includes("json");
}

async function answerOfSupabase(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(input, {
    ...init,
    signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
  });
  const url = input instanceof Request ? input.url : String(input);
  if (await isConclusive(url, response)) return response;
  throw new TypeError(`No answer from Supabase: ${response.status}`);
}

export function connectSupabase({
  url,
  publishableKey,
}: SupabaseConfig): SupabaseConnection {
  const listeners = new Set<() => void>();
  const trial = new Map<string, string>();
  let signingIn: SupabaseClient | undefined;
  let connected: SupabaseClient | undefined;

  function notify() {
    for (const listener of listeners) listener();
  }

  function changeSession(change: () => void) {
    const wasConnected = storedSession() !== null;
    change();
    if (wasConnected !== (storedSession() !== null)) notify();
  }

  const keptSession = {
    getItem: storedSession,
    setItem: (key: string, session: string) =>
      changeSession(() => window.localStorage.setItem(key, session)),
    removeItem: (key: string) =>
      changeSession(() => window.localStorage.removeItem(key)),
  };

  const trialSession = {
    getItem: (key: string) => trial.get(key) ?? null,
    setItem: (key: string, session: string) => {
      trial.set(key, session);
    },
    removeItem: (key: string) => {
      trial.delete(key);
    },
  };

  function connectedClient(): SupabaseClient | null {
    if (!url || !publishableKey) return null;
    connected ??= createClient(url, publishableKey, {
      auth: {
        storageKey: SESSION_KEY,
        storage: keptSession,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: answerOfSupabase },
    });
    return connected;
  }

  function askAgainAfterReconnecting() {
    void connected?.auth.dispose();
    connected = undefined;
  }

  window.addEventListener("online", askAgainAfterReconnecting);

  async function renewSession(client: SupabaseClient): Promise<boolean> {
    const refused = storedSession();
    const { error } = await client.auth.refreshSession();
    if (isAuthApiError(error) && storedSession() === refused) {
      keptSession.removeItem(SESSION_KEY);
    }
    return error === null;
  }

  async function call(name: string, input: object): Promise<unknown> {
    const client = connectedClient();
    if (!client) throw new AccountSignInError("not-configured");
    let answer = await client.rpc(name, input);
    if (answer.status === SESSION_REFUSED && (await renewSession(client))) {
      answer = await client.rpc(name, input);
    }
    if (answer.error) throw answer.error;
    return answer.data;
  }

  return {
    registerDevice: async (deviceId) => {
      const letter = await call("register_device", { device_id: deviceId });
      if (typeof letter !== "string" || !/^[A-Z]+$/.test(letter)) {
        throw unexpectedAnswer(letter);
      }
      return letter;
    },
    push: async (batch) => {
      const result = await call("push_batch", { batch });
      if (!isPushResult(result)) throw unexpectedAnswer(result);
      return result;
    },
    batchesAfter: async () => {
      throw new Error("not implemented");
    },
    subscribeToBatches: () => () => {},
    authenticate: async (email, password) => {
      if (!url || !publishableKey) {
        throw new AccountSignInError("not-configured");
      }
      signingIn ??= createClient(url, publishableKey, {
        auth: {
          storageKey: TRIAL_KEY,
          storage: trialSession,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
      const { data, error } = await signingIn.auth.signInWithPassword({
        email,
        password,
      });
      if (error) {
        throw new AccountSignInError(failureOf(error), { cause: error });
      }
      return { accountId: data.user.id, email: data.user.email ?? email };
    },
    keepSession: async (accountId) => {
      const session = trial.get(TRIAL_KEY);
      if (!session || accountOf(session) !== accountId) {
        throw new AccountSignInError("other-account");
      }
      window.localStorage.setItem(SESSION_KEY, session);
      notify();
      trial.delete(TRIAL_KEY);
    },
    isConnected: () => storedSession() !== null,
    accountId: async () => {
      if (storedSession() === null) return null;
      const answer = await connectedClient()?.auth.getSession();
      return answer?.data.session?.user.id ?? null;
    },
    subscribe: (listener) => {
      const hearOtherTabs = ({ key, oldValue, newValue }: StorageEvent) => {
        const cleared = key === null;
        const changed =
          key === SESSION_KEY && (oldValue === null) !== (newValue === null);
        if (cleared || changed) listener();
      };
      listeners.add(listener);
      window.addEventListener("storage", hearOtherTabs);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", hearOtherTabs);
      };
    },
  };
}
