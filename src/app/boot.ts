import { getRxStorageDexie } from "rxdb/plugins/storage-dexie";
import type { Authenticate } from "../data/business-account.ts";
import { PosStore } from "../data/pos-store.ts";
import { createRxdbStorage } from "../data/rxdb-storage.ts";
import { supabaseAuthenticate } from "../data/supabase-auth.ts";

export const isPreview = import.meta.env.KARMA_PREVIEW;

export function businessSignIn(): Authenticate {
  return supabaseAuthenticate({
    url: import.meta.env.VITE_SUPABASE_URL,
    publishableKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  });
}

export async function openBrowserStore(): Promise<PosStore> {
  const storage = await createRxdbStorage({
    name: "karmapos",
    storage: getRxStorageDexie(),
  });
  return PosStore.open(storage);
}
