import { defineConfig } from '@playwright/test';

// Scene Studio co-editing, two real browsers against a real websocket server.
//
//   npx playwright test --config=playwright.scene-collab.config.js
//
// The spec starts scripts/scene-collab-dev-server.mjs itself (real handlers on
// an in-process Postgres); vite proxies /api there instead of production.
const API_PORT = Number(process.env.COLLAB_E2E_API_PORT) || 3377;
const WEB_PORT = Number(process.env.COLLAB_E2E_WEB_PORT) || 3037;

export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: 'scene-collab.spec.js',
	timeout: 600_000,
	// Own output dir: the general suite wipes test-results/ when a peer runs it.
	outputDir: process.env.COLLAB_E2E_OUT || 'node_modules/.cache/scene-collab-e2e',
	retries: 0,
	fullyParallel: false,
	workers: 1,
	use: { baseURL: `http://localhost:${WEB_PORT}`, headless: true, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
	webServer: {
		command: `npx vite --port ${WEB_PORT} --strictPort`,
		url: `http://localhost:${WEB_PORT}/scene`,
		timeout: 240_000,
		reuseExistingServer: false,
		env: { VITE_NO_HMR: '1', DEV_API_PROXY: `http://127.0.0.1:${API_PORT}` },
	},
});
