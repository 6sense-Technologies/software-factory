import { defineConfig } from 'vitest/config';

const podman = process.env.PODMAN_INTEGRATION === '1';

export default defineConfig({
  test: {
    passWithNoTests: true,
    environment: 'node',
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', ...(podman ? [] : ['**/*.podman.test.ts'])],
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
