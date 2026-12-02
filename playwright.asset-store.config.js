import { defineConfig } from '@playwright/test';

// Team asset store: library page and the Scene Studio Assets tab in a real
// browser against the real handlers on an in-process Postgres.
//
//   npx playwright test --config=playwright.asset-store.config.js
//
// The spec starts scripts/asset-store-dev-server.mjs itself; vite proxies /api there.
const API_PORT = Number(process.env.ASSET_E2E_API_PORT) || 3379;
const WEB_PORT = Number(process.env.ASSET_E2E_WEB_PORT) || 3039;

export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: 'asset-store.spec.js',
	timeout: 600_000,
	outputDir: process.env.ASSET_E2E_OUT || 'node_modules/.cache/asset-store-e2e',
	retries: 0,
	fullyParallel: false,
	workers: 1,
	use: { baseURL: `http://localhost:${WEB_PORT}`, headless: true, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
	webServer: {
		command: `npx vite --port ${WEB_PORT} --strictPort`,
		url: `http://localhost:${WEB_PORT}/workspace`,
		timeout: 240_000,
		reuseExistingServer: false,
		env: { VITE_NO_HMR: '1', DEV_API_PROXY: `http://127.0.0.1:${API_PORT}` },
	},
});
