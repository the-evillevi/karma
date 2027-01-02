import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { BUSINESS, fakeSupabase } from "./supabase.ts";

export const PIN = { admin: "1111", barra: "2222", mesero: "3333" } as const;

export async function typePin(page: Page, pin: string): Promise<void> {
  for (const digit of pin) {
    await page.getByRole("button", { name: digit, exact: true }).click();
  }
}

export async function signInBusiness(
  page: Page,
  { email, password } = BUSINESS,
): ReturnType<typeof fakeSupabase> {
  const supabase = await fakeSupabase(page.context());
  await fillAccount(page, { email, password });
  return supabase;
}

export async function fillAccount(
  page: Page,
  { email, password } = BUSINESS,
): Promise<void> {
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
}

export async function createUser(
  page: Page,
  { name, role, pin }: { name: string; role: string; pin: string },
): Promise<void> {
  await page.getByRole("button", { name: "Nuevo usuario" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo usuario" });
  await dialog.getByLabel("Nombre").fill(name);
  await dialog.getByLabel("Rol").selectOption(role);
  await dialog.getByLabel("PIN").fill(pin);
  await dialog.getByRole("button", { name: "Guardar usuario" }).click();
  await expect(dialog).toBeHidden();
}

export async function authorizeDevice(
  page: Page,
): ReturnType<typeof fakeSupabase> {
  const supabase = await signInBusiness(page);
  await expect(page.getByText("Crea tu PIN de Admin")).toBeVisible();
  await typePin(page, PIN.admin);
  await expect(page.getByText("Repite tu PIN")).toBeVisible();
  await typePin(page, PIN.admin);
  await page.getByRole("link", { name: "Usuarios" }).click();
  await createUser(page, { name: "Barra", role: "Barra", pin: PIN.barra });
  await createUser(page, { name: "Mesero", role: "Mesero", pin: PIN.mesero });
  await page.getByRole("button", { name: "Salir" }).click();
  return supabase;
}

export async function signIn(page: Page, pin: string): Promise<void> {
  await expect(page.getByText("Captura tu PIN para entrar")).toBeVisible();
  await typePin(page, pin);
  await expect(
    page.getByRole("navigation", { name: "Secciones" }),
  ).toBeVisible();
}

export function menu(page: Page) {
  return page.getByRole("region", { name: "Menú" });
}

export function order(page: Page) {
  return page.getByRole("region", { name: "Orden actual" });
}

export async function addProduct(page: Page, name: string): Promise<void> {
  await menu(page)
    .getByRole("button", { name: new RegExp(`^${name}\\s*\\$`) })
    .click();
}
