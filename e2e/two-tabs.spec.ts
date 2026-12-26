import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { PIN, addProduct, order, signIn } from "./helpers.ts";

async function openTab(context: BrowserContext): Promise<Page> {
  const tab = await context.newPage();
  await tab.goto("/");
  await signIn(tab, PIN.barra);
  return tab;
}

async function addWithOptions(tab: Page, name: string, price: string) {
  await addProduct(tab, name);
  await tab.getByRole("button", { name: `Agregar · ${price}` }).click();
}

const total = (tab: Page) => order(tab).getByTestId("order-total");

test("[A] Una pestaña nueva empieza con la orden vacía", async ({
  context,
}) => {
  const first = await openTab(context);
  await addWithOptions(first, "Latte", "$65.00");
  const second = await openTab(context);
  await expect(order(second).getByText("Sin productos")).toBeVisible();

  await addProduct(second, "Coca Cola");
  await expect(total(second)).toHaveText("$25.00");
  await expect(total(first)).toHaveText("$65.00");
});

test("[A] Lo que captura otra pestaña no toca la orden que estoy cobrando", async ({
  context,
}) => {
  const first = await openTab(context);
  await addWithOptions(first, "Latte", "$65.00");
  await first.getByRole("button", { name: "Cobrar · $65.00" }).click();
  const second = await openTab(context);
  await addWithOptions(second, "Americano", "$50.00");

  await first.getByRole("radio", { name: "Tarjeta manual" }).click();
  await first.getByRole("button", { name: "Registrar pago" }).click();
  const ticket = first.getByRole("article", { name: "Ticket A-0001" });
  await expect(ticket).toContainText("Total a liquidar$65.00");
  await expect(ticket).not.toContainText("Americano");
  await first.getByRole("button", { name: "Listo" }).click();
  await expect(order(first).getByText("Sin productos")).toBeVisible();
  await expect(total(second)).toHaveText("$50.00");
});
