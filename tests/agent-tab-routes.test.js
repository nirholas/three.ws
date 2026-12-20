// The /api/tab routes the /agent-tab demo page reads (api/tab/config.js and
// the settle and read paths of api/tab/[id].js), served by a real Node HTTP
// server. The service is replaced so these tests pin the routes' own job:
// who may call, what they pass the service, and the shape they answer with.
// The service itself runs for real in tests/agent-tab-service.test.js.

import { createServer } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const S = vi.hoisted(() => ({ calls: [] }));
const TAB = '9b1f6c2e-3a4d-4e8f-a1b2-c3d4e5f60718';
const TOKEN = 'ab'.repeat(32);

vi.mock('../api/_lib/agent-tab/service.js', async (importOriginal) => {
	const real = await importOriginal();
	const tab = { id: TAB, status: 'active', remaining_usd: '$1.90', pending_usd: '$0.10' };
	return {
		...real,
		getTab: async (id) => (id === TAB ? tab : null),
		canUseTab: async (id, { token }) => id === TAB && token === TOKEN,
		tabLedger: async () => ({
			charges: [{ id: '1', amount_usd: '$0.10', status: 'pending' }],
			captures: [],
			returned_units: '0',
			returned_usd: '$0.00',
		}),
		settleTab: async (args) => {
			S.calls.push(['settle', args]);
			return { tab, settled: true, captures: [{ tx: `0x${'1'.repeat(64)}`, amount_units: '100000', fee_units: '16666' }], failed: 0 };
		},
		closeTab: async (args) => {
			S.calls.push(['close', args]);
			return { tab: { ...tab, status: 'closed' }, void_tx: `0x${'2'.repeat(64)}`, captures: [] };
		},
	};
});
vi.mock('../api/_lib/auth.js', () => ({ getSessionUser: async () => null }));

const { default: configRoute } = await import('../api/tab/config.js');
const { default: tabRoute } = await import('../api/tab/[id].js');

let server;
let base;
beforeAll(async () => {
	server = createServer((req, res) => {
		const url = new URL(req.url, 'http://x');
		if (url.pathname === '/api/tab/config') return configRoute(req, res);
		const m = url.pathname.match(/^\/api\/tab\/([^/]+)(?:\/(close|settle|other))?$/);
		if (!m) return res.writeHead(404).end();
		req.query = { id: m[1], ...(m[2] ? { action: m[2] } : {}) };
		return tabRoute(req, res);
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

const operatorKey = generatePrivateKey();
const treasury = privateKeyToAccount(generatePrivateKey()).address;
const DEMO = '7a0e3c2b-1f4d-4c8e-9b6a-2d5f8e1c3a40';

beforeEach(() => {
	S.calls.length = 0;
	process.env.AGENT_TAB_OPERATOR_KEY = operatorKey;
	process.env.AGENT_TAB_TREASURY = treasury;
	process.env.AGENT_TAB_CHAIN_ID = '84532';
	delete process.env.AGENT_TAB_MAX_USD;
	delete process.env.AGENT_TAB_MAX_CHARGES;
	process.env.AGENT_TAB_DEMO_AGENT_ID = DEMO;
});

const header = { 'x-agent-tab': `${TAB}.${TOKEN}` };

describe('GET /api/tab/config', () => {
	it('says what a page needs to offer a tab on Base Sepolia', async () => {
		const res = await fetch(`${base}/api/tab/config`);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			enabled: true,
			chain_id: 84532,
			chain_name: 'Base Sepolia',
			testnet: true,
			explorer: 'https://sepolia.basescan.org',
			usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
			escrow: '0xf96815976523E00e65Be8f34cA5e64b4f41EB19c',
			operator: privateKeyToAccount(operatorKey).address,
			treasury,
			min_usd: '$0.50',
			max_usd: '$2.00',
			max_uses: 20,
			settle_threshold_usd: '$0.50',
			demo_agent_id: DEMO,
		});
	});

	it('answers enabled: false when Agent Tab is off, and drops a malformed demo agent id', async () => {
		process.env.AGENT_TAB_DEMO_AGENT_ID = 'not-a-uuid';
		expect((await (await fetch(`${base}/api/tab/config`)).json()).demo_agent_id).toBeNull();
		delete process.env.AGENT_TAB_TREASURY;
		const res = await fetch(`${base}/api/tab/config`);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ enabled: false });
	});
});

describe('/api/tab/:id', () => {
	it('reads the tab with its uses, payouts and refund', async () => {
		const res = await fetch(`${base}/api/tab/${TAB}`, { headers: header });
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({ remaining_usd: '$1.90', pending_usd: '$0.10', returned_usd: '$0.00', captures: [] });
		expect(body.charges).toHaveLength(1);
	});

	it('settles everything pending now, whatever the threshold, only for the token holder', async () => {
		const refused = await fetch(`${base}/api/tab/${TAB}/settle`, { method: 'POST' });
		expect(refused.status).toBe(401);
		expect(S.calls).toEqual([]);
		const res = await fetch(`${base}/api/tab/${TAB}/settle`, { method: 'POST', headers: header });
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ settled: true, captures: [{ amount_units: '100000', fee_units: '16666' }] });
		expect(S.calls).toEqual([['settle', { tabId: TAB, closing: true }]]);
	});

	it('still closes, and refuses any other POST action', async () => {
		const closed = await fetch(`${base}/api/tab/${TAB}/close`, { method: 'POST', headers: header });
		expect(closed.status).toBe(200);
		expect((await closed.json()).tab.status).toBe('closed');
		const other = await fetch(`${base}/api/tab/${TAB}/other`, { method: 'POST', headers: header });
		expect(other.status).toBe(404);
		expect(S.calls.map((c) => c[0])).toEqual(['close']);
	});
});
