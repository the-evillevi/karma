import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PIN, addProduct, signIn, typePin } from "./helpers.ts";
import {
  AUTHORIZED_PREVIEW,
  BUSINESS,
  NEW_DEVICE,
  PREVIEW_SITE,
} from "./supabase.ts";

function notice(page: Page) {
  return page.getByText("Prueba: estas ventas no son reales");
}

async function expectNoticeOnTop(page: Page) {
  await expect(notice(page)).toBeInViewport({ ratio: 1 });
  const covered = await notice(page).evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const middle = document.elementsFromPoint(
      left + width / 2,
      top + height / 2,
    );
    const zIndex = (node: Element) => Number(getComputedStyle(node).zIndex);
    return middle.some(
      (node) => node !== element && zIndex(node) >= zIndex(element),
    );
  });
  expect(covered).toBe(false);
}

test("La vista previa se distingue de la app real: la publicada no lo dice", async ({
  page,
}) => {
  await page.goto("/");
  await signIn(page, PIN.barra);
  await expect(notice(page)).toHaveCount(0);
});

test.describe("vista previa sin variables", () => {
  test.use({ baseURL: PREVIEW_SITE, storageState: NEW_DEVICE });

  test("Sin variables no se usa producción por accidente", async ({ page }) => {
    const contacted: string[] = [];
    page.on("request", (request) => {
      if (!request.url().startsWith(PREVIEW_SITE)) {
        contacted.push(request.url());
      }
    });
    await page.goto("/");
    await expectNoticeOnTop(page);
    await page.getByLabel("Correo").fill(BUSINESS.email);
    await page.getByLabel("Contraseña").fill(BUSINESS.password);
    await page.getByRole("button", { name: "Iniciar sesión" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Falta conectar Karma con Supabase",
    );
    expect(contacted).toEqual([]);
  });
});

test.describe("vista previa en un teléfono", () => {
  test.use({
    baseURL: PREVIEW_SITE,
    storageState: AUTHORIZED_PREVIEW,
    viewport: { width: 390, height: 844 },
  });

  test("La vista previa se distingue de la app real: también al cobrar", async ({
    page,
  }) => {
    await page.goto("/");
    await expectNoticeOnTop(page);
    await typePin(page, PIN.barra);
    await addProduct(page, "Coca Cola");
    await expectNoticeOnTop(page);
    expect(
      await page.evaluate(() => {
        const { scrollHeight, scrollWidth } = document.documentElement;
        return (
          scrollHeight <= window.innerHeight && scrollWidth <= window.innerWidth
        );
      }),
    ).toBe(true);

    await page.getByRole("button", { name: /^Ver orden/ }).click();
    const order = page.getByRole("dialog", { name: "Orden actual" });
    await expect(order).toBeInViewport({ ratio: 1 });
    await expectNoticeOnTop(page);
    const [noticeBox, orderBox] = await Promise.all([
      notice(page).boundingBox(),
      order.boundingBox(),
    ]);
    expect(orderBox?.y).toBeGreaterThanOrEqual(noticeBox?.height ?? Infinity);

    await order.getByRole("button", { name: "Cobrar · $25.00" }).click();
    await expect(page.getByRole("dialog", { name: /Cobrar/ })).toBeVisible();
    await expectNoticeOnTop(page);
  });
});
