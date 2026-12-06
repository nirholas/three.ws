// An agent's owner can read GET /api/agents/:id/solana?miss=empty for an agent
// with no Solana wallet and get a 204, the contract /solana/holdings already
// offers display surfaces. The wallet aura polls this route every 30 s.
// Regression (2026-12-06): new accounts never get a platform-held wallet
// (api/_lib/custody-policy.js), so on the owner's own agent page the aura's poll
// answered 404 "agent has no solana wallet" and the browser logged it on every
// poll (scripts/splat-avatar-e2e.mjs agent page).
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-solana-miss-empty';

const authState = { session: { id: 'user-1' } };
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => authState.session),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: vi.fn(() => null),
}));

const sqlState = { rows: [] };
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings) => (/FROM agent_identities/.test(strings.join('?')) ? sqlState.rows : [])),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		walletRead: vi.fn(async () => ({ success: true })),
		authIp: vi.fn(async () => ({ success: true })),
	},
	clientIp: vi.fn(() => '127.0.0.1'),
}));

const { default: solanaWallet } = await import('../api/agents/solana-wallet.js');
const { startWalletLiveReaction } = await import('../src/shared/wallet-aura.js');

function get(url) {
	return { method: 'GET', url, headers: { host: 'localhost' }, on() {}, destroy() {} };
}
function res() {
	return {
		statusCode: 200, headers: {}, body: undefined,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(b) { this.body = b; },
	};
}

describe('GET /api/agents/:id/solana for an agent with no wallet', () => {
	beforeEach(() => {
		authState.session = { id: 'user-1' };
		sqlState.rows = [{ id: 'agent-1', user_id: 'user-1', meta: {} }];
	});

	it('answers its owner 204 when the caller asks for miss=empty', async () => {
		const r = res();
		await solanaWallet(get('/api/agents/agent-1/solana?network=mainnet&miss=empty'), r, 'agent-1');
		expect(r.statusCode).toBe(204);
		expect(r.body).toBeUndefined();
	});

	it('keeps the 404 for callers that did not ask', async () => {
		const r = res();
		await solanaWallet(get('/api/agents/agent-1/solana?network=mainnet'), r, 'agent-1');
		expect(r.statusCode).toBe(404);
		expect(JSON.parse(r.body).error).toBe('not_found');
	});
});

describe('owner wallet card read', () => {
	it('asks for miss=empty and reads the 204 as "no wallet yet"', async () => {
		// Regression (2026-12-06, scripts/splat-avatar-e2e.mjs run 8): the owner's
		// wallet card on the avatar and agent pages read the plain route, so every
		// mount logged "404 (Not Found)" for a wallet-less agent.
		const { fetchAgentSolanaWallet } = await import('../src/agent-solana-wallet.js');
		const urls = [];
		vi.stubGlobal('fetch', vi.fn(async (url) => { urls.push(String(url)); return new Response(null, { status: 204 }); }));
		const out = await fetchAgentSolanaWallet('agent-1', 'mainnet');
		vi.unstubAllGlobals();
		expect(new URL(urls[0], 'https://three.ws').searchParams.get('miss')).toBe('empty');
		expect(out).toEqual({ status: 'none' });
	});
});

describe('wallet aura balance poll', () => {
	it('asks for miss=empty, so a wallet-less agent polls without console errors', async () => {
		const urls = [];
		vi.stubGlobal('fetch', vi.fn(async (url) => { urls.push(String(url)); return new Response(null, { status: 204 }); }));
		const stop = startWalletLiveReaction('agent-1', { el: null, update: async () => {}, flourish() {} });
		await vi.waitFor(() => expect(urls.length).toBe(1));
		stop();
		vi.unstubAllGlobals();
		expect(new URL(urls[0], 'https://three.ws').searchParams.get('miss')).toBe('empty');
	});
});
