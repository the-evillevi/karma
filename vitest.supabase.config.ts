import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

const ADDRESS_AND_KEYS = "supabase/status.local";

if (existsSync(ADDRESS_AND_KEYS)) process.loadEnvFile(ADDRESS_AND_KEYS);

export default defineConfig({
  test: {
    include: ["supabase/tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
