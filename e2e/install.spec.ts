import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

type ManifestIcon = {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
};
type Manifest = {
  id?: string;
  name: string;
  short_name: string;
  display: string;
  start_url: string;
  icons: ManifestIcon[];
};

async function manifestOf(
  page: Page,
): Promise<{ url: string; body: Manifest }> {
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).not.toBeNull();
  const url = new URL(href ?? "", page.url()).toString();
  const response = await page.request.get(url);
  expect(response.ok()).toBe(true);
  return { url, body: (await response.json()) as Manifest };
}

async function pngSize(page: Page, url: string) {
  return page.evaluate(async (src) => {
    const response = await fetch(src);
    const bitmap = await createImageBitmap(await response.blob());
    return {
      type: response.headers.get("content-type"),
      width: bitmap.width,
      height: bitmap.height,
    };
  }, url);
}

function iconFor(manifest: Manifest, size: string, purpose: string) {
  return manifest.icons.find(
    (icon) =>
      icon.type === "image/png" &&
      icon.sizes === size &&
      (icon.purpose ?? "any").split(" ").includes(purpose),
  );
}

test("Android ofrece instalar Karma", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Captura tu PIN para entrar")).toBeVisible();
  const { url, body } = await manifestOf(page);

  expect(body.id).toBe("/");
  expect(body.start_url).toBe("/");
  for (const [size, purpose] of [
    ["192x192", "any"],
    ["512x512", "any"],
    ["512x512", "maskable"],
  ]) {
    const icon = iconFor(body, size, purpose);
    expect(icon, `${size} ${purpose} PNG icon`).toBeDefined();
    const png = await pngSize(page, new URL(icon?.src ?? "", url).toString());
    expect(png).toEqual({
      type: "image/png",
      width: Number(size.split("x")[0]),
      height: Number(size.split("x")[0]),
    });
  }
  expect(
    body.icons.filter((icon) => icon.purpose?.includes("any maskable")),
  ).toEqual([]);

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
});

test("La app instalada abre a pantalla completa y sin conexión", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const { body } = await manifestOf(page);
  expect(body.display).toBe("standalone");
  expect(body.short_name).toBe("Karma");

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
  await expect(page.getByText("Captura tu PIN para entrar")).toBeVisible();
  for (const size of ["192", "512"]) {
    const response = await page.evaluate(
      (src) => fetch(src).then((r) => r.status),
      `/icon-${size}.png`,
    );
    expect(response).toBe(200);
  }
});
