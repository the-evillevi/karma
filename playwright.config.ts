import { defineConfig, devices } from "@playwright/test";
import {
  AUTHORIZED_DEVICE,
  PREVIEW_SITE,
  SUPABASE_URL,
} from "./e2e/supabase.ts";

const PUBLISHED_SITE = "http://localhost:4173";
const site = { reuseExistingServer: !process.env.CI, timeout: 120_000 };

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: PUBLISHED_SITE,
    locale: "es-MX",
    timezoneId: "America/Mexico_City",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "device", testMatch: "device.setup.ts" },
    {
      name: "tablet",
      dependencies: ["device"],
      use: {
        storageState: AUTHORIZED_DEVICE,
        ...devices["Desktop Chrome"],
        viewport: { width: 1180, height: 820 },
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      ...site,
      command: "pnpm build && pnpm preview --port 4173 --strictPort",
      url: PUBLISHED_SITE,
      env: {
        CF_PAGES: "1",
        CF_PAGES_BRANCH: "main",
        VITE_SUPABASE_URL: SUPABASE_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_prueba",
      },
    },
    {
      ...site,
      command:
        "pnpm build --outDir dist-preview && pnpm preview --outDir dist-preview --port 4174 --strictPort",
      url: PREVIEW_SITE,
      env: {
        CF_PAGES: "1",
        CF_PAGES_BRANCH: "vista-previa",
        VITE_SUPABASE_URL: "",
        VITE_SUPABASE_PUBLISHABLE_KEY: "",
      },
    },
  ],
});
