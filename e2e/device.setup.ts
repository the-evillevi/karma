import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { replay } from "../src/domain/journal.ts";
import { authorizeDevice } from "./helpers.ts";
import {
  AUTHORIZED_BUSINESS,
  AUTHORIZED_DEVICE,
  AUTHORIZED_PREVIEW,
  PREVIEW_SITE,
} from "./supabase.ts";

test("authorize a device with an Admin, Barra and Mesero", async ({ page }) => {
  await page.goto("/");
  const { log, devices } = await authorizeDevice(page);
  await expect
    .poll(() => replay(log()).users.map(({ name }) => name))
    .toEqual(["Admin", "Barra", "Mesero"]);
  const device = await page
    .context()
    .storageState({ path: AUTHORIZED_DEVICE, indexedDB: true });
  const origins = device.origins.map((saved) => ({
    ...saved,
    origin: PREVIEW_SITE,
  }));
  await writeFile(AUTHORIZED_BUSINESS, JSON.stringify({ log: log(), devices }));
  await writeFile(AUTHORIZED_PREVIEW, JSON.stringify({ ...device, origins }));
});
