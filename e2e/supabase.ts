import type { BrowserContext } from "@playwright/test";

export const SUPABASE_URL = "https://karma.supabase.test";
export const AUTHORIZED_DEVICE = "test-results/authorized-device.json";
export const AUTHORIZED_PREVIEW = "test-results/authorized-preview.json";
export const PREVIEW_SITE = "http://localhost:4174";
export const NEW_DEVICE = { cookies: [], origins: [] };

export const BUSINESS = {
  email: "carlos@ejemplo.com",
  password: "clave-de-prueba",
};

export async function fakeSupabase(context: BrowserContext): Promise<void> {
  await context.route(`${SUPABASE_URL}/auth/v1/token**`, async (route) => {
    const { email, password } = route.request().postDataJSON() as {
      email?: string;
      password?: string;
    };
    const accepted = email === BUSINESS.email && password === BUSINESS.password;
    await route.fulfill({
      status: accepted ? 200 : 400,
      headers: { "access-control-allow-origin": "*" },
      json: accepted
        ? {
            access_token: "e30.e30.e30",
            token_type: "bearer",
            expires_in: 3600,
            refresh_token: "prueba",
            user: { id: "cuenta-carlos", email },
          }
        : { error_code: "invalid_credentials", msg: "Invalid credentials" },
    });
  });
}
