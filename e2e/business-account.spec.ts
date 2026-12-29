import { expect, test } from "@playwright/test";
import {
  addProduct,
  createUser,
  order,
  signIn,
  signInBusiness,
  typePin,
} from "./helpers.ts";
import { BUSINESS, NEW_DEVICE } from "./supabase.ts";

test.describe("dispositivo nuevo", () => {
  test.use({ storageState: NEW_DEVICE });

  test("[D] Un dispositivo nuevo se autoriza, crea su Admin y Sofi entra sin conexión", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await signInBusiness(page, { ...BUSINESS, password: "otra" });
    await expect(page.getByRole("alert")).toHaveText(
      "Correo o contraseña incorrectos.",
    );
    await signInBusiness(page);

    await expect(page.getByText("Crea tu PIN de Admin")).toBeVisible();
    await typePin(page, "7391");
    await expect(page.getByText("Repite tu PIN")).toBeVisible();
    await typePin(page, "7392");
    await expect(
      page.getByRole("main").getByText("Los PIN no coinciden"),
    ).toBeVisible();
    await typePin(page, "7391");
    await expect(page.getByText("Repite tu PIN")).toBeVisible();
    await typePin(page, "7391");

    await page.getByRole("link", { name: "Usuarios" }).click();
    await createUser(page, { name: "Sofi", role: "Mesero", pin: "4821" });
    await expect(page.getByRole("listitem", { name: "Sofi" })).toContainText(
      "Mesero",
    );

    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(() =>
        page.evaluate(() => navigator.serviceWorker.controller !== null),
      )
      .toBe(true);
    await context.setOffline(true);
    await page.goto("/");
    await page.reload();
    await signIn(page, "4821");
    await expect(page.getByRole("banner")).toContainText("Sofi");
    await expect(page.getByRole("link", { name: "Usuarios" })).toHaveCount(0);
    await addProduct(page, "Coca Cola");
    await expect(order(page).getByTestId("order-total")).toHaveText("$25.00");
  });

  test("[D] Sin conexión, un dispositivo nuevo explica que necesita internet", async ({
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
    await context.setOffline(true);
    await page.reload();
    await page.getByLabel("Correo").fill(BUSINESS.email);
    await page.getByLabel("Contraseña").fill(BUSINESS.password);
    await page.getByRole("button", { name: "Iniciar sesión" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Sin conexión. Para iniciar sesión necesitas internet.",
    );
  });
});

test("[D] El Admin que olvidó su PIN lo cambia con la cuenta del negocio", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Olvidé mi PIN de Admin" }).click();
  await signInBusiness(page);
  await expect(page.getByText("Crea tu PIN nuevo de Admin")).toBeVisible();
  await typePin(page, "8264");
  await expect(page.getByText("Repite tu PIN")).toBeVisible();
  await typePin(page, "8264");
  await expect(page.getByRole("link", { name: "Usuarios" })).toBeVisible();

  await page.reload();
  await typePin(page, "1111");
  await expect(
    page.getByRole("main").getByText("PIN incorrecto"),
  ).toBeVisible();
  await signIn(page, "8264");
  await expect(page.getByRole("banner")).toContainText("Admin");
});

test.describe("teléfono", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("[C] El panel de usuarios cabe en un teléfono", async ({ page }) => {
    await page.goto("/");
    await signIn(page, "1111");
    await page.getByRole("link", { name: "Usuarios" }).click();
    await expect(
      page.getByRole("button", { name: "Desactivar Mesero" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    for (const button of await page
      .getByRole("listitem")
      .getByRole("button")
      .all()) {
      const box = await button.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  });
});
