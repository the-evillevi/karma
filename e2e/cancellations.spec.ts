import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PIN, addProduct, order, signIn } from "./helpers.ts";

const section = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).click();

async function confirmWithReason(page: Page, reason: string, action: string) {
  const dialog = page.getByRole("dialog").last();
  await dialog.getByLabel("Motivo").fill(reason);
  await dialog.getByRole("button", { name: action }).click();
}

async function addLattes(page: Page, count: number) {
  for (let index = 0; index < count; index += 1) {
    await addProduct(page, "Latte");
    await page.getByRole("button", { name: "Agregar · $65.00" }).click();
  }
}

test("[A] [B] Admin corrige lo enviado a cocina y luego cancela la cuenta", async ({
  page,
}) => {
  await page.goto("/");
  await signIn(page, PIN.admin);
  await addLattes(page, 2);
  await order(page).getByRole("button", { name: "Enviar comanda" }).click();
  await expect(order(page).getByText("Sin productos")).toBeVisible();

  await section(page, "Cuentas abiertas");
  await page.getByRole("button", { name: "Abrir" }).click();
  await order(page).getByRole("button", { name: "Cancelar Latte" }).click();
  await confirmWithReason(page, "Pedido por error", "Cancelar 1 × Latte");
  await expect(order(page).getByTestId("order-total")).toHaveText("$65.00");

  await section(page, "Cocina");
  const comanda = page.getByRole("listitem", { name: "Comanda A-0001" });
  await expect(comanda.getByText("1 cancelado")).toBeVisible();

  await section(page, "Cuentas abiertas");
  await page.getByRole("button", { name: "Cancelar A-0001" }).click();
  await confirmWithReason(page, "El cliente se fue", "Cancelar cuenta");
  await expect(page.getByText("No hay cuentas abiertas")).toBeVisible();

  await page.reload();
  await signIn(page, PIN.barra);
  await expect(page.getByText("No hay cuentas abiertas")).toBeVisible();
  await section(page, "Cocina");
  await expect(comanda.getByText("Cancelada", { exact: true })).toBeVisible();
  await comanda.getByRole("button", { name: "Enterado" }).click();
  await expect(page.getByText("Sin comandas pendientes")).toBeVisible();
  await page.reload();
  await signIn(page, PIN.barra);
  await expect(page.getByText("Sin comandas pendientes")).toBeVisible();
});

test("[C] [D] Admin anula una venta y el corte muestra el neto", async ({
  page,
}) => {
  await page.goto("/");
  await signIn(page, PIN.admin);
  for (const folio of ["A-0001", "A-0002"]) {
    await addProduct(page, "Americano");
    await page.getByRole("button", { name: "Agregar · $50.00" }).click();
    await page.getByRole("button", { name: "Cobrar · $50.00" }).click();
    const checkout = page.getByRole("dialog", { name: `Cobrar ${folio}` });
    await checkout.getByLabel("Efectivo recibido").fill("50");
    await checkout.getByRole("button", { name: "Registrar pago" }).click();
    await page.getByRole("button", { name: "Listo" }).click();
  }

  await section(page, "Ventas de hoy");
  await page.getByRole("button", { name: "Anular A-0002" }).click();
  const refund = (name: string) => page.getByRole("radio", { name });
  await refund("Efectivo").focus();
  await page.keyboard.press("ArrowRight");
  await expect(refund("Tarjeta manual")).toBeChecked();
  await expect(refund("Tarjeta manual")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(refund("Efectivo")).toBeChecked();
  await confirmWithReason(page, "Cobro duplicado", "Anular venta");
  const voided = page.getByRole("listitem", { name: "Venta A-0002" });
  await expect(voided.getByText("Anulada", { exact: true })).toBeVisible();

  await page.reload();
  await signIn(page, PIN.barra);
  const tile = (label: string) =>
    page.getByText(label, { exact: true }).locator("..").locator("dd");
  await expect(tile("Vendido")).toHaveText("$100.00");
  await expect(tile("Anulado")).toHaveText("$50.00");
  await expect(tile("Neto")).toHaveText("$50.00");
  await expect(tile("Efectivo neto")).toHaveText("$50.00");
  await expect(
    page.getByRole("list", { name: "Cancelaciones y anulaciones" }),
  ).toContainText("Cobro duplicado");
  await expect(page.getByRole("button", { name: /^Anular/ })).toHaveCount(0);
});

test("[A] [C] Otra pestaña no pide cobrar ni devolver lo que ya se corrigió", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await signIn(page, PIN.admin);
  const other = await context.newPage();
  await other.goto("/");
  await signIn(other, PIN.admin);

  await addProduct(page, "Americano");
  await page.getByRole("button", { name: "Agregar · $50.00" }).click();
  await page.getByRole("button", { name: "Cobrar · $50.00" }).click();
  await section(other, "Cuentas abiertas");
  await other.getByRole("button", { name: "Cancelar A-0001" }).click();
  await confirmWithReason(other, "El cliente se fue", "Cancelar cuenta");
  const checkout = page.getByRole("dialog", { name: "Cobrar A-0001" });
  await expect(checkout.getByRole("alert")).toHaveText(
    "Esta cuenta se canceló en otra pantalla. No la cobres.",
  );
  await expect(
    checkout.getByRole("button", { name: "Registrar pago" }),
  ).toHaveCount(0);
  await checkout.getByRole("button", { name: "Entendido" }).click();

  await addProduct(page, "Americano");
  await page.getByRole("button", { name: "Agregar · $50.00" }).click();
  await page.getByRole("button", { name: "Cobrar · $50.00" }).click();
  await page.getByLabel("Efectivo recibido").fill("50");
  await page.getByRole("button", { name: "Registrar pago" }).click();
  await page.getByRole("button", { name: "Listo" }).click();
  for (const tab of [page, other]) {
    await section(tab, "Ventas de hoy");
    await tab.getByRole("button", { name: "Anular A-0002" }).click();
  }
  await confirmWithReason(page, "Cobro duplicado", "Anular venta");
  const refund = other.getByRole("dialog", { name: "Anular venta A-0002" });
  await expect(refund.getByRole("alert")).toHaveText(
    "Esta venta ya se anuló en otra pantalla. No devuelvas el dinero otra vez.",
  );
  await expect(
    refund.getByRole("button", { name: "Anular venta" }),
  ).toHaveCount(0);
});

