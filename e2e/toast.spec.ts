import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { PIN, addProduct, order, signIn } from "./helpers.ts";

const QUICK = { timeout: 2_000 };

async function deliveryWithoutAddress(page: Page, scope: Locator) {
  await scope.getByRole("radio", { name: "Entrega" }).click();
  await scope.getByLabel("Nombre del cliente").fill("Ana");
  await scope.getByLabel("Teléfono").fill("5512345678");
  await scope.getByRole("button", { name: "Guardar cuenta" }).click();
  await expect(
    page
      .getByRole("region", { name: "Avisos" })
      .getByRole("alert")
      .filter({ hasText: "Falta la dirección" }),
  ).toBeVisible();
}

async function overlaps(a: Locator, b: Locator): Promise<boolean> {
  const first = await a.boundingBox();
  const second = await b.boundingBox();
  if (!first || !second) throw new Error("Element is not visible");
  return !(
    first.x + first.width <= second.x ||
    second.x + second.width <= first.x ||
    first.y + first.height <= second.y ||
    second.y + second.height <= first.y
  );
}

test.describe("teléfono", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("an error toast inside the order sheet leaves its actions tappable and can be closed", async ({
    page,
  }) => {
    await page.goto("/");
    await signIn(page, PIN.barra);
    await addProduct(page, "Coca Cola");
    await page.getByRole("button", { name: /^Ver orden/ }).click();
    const sheet = page.getByRole("dialog", { name: "Orden actual" });
    await deliveryWithoutAddress(page, sheet);

    const toast = sheet
      .getByRole("region", { name: "Avisos" })
      .getByRole("alert");
    await expect(toast).toBeVisible();
    for (const name of ["Guardar cuenta", "Enviar comanda", /^Cobrar/]) {
      expect(await overlaps(toast, sheet.getByRole("button", { name }))).toBe(
        false,
      );
    }
    const box = await toast.boundingBox();
    expect(box ? box.y + box.height : Infinity).toBeLessThan(844 / 2);

    await toast.getByRole("button", { name: "Cerrar aviso" }).click(QUICK);
    await expect(toast).toBeHidden();

    await sheet.getByRole("button", { name: "Guardar cuenta" }).click();
    await expect(toast).toBeVisible();
    await sheet.getByLabel("Dirección de entrega").fill("Calle 5 #10");
    await sheet.getByRole("button", { name: "Guardar cuenta" }).click(QUICK);
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: /^Cuenta guardada · Entrega/ }),
    ).toBeVisible();
  });
});

test("an error toast doesn't block the order's actions or the menu on the tablet", async ({
  page,
}) => {
  await page.goto("/");
  await signIn(page, PIN.barra);
  await addProduct(page, "Coca Cola");
  await deliveryWithoutAddress(page, order(page));

  const viewport = page.getByRole("region", { name: "Avisos" }).locator("ol");
  const box = await viewport.boundingBox();
  if (!box) throw new Error("The toast viewport is not visible");
  expect(box.width).toBeLessThanOrEqual(480);
  const tapPassesThroughTheViewport = await viewport.evaluate((list) => {
    const rect = list.getBoundingClientRect();
    const under = document.elementFromPoint(
      rect.left + 2,
      rect.top + rect.height / 2,
    );
    return !under || !list.contains(under) || Boolean(under.closest("li"));
  });
  expect(tapPassesThroughTheViewport).toBe(true);

  await order(page).getByLabel("Dirección de entrega").fill("Calle 5 #10");
  await order(page)
    .getByRole("button", { name: "Cobrar · $25.00" })
    .click(QUICK);
  await expect(page.getByRole("dialog", { name: /^Cobrar/ })).toBeVisible();
});
