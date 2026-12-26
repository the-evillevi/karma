import { expect, test } from "@playwright/test";
import { PIN, addProduct, order, signIn } from "./helpers.ts";

test("[A] Recargar conserva la orden en captura", async ({ page }) => {
  await page.goto("/");
  await signIn(page, PIN.barra);
  await addProduct(page, "Coca Cola");
  await addProduct(page, "Latte");
  const dialog = page.getByRole("dialog", { name: "Latte" });
  await dialog.getByRole("checkbox", { name: "Amareto +$10.00" }).click();
  await dialog.getByRole("button", { name: "Agregar · $75.00" }).click();
  await expect(order(page).getByTestId("order-total")).toHaveText("$100.00");

  await page.reload();
  await signIn(page, PIN.barra);
  await expect(order(page).getByTestId("order-total")).toHaveText("$100.00");
  await expect(order(page).getByText("Entera · Amareto")).toBeVisible();
});

test("Venta stays locked until the payment dialog opens", async ({ page }) => {
  await page.goto("/");
  await signIn(page, PIN.barra);
  await addProduct(page, "Coca Cola");
  const seen = await page.evaluateHandle(() => {
    const states: string[] = [];
    new MutationObserver(() => {
      const locked = document.querySelector("[aria-busy='true']") !== null;
      const paying = document.querySelector("[role='dialog']") !== null;
      const state = paying ? "paying" : locked ? "locked" : "unlocked";
      if (states.at(-1) !== state) states.push(state);
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    return states;
  });

  await page.getByRole("button", { name: /^Cobrar/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();

  expect(await seen.jsonValue()).toEqual(["locked", "paying"]);
});
