import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/unit/**/*.test.ts'],
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'render',
          include: ['test/render/**/*.test.ts'],
          testTimeout: 300_000,
          hookTimeout: 300_000,
          // One browser at a time: SwiftShader is CPU-bound.
          fileParallelism: false,
        },
      },
    ],
  },
});
