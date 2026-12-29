import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['test/**/*.test.ts', 'web/test/**/*.test.tsx'],
		environment: 'node',
		// A loaded machine is slower than a unit test usually is.
		testTimeout: 60_000,
		hookTimeout: 60_000,
	},
});
