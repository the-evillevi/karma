import type { Authenticate } from "./business-account.ts";

export type SupabaseConfig = {
  url: string | undefined;
  publishableKey: string | undefined;
};

export function supabaseAuthenticate(config: SupabaseConfig): Authenticate {
  return () => {
    throw new Error(`not implemented: ${config.url}`);
  };
}
