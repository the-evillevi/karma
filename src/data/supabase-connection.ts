import { createClient } from "@supabase/supabase-js";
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
const PUSH_RESULTS: readonly string[] = ["accepted", "duplicate", "conflict"];

function isPushResult(answer: string): answer is PushResult {
  return PUSH_RESULTS.includes(answer);
}

function unexpectedAnswer(answer: string): Error {
  return new Error(`Unexpected answer from Supabase: ${answer}`);
}

const TOO_MANY_REQUESTS = 429;

async function answerOfSupabase(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(input, {
    ...init,
    signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
  });
  const type = response.headers.get("content-type") ?? "";
  const refused = !response.ok && type.includes("json");
  if (response.ok || (refused && response.status !== TOO_MANY_REQUESTS)) {
    return response;
  }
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
    change();
    notify();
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

  async function call(name: string, input: object): Promise<string> {
    const client = connectedClient();
    if (!client) throw new AccountSignInError("not-configured");
    const { data, error } = await client.rpc(name, input);
    if (error) throw error;
    return String(data);
  }

  return {
    registerDevice: async (deviceId) => {
      const letter = await call("register_device", { device_id: deviceId });
      if (!/^[A-Z]+$/.test(letter)) throw unexpectedAnswer(letter);
      return letter;
    },
    push: async (batch) => {
      const result = await call("push_batch", { batch });
      if (!isPushResult(result)) throw unexpectedAnswer(result);
      return result;
    },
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
      keptSession.setItem(SESSION_KEY, session);
      trial.delete(TRIAL_KEY);
    },
    isConnected: () => storedSession() !== null,
    accountId: async () => {
      if (storedSession() === null) return null;
      const answer = await connectedClient()?.auth.getSession();
      return answer?.data.session?.user.id ?? null;
    },
    subscribe: (listener) => {
      const hearOtherTabs = ({ key }: StorageEvent) => {
        if (key === SESSION_KEY || key === null) listener();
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
