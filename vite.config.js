import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "path";
import { VitePWA } from "vite-plugin-pwa";
import { isPreviewBuild, requireSettings } from "./src/build/environment.ts";
import { requireNoSecretKeys } from "./src/build/secret-keys.ts";

// index.html is the app (src/app). The kitchen view is its `#/cocina` route.
// prototype.html and prototype-comanda.html keep the original prototype
// runnable as a visual and behavioural reference; it is not extended.
requireSettings(process.env);

function refuseSecretKeys() {
  let folder;
  return {
    name: "karma-refuse-secret-keys",
    apply: "build",
    configResolved({ root, build }) {
      folder = resolve(root, build.outDir);
    },
    closeBundle: {
      order: "post",
      sequential: true,
      handler: () => requireNoSecretKeys(folder),
    },
  };
}

export default defineConfig({
  define: {
    "import.meta.env.KARMA_PREVIEW": JSON.stringify(
      isPreviewBuild(process.env),
    ),
  },
  plugins: [
    react(),
    tailwindcss(),
    // App shell for offline use (EVL-126 [B]): after one online visit the
    // service worker serves the app, including the bundled catalog.
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg"],
      manifest: {
        id: "/",
        name: "Karma POS",
        short_name: "Karma",
        description: "Punto de venta de Karma",
        lang: "es-MX",
        display: "standalone",
        start_url: "/",
        theme_color: "#f0eee6",
        background_color: "#f0eee6",
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml" },
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png}"],
        navigateFallback: "/index.html",
      },
    }),
    refuseSecretKeys(),
  ],
  test: {
    include: ["src/**/*.test.{ts,tsx,js,jsx}"],
    passWithNoTests: true,
    environment: "jsdom",
    setupFiles: ["src/test/setup.ts"],
  },
  server: {
    fs: { deny: [".env", ".env.*", "*.{crt,pem}"] },
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        prototype: resolve(__dirname, "prototype.html"),
        prototypeComanda: resolve(__dirname, "prototype-comanda.html"),
      },
    },
  },
});
