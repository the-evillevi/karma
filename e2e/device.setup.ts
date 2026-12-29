import { test } from "@playwright/test";
import { authorizeDevice } from "./helpers.ts";
import { AUTHORIZED_DEVICE } from "./supabase.ts";

test("authorize a device with an Admin, Barra and Mesero", async ({ page }) => {
  await page.goto("/");
  await authorizeDevice(page);
  await page
    .context()
    .storageState({ path: AUTHORIZED_DEVICE, indexedDB: true });
});
