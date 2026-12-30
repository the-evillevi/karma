// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isPreviewBuild, requireSettings } from "./environment.ts";

const settings = {
  VITE_SUPABASE_URL: "https://karma.supabase.test",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_prueba",
};
const published = { CF_PAGES: "1", CF_PAGES_BRANCH: "main" };
const preview = { CF_PAGES: "1", CF_PAGES_BRANCH: "evl-193-entornos" };

describe("EVL-193 Entornos de prueba y producción", () => {
  it("La vista previa se distingue de la app real", () => {
    expect(isPreviewBuild(preview)).toBe(true);
    expect(isPreviewBuild(published)).toBe(false);
    expect(isPreviewBuild({})).toBe(false);
  });

  it("treats a Cloudflare build without a branch as a preview", () => {
    expect(isPreviewBuild({ CF_PAGES: "1" })).toBe(true);
  });

  it("Sin variables no se usa producción por accidente", () => {
    expect(() => requireSettings(preview)).not.toThrow();
  });

  it("does not replace the published app with one nobody can sign in to", () => {
    expect(() => requireSettings(published)).toThrow(
      "VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY",
    );
    expect(() =>
      requireSettings({ ...published, ...settings, VITE_SUPABASE_URL: "" }),
    ).toThrow("VITE_SUPABASE_URL");
    expect(() => requireSettings({ ...published, ...settings })).not.toThrow();
    expect(() => requireSettings({})).not.toThrow();
  });
});
