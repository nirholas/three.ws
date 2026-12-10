// Claimable creator / social fees after SIMD-0437 (api/pump/[action].js).
//
// A pump.fun fee vault keeps its rent-exempt minimum when claimed; the program
// pays out everything above Rent::minimum_balance(data_len). The endpoint used
// to subtract a hardcoded 890,880 (the pre-cut minimum for a 0-byte account)
// whatever the account's size. Since step 3 of SIMD-0437 (mainnet 2026-12-09)
// that under-reports a 0-byte creator vault by 561,280 lamports, and for a
// social-fee PDA it ignores the account's own data, so the figure shown is not
// what a claim pays.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const cache = new Map();
vi.mock('../api/_lib/cache.js', () => ({
	cacheGet: async (k) => (cache.has(k) ? cache.get(k) : null),
	cacheSet: async (k, v) => { cache.set(k, v); },
}));
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async () => []),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
	isStoragePressured: () => false,
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { authedReadIp: vi.fn(async () => ({ success: true })), mcpIp: vi.fn(async () => ({ success: true })) },
	clientIp: vi.fn(() => '127.0.0.1'),
}));
vi.mock('../api/_lib/env.js', () => ({
	env: { APP_ORIGIN: 'http://test', ISSUER: 'http://test', MCP_RESOURCE: 'http://test' },
}));

const connection = {
	getAccountInfo: vi.fn(),
	getMinimumBalanceForRentExemption: vi.fn(async (space) => (space + 128) * 2_575),
};
vi.mock('../api/_lib/pump.js', () => ({ getConnection: () => connection }));

const PDA = { toBase58: () => 'THREEsyntheticSocialFeePda11111111111111111' };
vi.mock('@pump-fun/pump-sdk', () => ({
	socialFeePda: vi.fn(() => PDA),
	FEE_PROGRAM_GLOBAL_PDA: { toBase58: () => 'THREEsyntheticFeeGlobal111111111111111111111' },
	PUMP_SDK: { decodeSocialFeePda: () => ({ userId: '42', platform: 2, totalClaimed: 0n, lastClaimed: 0n }) },
}));

vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: vi.fn(async () => null),
	authenticateBearer: vi.fn(async () => null),
	extractBearer: vi.fn(() => null),
}));
vi.mock('../api/_lib/solana-wallet.js', () => ({}));
vi.mock('../api/_lib/agent-pumpfun.js', () => ({ solanaConnection: vi.fn() }));
vi.mock('../api/_lib/skill-runtime.js', () => ({ makeRuntime: vi.fn() }));
vi.mock('../api/_lib/agent-spend-policy.js', () => ({}));
vi.mock('../api/payments/_config.js', () => ({
	SOLANA_USDC_MINT: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
	SOLANA_USDC_MINT_DEVNET: 'Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr',
	toUsdcAtomics: vi.fn((v) => BigInt(Math.round(v * 1e6))),
}));

const { handleSocialFeeClaimStatus } = await import('../api/pump/[action].js');
const { _resetRentCacheForTests } = await import('../api/_lib/solana/rent.js');

function mockRes() {
	return {
		statusCode: 200,
		_headers: {},
		_body: '',
		setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
		getHeader(k) { return this._headers[k.toLowerCase()]; },
		end(b) { this._body = b || ''; },
		get headersSent() { return false; },
		get writableEnded() { return false; },
		get json() { try { return JSON.parse(this._body); } catch { return null; } },
	};
}

const req = { method: 'GET', headers: { host: 'localhost' }, url: '/api/pump/social-fee-claim-status?user_id=42&platform=2' };

beforeEach(() => {
	_resetRentCacheForTests();
	connection.getAccountInfo.mockReset();
	connection.getMinimumBalanceForRentExemption.mockClear();
});

describe('social-fee-claim-status claimable', () => {
	it('subtracts the live rent-exempt minimum for the PDA\'s own size', async () => {
		const data = Buffer.alloc(48);
		connection.getAccountInfo.mockImplementation(async (k) => (k === PDA ? { lamports: 1_000_000, data } : null));
		const res = mockRes();
		await handleSocialFeeClaimStatus(req, res);
		expect(res.statusCode).toBe(200);
		// (48 + 128) x 2,575 = 453,200 stays behind; the rest is claimable.
		expect(res.json.claimable_lamports).toBe(String(1_000_000 - 453_200));
		expect(connection.getMinimumBalanceForRentExemption).toHaveBeenCalledWith(48);
	});

	it('reports zero, never a negative, when the PDA holds only its rent', async () => {
		connection.getAccountInfo.mockImplementation(async (k) => (k === PDA ? { lamports: 400_000, data: Buffer.alloc(48) } : null));
		const res = mockRes();
		await handleSocialFeeClaimStatus(req, res);
		expect(res.json.claimable_lamports).toBe('0');
	});
});
