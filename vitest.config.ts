import { defineConfig } from 'vitest/config';

/**
 * Deliberately NOT vite.config.ts.
 *
 * That config loads the PWA plugin, Tailwind and the React transform, none of
 * which these tests need: everything under test is a pure module, so a plain
 * Node environment with esbuild's TypeScript stripping is enough and starts an
 * order of magnitude faster.
 *
 * `environment: 'node'` is safe even for expenseExport.ts, which touches
 * `document` and `navigator` -- it only does so inside downloadFile() and
 * copyAsTsv(), which are the two functions no test calls. And expenseMath.ts
 * imports from expenses.ts with `import type` only, so no Supabase client is
 * constructed at import time. Keep both of those true.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    reporters: ['default']
  }
});
