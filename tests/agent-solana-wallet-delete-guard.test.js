// DELETE /api/agents/:id/solana removes the agent's platform-held Solana key.
// Regression (2026-12-08): the handler dropped the sealed secret with no balance
// check, so a wallet still holding SOL or tokens lost its only key. /vanity-wallet
// called it as the first half of a "replace" (then POSTed the new key), and the
// agent page, dashboard wallets and pump.fun console call it as "remove". A
// funded wallet must be refused, an unreadable balance must fail closed, and an
// empty wallet's address must survive in solana_wallet_history.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-solana-delete-guard';

const ADDRESS = 'THREEsynthetic11111111111111111111111111111';

vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => ({ id: 'user-1' })),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: vi.fn(() => null),
}));

const sqlState = { rows: [], updates: [] };
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings, ...values) => {
		const text = strings.join('?');
		if (/^\s*UPDATE agent_identities/.test(text)) {
			sqlState.updates.push(JSON.parse(values[0]));
			return [];
		}
		if (/FROM agent_identities/.test(text)) return sqlState.rows;
		return [];
	}),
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
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: vi.fn(async () => true) }));

const chain = { lamports: 0n, tokens: [], fail: false };
vi.mock('../api/_lib/agent-pumpfun.js', async (orig) => ({
	...(await orig()),
	solanaConnection: () => ({
		getBalance: async () => {
			if (chain.fail) throw new Error('rpc down');
			return Number(chain.lamports);
		},
		getParsedTokenAccountsByOwner: async () => {
			if (chain.fail) throw new Error('rpc down');
			return { value: chain.tokens.map((uiAmount) => ({ account: { data: { parsed: { info: { tokenAmount: { uiAmount } } } } } })) };
		},
	}),
}));

const { default: solanaWallet } = await import('../api/agents/solana-wallet.js');

function del() {
	return { method: 'DELETE', url: '/api/agents/agent-1/solana', headers: { host: 'localhost' }, on() {}, destroy() {} };
}
function res() {
	return {
		statusCode: 200, headers: {}, body: undefined,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(b) { this.body = b; },
	};
}

describe('DELETE /api/agents/:id/solana', () => {
	beforeEach(() => {
		sqlState.updates = [];
		sqlState.rows = [{ id: 'agent-1', user_id: 'user-1', meta: { solana_address: ADDRESS, encrypted_solana_secret: 'sealed', solana_wallet_source: 'generated' } }];
		chain.lamports = 0n;
		chain.tokens = [];
		chain.fail = false;
	});

	it('refuses to drop the key of a wallet that still holds SOL', async () => {
		chain.lamports = 50_000_000n;
		const r = res();
		await solanaWallet(del(), r, 'agent-1');
		expect(r.statusCode).toBe(409);
		expect(JSON.parse(r.body).error).toBe('wallet_has_funds');
		expect(sqlState.updates).toEqual([]);
	});

	it('refuses to drop the key of a wallet that still holds tokens', async () => {
		chain.tokens = [0, 12.5];
		const r = res();
		await solanaWallet(del(), r, 'agent-1');
		expect(r.statusCode).toBe(409);
		expect(sqlState.updates).toEqual([]);
	});

	it('keeps the key when the balance cannot be read', async () => {
		chain.fail = true;
		const r = res();
		await solanaWallet(del(), r, 'agent-1');
		expect(r.statusCode).toBe(502);
		expect(sqlState.updates).toEqual([]);
	});

	it('removes an empty wallet and records its address in the history', async () => {
		chain.lamports = 5_000n;
		const r = res();
		await solanaWallet(del(), r, 'agent-1');
		expect(r.statusCode).toBe(200);
		expect(sqlState.updates).toHaveLength(1);
		const meta = sqlState.updates[0];
		expect(meta.solana_address).toBeUndefined();
		expect(meta.encrypted_solana_secret).toBeUndefined();
		expect(meta.solana_wallet_history.at(-1)).toMatchObject({ address: ADDRESS, reason: 'owner_removed', swept: false });
	});
});

describe('/vanity-wallet replace flow', () => {
	const html = readFileSync(join(import.meta.dirname, '..', 'public', 'vanity-wallet.html'), 'utf8');

	it('replaces through the sweep-then-swap endpoint instead of deleting the old key first', () => {
		expect(html).toContain('/solana/vanity`');
		expect(html).not.toMatch(/method:\s*'DELETE'/);
	});
});

describe('wallet card remove', () => {
	it('shows the server sentence when the remove is refused', async () => {
		const { deleteAgentSolanaWallet } = await import('../src/agent-solana-wallet.js');
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'wallet_has_funds', error_description: 'this wallet still holds SOL or tokens.' }), { status: 409 })));
		await expect(deleteAgentSolanaWallet('agent-1')).rejects.toThrow('this wallet still holds SOL or tokens.');
		vi.unstubAllGlobals();
	});
});
