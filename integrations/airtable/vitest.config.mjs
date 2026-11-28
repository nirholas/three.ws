import { defineConfig } from 'vitest/config';

export default defineConfig({
	// The extension uses the classic React.createElement runtime, like the Blocks CLI bundler.
	oxc: { jsx: { runtime: 'classic', pragma: 'React.createElement', pragmaFrag: 'React.Fragment' } },
	test: {
		environment: 'jsdom',
		include: ['test/**/*.test.{js,jsx}'],
		testTimeout: 15000,
	},
});
