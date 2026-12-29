import { createClient } from "@supabase/supabase-js";
import type { AuthError, SupabaseClient } from "@supabase/supabase-js";
import { AccountSignInError } from "./business-account.ts";
import type { Authenticate, SignInFailure } from "./business-account.ts";

export type SupabaseConfig = {
  url: string | undefined;
  publishableKey: string | undefined;
};

function failureOf(error: AuthError): SignInFailure {
  if (error.code === "invalid_credentials") return "wrong-credentials";
  if (error.name === "AuthRetryableFetchError" && !error.status) {
    return "offline";
  }
  return "unavailable";
}

export function supabaseAuthenticate({
  url,
  publishableKey,
}: SupabaseConfig): Authenticate {
  let client: SupabaseClient | undefined;
  return async (email, password) => {
    if (!url || !publishableKey) {
      throw new AccountSignInError("not-configured");
    }
    client ??= createClient(url, publishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw new AccountSignInError(failureOf(error), { cause: error });
    return { accountId: data.user.id, email: data.user.email ?? email };
  };
}
