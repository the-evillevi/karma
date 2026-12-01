import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PIN, addProduct, menu, signIn } from "./helpers.ts";

test.use({ viewport: { width: 390, height: 844 } });

test("la orden y el cobro son visibles en teléfono", async ({ page }) => {
  await page.goto("/");
  await signIn(page, PIN.barra);
  await addProduct(page, "Coca Cola");
  const access = page.getByRole("button", { name: /^Ver orden/ });
  await expect(access).toBeVisible();
  await access.click();
  const sheet = page.getByRole("dialog", { name: "Orden actual" });
  await expect(sheet.getByTestId("order-total")).toHaveText("$25.00");
  await expect(
    sheet.getByRole("button", { name: "Cobrar · $25.00" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test.describe("cuenta en edición", () => {
  test.use({ hasTouch: true });

  function accountBar(page: Page) {
    return page.getByRole("region", { name: "Cuenta en edición" });
  }

  async function saveCoke(page: Page, table: number | null) {
    await addProduct(page, "Coca Cola");
    await page.getByRole("button", { name: /^Ver orden/ }).tap();
    const sheet = page.getByRole("dialog", { name: "Orden actual" });
    if (table !== null) {
      await sheet.getByRole("radio", { name: "Mesa", exact: true }).tap();
      await sheet.getByRole("radio", { name: `Mesa ${table}` }).tap();
    }
    await sheet.getByRole("button", { name: "Guardar cuenta" }).tap();
    await expect(sheet).toBeHidden();
  }

  test("[B] El teléfono muestra la cuenta en edición y empezar una cuenta nueva es explícito", async ({
    page,
  }) => {
    await page.goto("/");
    await signIn(page, PIN.barra);
    await expect(accountBar(page)).toContainText("Cuenta nueva");
    for (const table of [null, null, null, 3]) await saveCoke(page, table);

    await page.getByRole("link", { name: "Cuentas abiertas" }).tap();
    await page
      .getByRole("listitem", { name: "Cuenta A-0004" })
      .getByRole("button", { name: "Abrir" })
      .tap();

    const label = accountBar(page).getByText("Mesa 3 · A-0004");
    await expect(label).toBeInViewport();
    await menu(page).getByRole("listitem").last().scrollIntoViewIfNeeded();
    await expect(menu(page).getByRole("listitem").last()).toBeInViewport();
    await expect(label).toBeInViewport();

    const fresh = accountBar(page).getByRole("button", {
      name: "Nueva cuenta",
    });
    await expect(fresh).toBeInViewport();
    const box = await fresh.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await fresh.tap();

    await expect(accountBar(page)).toContainText("Cuenta nueva");
    await expect(accountBar(page)).not.toContainText("A-0004");
    await expect(
      page.getByRole("button", { name: /^Ver orden · 0 productos/ }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Cuentas abiertas" }).tap();
    const account = page.getByRole("listitem", { name: "Cuenta A-0004" });
    await expect(account).toContainText("Mesa 3");
    await expect(account).toContainText("$25.00");
  });

  test("a long account name keeps its folio clear of the phone toasts", async ({
    page,
  }) => {
    const name =
      "María Fernanda de los Ángeles Rodríguez Villaseñor de la Garza";
    await page.goto("/");
    await signIn(page, PIN.barra);
    await addProduct(page, "Coca Cola");
    await page.getByRole("button", { name: /^Ver orden/ }).tap();
    const sheet = page.getByRole("dialog", { name: "Orden actual" });
    await sheet.getByRole("radio", { name: "Entrega" }).tap();
    await sheet.getByLabel("Nombre del cliente").fill(name);
    await sheet.getByLabel("Teléfono").fill("5512345678");
    await sheet.getByLabel("Dirección de entrega").fill("Calle 5 #10");
    await sheet.getByRole("button", { name: "Guardar cuenta" }).tap();
    await expect(sheet).toBeHidden();

    await page.getByRole("link", { name: "Cuentas abiertas" }).tap();
    await page
      .getByRole("listitem", { name: "Cuenta A-0001" })
      .getByRole("button", { name: "Abrir" })
      .tap();
    const bar = accountBar(page);
    await expect(bar).toContainText(`Entrega · ${name} · A-0001`);

    await page.getByRole("button", { name: /^Ver orden/ }).tap();
    await sheet.getByLabel("Dirección de entrega").fill("");
    await sheet.getByRole("button", { name: "Guardar cuenta" }).tap();
    await sheet.getByRole("button", { name: "Cerrar menú" }).tap();
    await expect(sheet).toBeHidden();

    const toast = page
      .getByRole("region", { name: "Avisos" })
      .getByRole("alert")
      .filter({ hasText: "Falta la dirección" });
    await expect(toast).toBeVisible();
    const barBox = await bar.boundingBox();
    const toastBox = await toast.boundingBox();
    if (!barBox || !toastBox) throw new Error("Bar or toast is not visible");
    expect(barBox.height).toBeGreaterThan(56);
    expect(toastBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
  });
});
