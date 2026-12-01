import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Runs the Node service's own suite (tests/liquidation-collector.test.js at
// the repo root) with this folder's vitest, since the repo root may have no
// node_modules. The Cloudflare port imports the same collector.js and
// okx-contracts.js, so this suite covers the math both deployments serve.
export default defineConfig({
	root: fileURLToPath(new URL('../..', import.meta.url)),
	test: {
		include: ['tests/liquidation-collector.test.js'],
		environment: 'node',
	},
});
