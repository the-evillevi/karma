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

test("one account cannot be charged in two tabs, even if one hears late", async ({
  context,
}) => {
  const first = await context.newPage();
  await first.addInitScript(() => {
    const Native = window.BroadcastChannel;
    window.BroadcastChannel = class extends Native {
      override set onmessage(listener: (event: MessageEvent) => void) {
        super.onmessage = (event: MessageEvent) => {
          setTimeout(() => listener(event), 4000);
        };
      }
    };
  });
  await first.goto("/");
  await signIn(first, PIN.barra);
  await addWithOptions(first, "Americano", "$50.00");
  await first.getByRole("button", { name: "Cobrar · $50.00" }).click();
  await first.getByRole("radio", { name: "Tarjeta manual" }).click();

  const second = await openTab(context);
  await second.getByRole("link", { name: "Cuentas abiertas" }).click();
  await second
    .getByRole("listitem", { name: "Cuenta A-0001" })
    .getByRole("button", { name: "Abrir" })
    .click();
  await second.getByRole("button", { name: "Cobrar · $50.00" }).click();
  await second.getByRole("radio", { name: "Tarjeta manual" }).click();
  await second.getByRole("button", { name: "Registrar pago" }).click();
  await expect(
    second.getByRole("article", { name: "Ticket A-0001" }),
  ).toBeVisible();

  await first.getByRole("button", { name: "Registrar pago" }).click();
  await expect(
    first.getByText(
      "Esta cuenta ya se cobró en otra pantalla. No la cobres otra vez.",
    ),
  ).toBeVisible();
  await expect(
    first.getByRole("article", { name: "Ticket A-0001" }),
  ).toHaveCount(0);
});
