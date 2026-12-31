import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import type { ServerPage } from "../../src/data/sync.ts";
import type { CommandBatch } from "../../src/domain/journal.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(
      `${name} is missing: run supabase start and save its status first`,
    );
  return value;
}

export const url = required("API_URL");
export const publishableKey = required("ANON_KEY");
const withoutStorage = {
  auth: { persistSession: false, autoRefreshToken: false },
};
const owner = createClient(url, required("SERVICE_ROLE_KEY"), withoutStorage);

export const database = postgres(required("DB_URL"));

export type TestAccount = {
  id: string;
  email: string;
  password: string;
  client: SupabaseClient;
};

export function withoutSession(): SupabaseClient {
  return createClient(url, publishableKey, withoutStorage);
}

export async function newAccount(): Promise<TestAccount> {
  const credentials = {
    email: `${randomUUID()}@ejemplo.com`,
    password: randomUUID(),
  };
  const created = await owner.auth.admin.createUser({
    ...credentials,
    email_confirm: true,
  });
  if (created.error) throw created.error;
  const client = withoutSession();
  const { error } = await client.auth.signInWithPassword(credentials);
  if (error) throw error;
  return { ...credentials, id: created.data.user.id, client };
}

export async function sameSession({
  client,
}: TestAccount): Promise<SupabaseClient> {
  const { data } = await client.auth.getSession();
  return createClient(url, publishableKey, {
    ...withoutStorage,
    global: {
      headers: { Authorization: `Bearer ${data.session?.access_token}` },
    },
  });
}

export async function push(client: SupabaseClient, batch: CommandBatch) {
  const { data, error } = await client.rpc("push_batch", { batch });
  return error ? `refused ${error.code}` : (data as string);
}

export async function register(client: SupabaseClient, deviceId: string) {
  const { data, error } = await client.rpc("register_device", {
    device_id: deviceId,
  });
  return error ? `refused ${error.code}` : (data as string);
}

export async function receive(
  client: SupabaseClient,
  after: number,
  pageSize = 500,
) {
  const { data, error } = await client.rpc("batches_after", {
    after_seq: after,
    page_size: pageSize,
  });
  if (error) return `refused ${error.code}` as const;
  return data as ServerPage;
}

export async function storedOperations({ id }: TestAccount): Promise<number> {
  const [{ count }] = await database`
    select count(*)::integer as count
    from public.command_batches where account_id = ${id}`;
  return count as number;
}

export async function claimsOf({ client }: TestAccount): Promise<string> {
  const { data } = await client.auth.getSession();
  const [, claims] = (data.session?.access_token ?? "").split(".");
  return Buffer.from(claims, "base64url").toString();
}

export async function operationsOf({ client }: TestAccount) {
  const { data, error } = await client
    .from("command_batches")
    .select("server_seq, command_id, device_id, batch")
    .order("server_seq");
  if (error) throw error;
  return data;
}
