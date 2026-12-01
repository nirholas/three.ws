import { defineConfig } from 'vitest/config';

// Unit tests for the Cloudflare port (pure modules only; the Durable Object
// itself is exercised end to end with `wrangler dev`, see README.md).
export default defineConfig({
	test: {
		include: ['test/**/*.test.js'],
		environment: 'node',
	},
});
