import { defineConfig } from "vitest/config";

// Tests de backend con convex-test (plan `seguridad`). Los `*.test.ts` de
// `convex/` son helpers puros que se lanzan con `npx tsx`; los de vitest usan
// el sufijo `.vitest.ts` para no mezclarse.
export default defineConfig({
  test: {
    environment: "edge-runtime",
    include: ["convex/**/*.vitest.ts"],
    exclude: ["**/node_modules/**"],
    server: { deps: { inline: ["convex-test"] } },
    // Variables que `createAuth` (convex/auth.ts) exige al montar las rutas de
    // Better-Auth en `convex/http.ts`. Valores locales, nunca los de producción.
    env: {
      SITE_URL: "http://localhost:4200",
      APP_URL: "http://localhost:4200",
      CONVEX_SITE_URL: "http://127.0.0.1:3211",
      BETTER_AUTH_SECRET: "secreto-solo-para-tests-0123456789abcdef",
    },
  },
});
