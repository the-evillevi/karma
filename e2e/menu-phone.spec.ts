import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { PIN, menu, signIn } from "./helpers.ts";

const PHONE = { width: 390, height: 844 };

test.use({ viewport: PHONE, hasTouch: true });

async function openMenuAsAdmin(page: Page): Promise<void> {
  await page.goto("/");
  await signIn(page, PIN.admin);
  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: "Menú" })
    .click();
  await expect(page.getByRole("heading", { name: "Menú" })).toBeVisible();
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

async function expectInsideScreen(target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
  expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
}

async function expectActionsReachable(
  dialog: Locator,
  saveLabel: string,
): Promise<void> {
  for (const action of [
    dialog.getByRole("button", { name: saveLabel, exact: true }),
    dialog.getByRole("button", { name: "Cancelar", exact: true }),
  ]) {
    await expect(action).toBeInViewport({ ratio: 1 });
    await expectInsideScreen(action);
  }
}

async function expectFitsPhone(
  page: Page,
  dialog: Locator,
  saveLabel: string,
): Promise<void> {
  await expect(dialog).toBeVisible();
  await expectInsideScreen(dialog);
  await expectNoHorizontalScroll(page);
  await expectActionsReachable(dialog, saveLabel);

  const controls = dialog.locator("input, select, button");
  const count = await controls.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const control = controls.nth(index);
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 1 });
    await expectInsideScreen(control);
    await expectNoHorizontalScroll(page);
    await expectActionsReachable(dialog, saveLabel);
  }
  await expectInsideScreen(dialog);
}

async function expectScrollsVertically(dialog: Locator): Promise<void> {
  expect(
    await dialog.evaluate((root) =>
      [root, ...root.querySelectorAll("*")].some((element) => {
        const overflowY = getComputedStyle(element).overflowY;
        return (
          (overflowY === "auto" || overflowY === "scroll") &&
          element.scrollHeight > element.clientHeight
        );
      }),
    ),
  ).toBe(true);
}

async function cancel(dialog: Locator): Promise<void> {
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("[B] Admin edita el menú desde el teléfono", async ({ page }) => {
  await openMenuAsAdmin(page);
  await expectNoHorizontalScroll(page);

  const latte = page.getByRole("listitem", { name: "Latte", exact: true });
  await latte.getByRole("button", { name: "Editar Latte" }).click();
  const edit = page.getByRole("dialog", { name: "Editar producto" });
  await expectFitsPhone(page, edit, "Guardar cambios");

  const price = edit.getByLabel("Precio de Latte", { exact: true });
  await price.scrollIntoViewIfNeeded();
  await price.fill("70");
  await expectActionsReachable(edit, "Guardar cambios");
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(edit).toBeHidden();
  await expect(latte.getByText("$70.00")).toBeVisible();

  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: "Venta", exact: true })
    .click();
  await expect(
    menu(page).getByRole("button", { name: /^Latte\s*\$/ }),
  ).toContainText("$70.00");
});

test("[B] Todos los diálogos de Menú caben en el teléfono", async ({
  page,
}) => {
  await openMenuAsAdmin(page);

  await page.getByRole("button", { name: "Nuevo producto" }).click();
  const newProduct = page.getByRole("dialog", { name: "Nuevo producto" });
  await expectFitsPhone(page, newProduct, "Guardar producto");
  await cancel(newProduct);

  await page
    .getByRole("listitem", { name: "Latte", exact: true })
    .getByRole("button", { name: "Editar Latte" })
    .click();
  const editProduct = page.getByRole("dialog", { name: "Editar producto" });
  await expectFitsPhone(page, editProduct, "Guardar cambios");
  await cancel(editProduct);

  await page.getByRole("button", { name: "Nueva categoría" }).click();
  const newCategory = page.getByRole("dialog", { name: "Nueva categoría" });
  await expectFitsPhone(page, newCategory, "Guardar categoría");
  await cancel(newCategory);

  await page.getByRole("tab", { name: "Modificadores" }).click();

  await page
    .getByRole("button", { name: "Agregar opción a Tipo de leche" })
    .click();
  const newOption = page.getByRole("dialog", { name: "Nueva opción" });
  await expectFitsPhone(page, newOption, "Guardar opción");
  await cancel(newOption);

  await page
    .getByRole("region", { name: "Tipo de leche" })
    .getByRole("listitem", { name: "Avena", exact: true })
    .getByRole("button", { name: "Editar Avena" })
    .click();
  const editOption = page.getByRole("dialog", { name: "Editar opción" });
  await expectFitsPhone(page, editOption, "Guardar cambios");
  await cancel(editOption);

  await page.getByRole("button", { name: "Nuevo grupo" }).click();
  const newGroup = page.getByRole("dialog", { name: "Nuevo grupo" });
  await expectFitsPhone(page, newGroup, "Guardar grupo");
  const addOption = newGroup.getByRole("button", { name: "Agregar opción" });
  for (let added = 0; added < 8; added += 1) {
    await addOption.scrollIntoViewIfNeeded();
    await addOption.click();
  }
  await expectScrollsVertically(newGroup);
  await expectFitsPhone(page, newGroup, "Guardar grupo");
  await cancel(newGroup);
});
