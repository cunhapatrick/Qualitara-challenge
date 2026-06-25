import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // DB-backed integration tests need a little more headroom than the default.
    testTimeout: 20000,
    hookTimeout: 30000,
    // Run test files serially — they share one Postgres database.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      all: true,
      include: ['src/**'],
      // Entry point (just app.listen) and the static OpenAPI document carry no
      // logic worth covering.
      exclude: ['src/index.ts', 'src/openapi.ts'],
      reporter: ['text', 'html'],
    },
  },
});
