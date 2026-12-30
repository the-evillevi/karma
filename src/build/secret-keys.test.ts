// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { containsSecretKey, requireNoSecretKeys } from "./secret-keys.ts";

const PUBLISHABLE = "sb_publishable_prueba0123456789";
const SECRET = ["sb", "secret", "prueba0123456789"].join("_");

function legacyKey(role: string): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({ iss: "supabase", role }),
    "firma-de-prueba",
  ].join(".");
}

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "karma-dist-"));
  await mkdir(join(folder, "assets"));
});

afterEach(() => rm(folder, { recursive: true }));

describe("EVL-193 Entornos de prueba y producción", () => {
  it("El sitio publicado no contiene llaves secretas", async () => {
    const script = join(folder, "assets", "main.js");
    await writeFile(join(folder, "index.html"), "<title>Karma POS</title>");
    await writeFile(script, `createClient(url,"${PUBLISHABLE}")`);
    await expect(requireNoSecretKeys(folder)).resolves.toBeUndefined();

    await writeFile(script, `createClient(url,"${SECRET}")`);
    const failure = await requireNoSecretKeys(folder).catch(String);
    expect(failure).toContain("main.js");
    expect(failure).not.toContain(SECRET);
  });

  it("recognizes both kinds of secret key", () => {
    expect(containsSecretKey(`"${SECRET}"`)).toBe(true);
    expect(containsSecretKey(`"${legacyKey("service_role")}"`)).toBe(true);
  });

  it("accepts keys meant for the browser and the library's own text", () => {
    expect(containsSecretKey(`"${PUBLISHABLE}"`)).toBe(false);
    expect(containsSecretKey(`"${legacyKey("anon")}"`)).toBe(false);
    expect(containsSecretKey('key.startsWith("sb_secret_")')).toBe(false);
    expect(containsSecretKey("eyJhbGci.eyJub-es-json.firma")).toBe(false);
  });
});
