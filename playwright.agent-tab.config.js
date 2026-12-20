import { defineConfig } from '@playwright/test';

// The /agent-tab browser test (tests/e2e/agent-tab-demo.spec.js). It needs an
// anvil fork, server/index.mjs with Agent Tab configured and Vite, which
// scripts/agent-tab-demo-e2e.mjs starts and passes in AGENT_TAB_E2E_*; so this
// config starts no server of its own. Run it with `npm run test:agent-tab:e2e`.
export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: 'agent-tab-demo.spec.js',
	timeout: 300_000,
	retries: 0,
	workers: 1,
	reporter: [['list']],
	use: {
		headless: true,
		viewport: { width: 1440, height: 1000 },
		trace: 'retain-on-failure',
	},
});