test("[B] Otra pestaña cancela la misma partida sin romper la pantalla", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await signIn(page, PIN.admin);
  await addLattes(page, 2);
  await addProduct(page, "Coca Cola");
  await order(page).getByRole("button", { name: "Enviar comanda" }).click();
  await section(page, "Cuentas abiertas");
  await page.getByRole("button", { name: "Abrir" }).click();
  const other = await context.newPage();
  await other.goto("/");
  await signIn(other, PIN.admin);

  const reopen = async () => {
    await section(other, "Cuentas abiertas");
    await other.getByRole("button", { name: "Abrir" }).click();
  };
  for (const name of ["Coca Cola", "Latte"]) {
    await reopen();
    for (const tab of [page, other]) {
      await order(tab)
        .getByRole("button", { name: `Cancelar ${name}` })
        .click();
    }
    await confirmWithReason(page, "Pedido por error", `Cancelar 1 × ${name}`);
    const dialog = other.getByRole("dialog", { name: `Cancelar ${name}` });
    await expect(dialog.getByRole("alert")).toHaveText(
      "Esta cuenta cambió en otra pantalla. Vuelve y revísala antes de cancelar.",
    );
    await dialog.getByRole("button", { name: "Volver" }).click();
    await expect(order(other).getByTestId("account-changed")).toBeVisible();
  }
  await reopen();
  await expect(order(other).getByTestId("order-total")).toHaveText("$65.00");
  await expect(order(other).getByText("Coca Cola")).toHaveCount(0);
});

test.describe("en teléfono", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("[A] Admin cancela desde la estación en teléfono", async ({ page }) => {
    await page.goto("/");
    await signIn(page, PIN.admin);
    await addLattes(page, 1);
    const openSheet = page.getByRole("button", { name: /^Ver orden/ });
    const sheet = page.getByRole("dialog", { name: "Orden actual" });
    await openSheet.tap();
    await sheet.getByRole("button", { name: "Enviar comanda" }).tap();
    await expect(sheet).toBeHidden();

    await section(page, "Cuentas abiertas");
    await page.getByRole("button", { name: "Abrir" }).tap();
    await openSheet.tap();
    await expect(
      sheet.getByRole("button", { name: "Cancelar Latte" }),
    ).toBeInViewport();
    const fits = await sheet.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    );
    expect(fits).toBe(true);

    await sheet.getByRole("button", { name: "Cancelar cuenta" }).tap();
    await confirmWithReason(page, "El cliente se fue", "Cancelar cuenta");
    await expect(sheet).toBeHidden();
    await expect(
      page.getByRole("region", { name: "Cuenta en edición" }),
    ).toContainText("Cuenta nueva");
    await section(page, "Cuentas abiertas");
    await expect(page.getByText("No hay cuentas abiertas")).toBeVisible();
  });
});
