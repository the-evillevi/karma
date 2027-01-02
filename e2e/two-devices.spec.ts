import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { PIN, addProduct, fillAccount, order, signIn } from "./helpers.ts";
import { NEW_DEVICE, authorizedBusiness, fakeSupabase } from "./supabase.ts";

const PIN_SCREEN = "Captura tu PIN para entrar";

async function openTwoDevices(tablet: Page, browser: Browser) {
  const business = await authorizedBusiness();
  const onTablet = await fakeSupabase(tablet.context(), business);
  const phoneContext = await browser.newContext({ storageState: NEW_DEVICE });
  const onPhone = await fakeSupabase(phoneContext, business);
  const phone = await phoneContext.newPage();
  await tablet.goto("/");
  await phone.goto("/");
  await fillAccount(phone);
  await expect(phone.getByText(PIN_SCREEN)).toBeVisible();
  return { phone, phoneContext, onTablet, onPhone };
}

async function captureMesa3(page: Page): Promise<void> {
  await addProduct(page, "Americano");
  await page.getByRole("button", { name: /^Agregar · / }).click();
  await order(page).getByRole("radio", { name: "Mesa", exact: true }).click();
  await order(page).getByRole("radio", { name: "Mesa 3" }).click();
}

const goTo = (page: Page, section: string | RegExp) =>
  page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: section })
    .click();

test("[B] Un dispositivo nuevo recibe al equipo antes de pedir un PIN", async ({
  page: tablet,
  browser,
}) => {
  const { phone, phoneContext } = await openTwoDevices(tablet, browser);
  await expect(phone.getByText("Crea tu PIN de Admin")).toHaveCount(0);
  await signIn(phone, PIN.mesero);

  await test.step("[A] Una cuenta abierta en un teléfono aparece en la tablet", async () => {
    await signIn(tablet, PIN.barra);
    await goTo(tablet, "Cuentas");
    await captureMesa3(phone);
    await order(phone).getByRole("button", { name: "Guardar cuenta" }).click();
    const account = tablet.getByLabel("Cuenta B-0001", { exact: true });
    await expect(account).toContainText("Mesa 3");
    await expect(account).toContainText("$50.00");
  });

  await test.step("[A] Una comanda enviada desde un teléfono aparece en Cocina", async () => {
    await goTo(tablet, "Cocina");
    await captureMesa3(phone);
    await order(phone).getByRole("button", { name: "Enviar comanda" }).click();
    await expect(tablet.getByLabel("Comanda B-0002")).toContainText(
      "Americano",
    );
  });
  await phoneContext.close();
});

test("[A] Al reconectar llega sólo lo que faltaba", async ({
  page: tablet,
  browser,
}) => {
  const { phone, phoneContext, onTablet } = await openTwoDevices(
    tablet,
    browser,
  );
  await signIn(tablet, PIN.barra);
  await signIn(phone, PIN.barra);
  await addProduct(tablet, "Coca Cola");
  onTablet.setReachable(false);
  await tablet.context().setOffline(true);

  await captureMesa3(phone);
  await order(phone).getByRole("button", { name: "Guardar cuenta" }).click();
  await expect
    .poll(() => onTablet.log().at(-1)?.events[0].type)
    .toBe("order-saved");
  await tablet.context().setOffline(false);
  await tablet.waitForTimeout(1500);
  onTablet.setReachable(true);

  await test.step("[A] Una operación ajena no borra lo que estoy capturando", async () => {
    await expect(
      tablet.getByRole("button", { name: "Cobrar · $25.00" }),
    ).toBeVisible();
    await goTo(tablet, "Cuentas");
    await expect(
      tablet.getByLabel("Cuenta B-0001", { exact: true }),
    ).toBeVisible();
    await goTo(tablet, /^Venta$/);
    await expect(
      tablet.getByRole("button", { name: "Cobrar · $25.00" }),
    ).toBeVisible();
  });
  await phoneContext.close();
});
