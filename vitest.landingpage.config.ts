import { defineConfig } from 'vitest/config';

// Tests de la landing y de los servidores web (`scripts/`). No renderizan nada:
// atan los datos publicados en la web a sus fuentes de verdad en `convex/`, así
// que corren en Node. El compilador se carga porque esos datos viven junto a
// código que importa Angular.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['apps/landingpage/src/**/*.spec.ts', 'scripts/**/*.spec.mjs'],
    setupFiles: ['@angular/compiler'],
  },
});
