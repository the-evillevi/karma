import { writeFile } from "node:fs/promises";
import { test } from "@playwright/test";
import { authorizeDevice } from "./helpers.ts";
import {
  AUTHORIZED_DEVICE,
  AUTHORIZED_PREVIEW,
  PREVIEW_SITE,
} from "./supabase.ts";

test("authorize a device with an Admin, Barra and Mesero", async ({ page }) => {
  await page.goto("/");
  await authorizeDevice(page);
  const device = await page
    .context()
    .storageState({ path: AUTHORIZED_DEVICE, indexedDB: true });
  const origins = device.origins.map((saved) => ({
    ...saved,
    origin: PREVIEW_SITE,
  }));
  await writeFile(AUTHORIZED_PREVIEW, JSON.stringify({ ...device, origins }));
});
