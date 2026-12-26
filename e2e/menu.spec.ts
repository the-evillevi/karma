import { expect, test } from "@playwright/test";
import { PIN, addProduct, menu, signIn } from "./helpers.ts";

test("[A] Los cambios del menú sobreviven a una recarga sin red", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
  await signIn(page, PIN.admin);

  await page.getByRole("link", { name: "Menú" }).click();
  const latte = page.getByRole("listitem", { name: "Latte", exact: true });
  await latte.getByRole("button", { name: "Editar Latte" }).click();
  const edit = page.getByRole("dialog", { name: "Editar producto" });
  await edit.getByLabel("Precio de Latte", { exact: true }).fill("70");
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(edit).toBeHidden();
  await expect(latte.getByText("$70.00")).toBeVisible();
  const croissant = page.getByRole("listitem", { name: "Croissant Dulce" });
  await croissant
    .getByRole("button", { name: "Disponible Croissant Dulce" })
    .click();
  await expect(
    croissant.getByRole("button", {
      name: "Agotado Croissant Dulce",
      pressed: true,
    }),
  ).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await signIn(page, PIN.barra);
  await page.getByRole("link", { name: "Venta", exact: true }).click();
  await expect(
    menu(page).getByRole("button", { name: /^Latte\s*\$/ }),
  ).toContainText("$70.00");
  await expect(
    menu(page).getByRole("button", { name: /^Croissant Dulce\s*\$/ }),
  ).toBeDisabled();
});

test("[E] Quitar un grupo de un producto sobrevive a una recarga sin red", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
  await signIn(page, PIN.admin);

  await page.getByRole("link", { name: "Menú" }).click();
  await page
    .getByRole("listitem", { name: "Latte", exact: true })
    .getByRole("button", { name: "Editar Latte" })
    .click();
  const edit = page.getByRole("dialog", { name: "Editar producto" });
  await edit.getByRole("button", { name: "Quitar Shot de sabor" }).click();
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(edit).toBeHidden();

  await context.setOffline(true);
  await page.reload();
  await signIn(page, PIN.barra);
  await page.getByRole("link", { name: "Venta", exact: true }).click();
  await menu(page)
    .getByRole("button", { name: /^Latte\s*\$/ })
    .click();
  const sale = page.getByRole("dialog", { name: "Latte" });
  await expect(
    sale.getByRole("radiogroup", { name: "Tipo de leche" }),
  ).toBeVisible();
  await expect(sale.getByRole("group", { name: "Shot de sabor" })).toHaveCount(
    0,
  );
});

test("EVL-204 [A] Una opción única opcional se elige y se quita con el teclado", async ({
  page,
}) => {
  await page.goto("/");
  await signIn(page, PIN.admin);
  await page.getByRole("link", { name: "Menú" }).click();
  await page.getByRole("tab", { name: "Modificadores" }).click();
  await page.getByRole("button", { name: "Nuevo grupo" }).click();
  const group = page.getByRole("dialog", { name: "Nuevo grupo" });
  await group.getByLabel("Nombre", { exact: true }).fill("Hielo");
  await group.getByLabel("Mínimo").fill("0");
  await group.getByLabel("Máximo").fill("1");
  await group.getByLabel("Nombre de la opción 1").fill("Poco");
  await group.getByRole("button", { name: "Agregar opción" }).click();
  await group.getByLabel("Nombre de la opción 2").fill("Mucho");
  await group.getByRole("button", { name: "Guardar grupo" }).click();
  await expect(group).toBeHidden();
  await page.getByRole("tab", { name: "Productos" }).click();
  await page.getByRole("button", { name: "Editar Coca Cola" }).click();
  const edit = page.getByRole("dialog", { name: "Editar producto" });
  await edit.getByLabel("Agregar grupo").selectOption({ label: "Hielo" });
  await edit.getByRole("button", { name: "Agregar", exact: true }).click();
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(edit).toBeHidden();

  await page.getByRole("link", { name: "Venta", exact: true }).click();
  await addProduct(page, "Coca Cola");
  const sale = page.getByRole("dialog", { name: "Coca Cola" });
  const little = sale.getByRole("radio", { name: "Poco" });
  const plenty = sale.getByRole("radio", { name: "Mucho" });
  await little.focus();
  await page.keyboard.press("Space");
  await expect(little).toBeChecked();
  await page.keyboard.press("ArrowRight");
  await expect(plenty).toBeChecked();
  await page.keyboard.press("Space");
  await expect(plenty).not.toBeChecked();
  await expect(little).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(plenty).toBeChecked();

  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await expect(plenty).not.toBeChecked();
});
