import { defineConfig } from 'vitest/config';

const docker = process.env.DOCKER_INTEGRATION === '1';

export default defineConfig({
  test: {
    passWithNoTests: true,
    environment: 'node',
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', ...(docker ? [] : ['**/*.docker.test.ts'])],
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
