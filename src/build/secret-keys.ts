import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const SECRET_KEY = /sb_secret_[\w-]{8,}/;
const LEGACY_KEY = /eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g;

function roleOf(payload: string): unknown {
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()).role;
  } catch {
    return undefined;
  }
}

export function containsSecretKey(text: string): boolean {
  return (
    SECRET_KEY.test(text) ||
    [...text.matchAll(LEGACY_KEY)].some(
      ([, payload]) => roleOf(payload) === "service_role",
    )
  );
}

export async function requireNoSecretKeys(folder: string): Promise<void> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const checked = await Promise.all(
    files.map(async (file) => ({
      file,
      secret: containsSecretKey(await readFile(file, "utf8")),
    })),
  );
  const exposed = checked.filter(({ secret }) => secret);
  if (exposed.length === 0) return;
  throw new Error(
    `This build would publish a secret Supabase key. Use the publishable key instead. Found in: ${exposed.map(({ file }) => file).join(", ")}`,
  );
}
