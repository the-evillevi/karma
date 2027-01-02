import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { closedSales } from "../src/domain/checkout.ts";
import { replay } from "../src/domain/journal.ts";
import { PIN, addProduct, fillAccount, signIn, typePin } from "./helpers.ts";
import {
  NEW_DEVICE,
  authorizedBusiness,
  fakeSupabase,
  newBusiness,
} from "./supabase.ts";

const NOTICE = "Inicia sesión para respaldar tus ventas";

async function sellCoke(page: Page): Promise<string> {
  await addProduct(page, "Coca Cola");
  await page.getByRole("button", { name: "Cobrar · $25.00" }).click();
  await page.getByRole("radio", { name: "Tarjeta manual" }).click();
  await page.getByRole("button", { name: "Registrar pago" }).click();
  const ticket = page.getByRole("article", { name: /^Ticket / });
  await expect(ticket).toBeVisible();
  const name = (await ticket.getAttribute("aria-label")) ?? "";
  await page.getByRole("button", { name: "Listo" }).click();
  return name.replace("Ticket ", "");
}

test("[C] Reconectar envía cada operación una sola vez", async ({
  page,
  context,
}) => {
  const supabase = await fakeSupabase(context, await authorizedBusiness());
  const sales = () => closedSales(replay(supabase.log())).length;
  await page.goto("/");
  await signIn(page, PIN.barra);
  supabase.setReachable(false);
  await context.setOffline(true);
  for (let sale = 0; sale < 5; sale += 1) await sellCoke(page);
  expect(sales()).toBe(0);

  supabase.setReachable(true);
  await context.setOffline(false);
  await expect.poll(sales).toBe(5);
  expect(new Set(supabase.pushed).size).toBe(supabase.pushed.length);

  await test.step("[C] Reabrir no reenvía lo confirmado", async () => {
    supabase.pushed.length = 0;
    await page.reload();
    await signIn(page, PIN.barra);
    await sellCoke(page);
    await expect.poll(sales).toBe(6);
    const { orders } = replay(supabase.log());
    const last = Object.values(orders).at(-1)?.lastCommandId;
    expect(supabase.pushed.at(-1)).toBe(last);
    expect(supabase.pushed.length).toBeLessThanOrEqual(3);
  });
});

test("two tabs send each operation once", async ({ context }) => {
  const supabase = await fakeSupabase(context, await authorizedBusiness());
  const tabs = [await context.newPage(), await context.newPage()];
  for (const tab of tabs) {
    await tab.goto("/");
    await signIn(tab, PIN.barra);
  }
  for (const tab of [...tabs, ...tabs]) await sellCoke(tab);
  await expect.poll(() => closedSales(replay(supabase.log())).length).toBe(4);
  expect(new Set(supabase.pushed).size).toBe(supabase.pushed.length);
});

test("[A] Sin sesión válida se sigue vendiendo", async ({ page, context }) => {
  const supabase = await fakeSupabase(context, await authorizedBusiness());
  await page.goto("/");
  await page.evaluate(() => window.localStorage.removeItem("karma.session.v1"));
  await page.reload();
  await signIn(page, PIN.barra);
  await expect(page.getByText(NOTICE)).toHaveCount(0);
  await sellCoke(page);
  await page.getByRole("button", { name: "Salir" }).click();

  await signIn(page, PIN.admin);
  await expect(page.getByText(NOTICE)).toBeVisible();
  expect(closedSales(replay(supabase.log()))).toHaveLength(0);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await fillAccount(page);
  await expect(page.getByRole("heading", { name: "Venta" })).toBeAttached();
  await expect(page.getByText(NOTICE)).toHaveCount(0);
  await expect.poll(() => closedSales(replay(supabase.log())).length).toBe(1);
});

test.describe("teléfono nuevo", () => {
  test.use({ storageState: NEW_DEVICE });

  test("[B] Cada dispositivo usa su propia letra", async ({
    page,
    context,
  }) => {
    await fakeSupabase(context, newBusiness([], ["tablet"]));
    await page.goto("/");
    await fillAccount(page);
    await expect(page.getByText("Crea tu PIN de Admin")).toBeVisible();
    await typePin(page, PIN.admin);
    await expect(page.getByText("Repite tu PIN")).toBeVisible();
    await typePin(page, PIN.admin);
    await expect(page.getByRole("link", { name: "Usuarios" })).toBeVisible();
    expect(await sellCoke(page)).toBe("B-0001");
  });
});
