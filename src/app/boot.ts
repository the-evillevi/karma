import { getRxStorageDexie } from "rxdb/plugins/storage-dexie";
import type { BusinessConnection } from "../data/business-account.ts";
import { PosStore } from "../data/pos-store.ts";
import { createRxdbStorage } from "../data/rxdb-storage.ts";
import { connectSupabase } from "../data/supabase-connection.ts";

export const isPreview = import.meta.env.KARMA_PREVIEW;

export function connectBusiness(): BusinessConnection {
  return connectSupabase({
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
