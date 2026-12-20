// "Fund this agent monthly": the Base spend-permission Prolink (api/_lib/allowance-prolink.js)
// and its two routes. The end-to-end proof on Base Sepolia (approve, spend, over-limit revert,
// revoke, post-revoke revert) is scripts/allowance-prolink-sepolia.mjs.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { decodeProlink } from '@base-org/account/prolink';
import { invoke } from './_helpers/monetization.js';
import {
	AllowanceLinkError,
	PERIOD_SECONDS,
	PERIODS,
	allowanceConfig,
	allowanceTerms,
	buildAllowancePermission,
	decodeAllowanceProlink,
	encodeAllowanceProlink,
	monthlyUnits,
	packSalt,
	permissionFromSalt,
	readAllowanceStatus,
	unpackSalt,
	walletSignRequest,
} from '../api/_lib/allowance-prolink.js';
import { SPEND_PERMISSION_MANAGER, spendPermissionHash } from '../api/_lib/agent-passport.js';

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const SPENDER = '0x2222222222222222222222222222222222222222';
const SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

// Read from SpendPermissionManager.getHash on Base Sepolia (block 74,099,423, 2026-12-20)
// for the permission fixedPermission() builds.
const ONCHAIN_GETHASH = '0x9233902ea4f0c007faef6b40baf73a5bbb83c8e3ab68619873535fe1e14f478a';

const fixedPermission = () =>
	buildAllowancePermission({
		account: ACCOUNT,
		spender: SPENDER,
		chainId: 84532,
		allowanceUnits: 10_000_000n,
		start: 1766200000,
		random: 0x1234n,
	});

describe('permission', () => {
	it('asks for USDC on the chain, 30-day periods, 12 of them', () => {
		const p = fixedPermission();
		expect(p.token).toBe(SEPOLIA_USDC);
		expect(p.period).toBe(PERIOD_SECONDS);
		expect(p.end - p.start).toBe(PERIODS * PERIOD_SECONDS);
		expect(p.allowance).toBe('10000000');
		expect(p.extraData).toBe('0x');
	});

	it('hashes exactly as the SpendPermissionManager getHash on Base Sepolia (fixed vector)', () => {
		expect(spendPermissionHash(fixedPermission(), 84532)).toBe(ONCHAIN_GETHASH);
	});

	it('packs start and allowance into the salt so the server can rebuild it', () => {
		const p = fixedPermission();
		expect(unpackSalt(p.salt)).toEqual({ start: 1766200000, allowanceUnits: 10_000_000n });
		const rebuilt = permissionFromSalt({
			account: ACCOUNT,
			spender: SPENDER,
			chainId: 84532,
			salt: p.salt,
		});
		expect(rebuilt).toEqual(p);
		expect(spendPermissionHash(rebuilt, 84532)).toBe(ONCHAIN_GETHASH);
	});

	it('gives every link a fresh salt', () => {
		const a = buildAllowancePermission({
			account: ACCOUNT,
			spender: SPENDER,
			chainId: 84532,
			allowanceUnits: 1_000_000n,
			start: 1766200000,
		});
		const b = buildAllowancePermission({
			account: ACCOUNT,
			spender: SPENDER,
			chainId: 84532,
			allowanceUnits: 1_000_000n,
			start: 1766200000,
		});
		expect(a.salt).not.toBe(b.salt);
	});

	it('refuses salts that carry no allowance or overflow', () => {
		expect(() => unpackSalt('0')).toThrow(AllowanceLinkError);
		expect(() => unpackSalt('not-a-number')).toThrow(AllowanceLinkError);
		expect(() => packSalt({ start: 2 ** 48, allowanceUnits: 1n, random: 0n })).toThrow(
			AllowanceLinkError,
		);
	});

	it('validates the monthly amount and the account', () => {
		expect(monthlyUnits(10)).toBe(10_000_000n);
		expect(monthlyUnits('2.5')).toBe(2_500_000n);
		expect(() => monthlyUnits(0.5)).toThrow(/between 1 and 1000/);
		expect(() => monthlyUnits(1001)).toThrow(/between 1 and 1000/);
		expect(() => monthlyUnits(1.234)).toThrow(/two decimals/);
		expect(() => monthlyUnits('ten')).toThrow(/number/);
		expect(() =>
			buildAllowancePermission({
				account: 'nope',
				spender: SPENDER,
				chainId: 84532,
				allowanceUnits: 1n,
				start: 1,
			}),
		).toThrow(/Base account/);
		expect(() =>
			buildAllowancePermission({
				account: '0x0000000000000000000000000000000000000000',
				spender: SPENDER,
				chainId: 84532,
				allowanceUnits: 1n,
				start: 1,
			}),
		).toThrow(/zero address/);
	});

	it('states the terms in plain words', () => {
		expect(allowanceTerms(fixedPermission(), { agentName: 'Atlas', testnet: true })).toBe(
			'Up to $10 a month in Base Sepolia test USDC for Atlas. Cancel any time in your wallet.',
		);
		expect(
			allowanceTerms(
				{ ...fixedPermission(), allowance: '2500000' },
				{ agentName: '', testnet: false },
			),
		).toBe(
			'Up to $2.50 a month in USDC on Base for this agent. Cancel any time in your wallet.',
		);
	});

	it('reads the chain from config: Base Sepolia by default, mainnet only when set', () => {
		expect(allowanceConfig({}).chainId).toBe(84532);
		expect(allowanceConfig({ ALLOWANCE_PROLINK_CHAIN_ID: '8453' })).toMatchObject({
			chainId: 8453,
			testnet: false,
		});
		expect(() => allowanceConfig({ ALLOWANCE_PROLINK_CHAIN_ID: '1' })).toThrow(
			AllowanceLinkError,
		);
	});
});

describe('Prolink encoding', () => {
	it('round-trips through the SDK decoder to the same permission', async () => {
		const p = fixedPermission();
		const { url, payload } = await encodeAllowanceProlink(p, 84532);
		expect(url.startsWith('https://base.app/base-pay?p=')).toBe(true);
		expect(new URL(url).searchParams.get('p')).toBe(payload);
		const decoded = await decodeAllowanceProlink(url);
		expect(decoded.chainId).toBe(84532);
		expect(decoded.verifyingContract).toBe(SPEND_PERMISSION_MANAGER);
		expect(decoded.permission).toEqual(p);
		expect(spendPermissionHash(decoded.permission, decoded.chainId)).toBe(ONCHAIN_GETHASH);
	});

	it('is a wallet_sign SpendPermission request in the raw SDK decode, short enough for a QR code', async () => {
		const { url, payload } = await encodeAllowanceProlink(fixedPermission(), 84532);
		const raw = await decodeProlink(payload);
		expect(raw.method).toBe('wallet_sign');
		expect(raw.params[0].chainId).toBe('0x14a34');
		expect(raw.params[0].data.primaryType).toBe('SpendPermission');
		expect(raw.params[0].data.domain).toMatchObject({
			name: 'Spend Permission Manager',
			version: '1',
		});
		expect(url.length).toBeLessThan(400);
	});

	it('carries the request a wallet would sign', () => {
		const req = walletSignRequest(fixedPermission(), 84532);
		expect(req.params[0].data.message.allowance).toBe('0x989680');
		expect(req.params[0].data.message.salt).toMatch(/^0x[0-9a-f]{64}$/);
	});

	it('refuses a link that is not a spend-permission request', async () => {
		const { encodeProlink } = await import('@base-org/account/prolink');
		const other = await encodeProlink({
			method: 'eth_sendTransaction',
			params: [{ to: SPENDER, value: '0x1' }],
			chainId: 84532,
		});
		await expect(decodeAllowanceProlink(other)).rejects.toThrow(/not a spend-permission/);
	});
});

// A chain reader with fixed answers, standing in for viem's public client.
function chainAnswers({ revoked = false, approved = false, spend = 0n, verifies = false } = {}) {
	return {
		async readContract({ functionName }) {
			if (functionName === 'isRevoked') return revoked;
			if (functionName === 'isApproved') return approved;
			if (functionName === 'getCurrentPeriod')
				return { start: 1766200000, end: 1766200000 + PERIOD_SECONDS, spend };
			throw new Error(`unexpected read ${functionName}`);
		},
		async verifyTypedData() {
			return verifies;
		},
	};
}

describe('status reader', () => {
	const p = fixedPermission();
	const during = p.start + 10;
	const noSignature = async () => null;

	it('pending: nothing on chain and no signature', async () => {
		const s = await readAllowanceStatus(p, {
			chainId: 84532,
			client: chainAnswers(),
			lookupSignature: noSignature,
			now: during,
		});
		expect(s.state).toBe('pending');
		expect(s.permission_hash).toBe(ONCHAIN_GETHASH);
	});

	it('signed: a signature that verifies against the account on chain', async () => {
		const s = await readAllowanceStatus(p, {
			chainId: 84532,
			client: chainAnswers({ verifies: true }),
			lookupSignature: async () => '0xabcd',
			now: during,
		});
		expect(s.state).toBe('signed');
	});

	it('pending again when the looked-up signature does not verify', async () => {
		const s = await readAllowanceStatus(p, {
			chainId: 84532,
			client: chainAnswers({ verifies: false }),
			lookupSignature: async () => '0xabcd',
			now: during,
		});
		expect(s.state).toBe('pending');
	});

	it('active: approved on chain, with what is left this period', async () => {
		const s = await readAllowanceStatus(p, {
			chainId: 84532,
			client: chainAnswers({ approved: true, spend: 3_000_000n }),
			lookupSignature: noSignature,
			now: during,
		});
		expect(s).toMatchObject({
			state: 'active',
			spent_units: '3000000',
			remaining_units: '7000000',
		});
	});

	it('revoked wins over everything else', async () => {
		const s = await readAllowanceStatus(p, {
			chainId: 84532,
			client: chainAnswers({ revoked: true, approved: true }),
			lookupSignature: noSignature,
			now: during,
		});
		expect(s.state).toBe('revoked');
	});

	it('expired after the grant ends', async () => {
		const s = await readAllowanceStatus(p, {
			chainId: 84532,
			client: chainAnswers({ approved: true }),
			lookupSignature: noSignature,
			now: p.end + 1,
		});
		expect(s.state).toBe('expired');
	});
});

// ---------------------------------------------------------------- routes

const AGENT_ID = '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const dbState = { agent: null };
vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async () => (dbState.agent ? [dbState.agent] : [])),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));
vi.mock('../api/_lib/auth.js', () => ({ getSessionUser: vi.fn(async () => null) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		allowanceLink: vi.fn(async () => ({ success: true })),
		allowanceStatus: vi.fn(async () => ({ success: true })),
	},
	clientIp: vi.fn(() => '127.0.0.1'),
}));

const { default: linkHandler } = await import('../api/agents/[id]/allowance-link.js');
const { default: statusHandler } = await import('../api/agents/[id]/allowance.js');

beforeEach(() => {
	dbState.agent = {
		id: AGENT_ID,
		name: 'Atlas',
		is_public: true,
		user_id: 'u1',
		wallet_address: SPENDER,
	};
});

const post = (body, id = AGENT_ID) =>
	invoke(linkHandler, {
		method: 'POST',
		url: `/api/agents/${id}/allowance-link`,
		body,
		query: { id },
	});

describe('POST /api/agents/:id/allowance-link', () => {
	it('returns the link, a QR code, the hash and a status URL that resolves to the same permission', async () => {
		const { status, body } = await post({ monthly_usd: 10, account: ACCOUNT });
		expect(status).toBe(201);
		expect(body.chain_id).toBe(84532);
		expect(body.url).toMatch(/^https:\/\/base\.app\/base-pay\?p=/);
		expect(body.qr_svg).toMatch(/^<svg/);
		expect(body.terms).toBe(
			'Up to $10 a month in Base Sepolia test USDC for Atlas. Cancel any time in your wallet.',
		);
		const decoded = await decodeAllowanceProlink(body.url);
		expect(decoded.permission).toEqual(body.permission);
		expect(decoded.permission.spender).toBe(SPENDER);
		expect(spendPermissionHash(decoded.permission, 84532)).toBe(body.permission_hash);
		expect(body.status_url).toBe(
			`/api/agents/${AGENT_ID}/allowance/${body.permission_hash}?account=${ACCOUNT}&salt=${body.salt}`,
		);
	});

	it('rejects a bad amount, a bad account, an unknown agent and an agent with no Base wallet', async () => {
		expect((await post({ monthly_usd: 0, account: ACCOUNT })).body.error).toBe(
			'invalid_amount',
		);
		expect((await post({ monthly_usd: 10, account: '0x123' })).body.error).toBe(
			'invalid_account',
		);
		expect((await post({ monthly_usd: 10 })).body.error).toBe('invalid_account');
		const badId = await post({ monthly_usd: 10, account: ACCOUNT }, 'not-a-uuid');
		expect(badId.status).toBe(404);
		dbState.agent = null;
		expect((await post({ monthly_usd: 10, account: ACCOUNT })).status).toBe(404);
		dbState.agent = {
			id: AGENT_ID,
			name: 'Atlas',
			is_public: true,
			user_id: 'u1',
			wallet_address: null,
		};
		const noWallet = await post({ monthly_usd: 10, account: ACCOUNT });
		expect(noWallet.status).toBe(409);
		expect(noWallet.body.error).toBe('agent_has_no_evm_wallet');
	});

	it('hides a private agent from visitors', async () => {
		dbState.agent = { ...dbState.agent, is_public: false };
		expect((await post({ monthly_usd: 10, account: ACCOUNT })).status).toBe(404);
	});

	it('answers GET with availability and nothing about the wallet, and refuses other methods', async () => {
		const get = () =>
			invoke(linkHandler, {
				method: 'GET',
				url: `/api/agents/${AGENT_ID}/allowance-link`,
				query: { id: AGENT_ID },
			});
		const ok = await get();
		expect(ok.status).toBe(200);
		expect(ok.body).toEqual({
			available: true,
			chain_id: 84532,
			testnet: true,
			min_monthly_usd: 1,
			max_monthly_usd: 1000,
		});
		expect(JSON.stringify(ok.body).toLowerCase()).not.toContain(SPENDER.slice(2).toLowerCase());
		dbState.agent = { ...dbState.agent, wallet_address: null };
		const none = await get();
		expect(none.status).toBe(200);
		expect(none.body).toMatchObject({ available: false, reason: 'agent_has_no_evm_wallet' });
		dbState.agent = null;
		expect((await get()).status).toBe(404);
		const { status } = await invoke(linkHandler, {
			method: 'PUT',
			url: `/api/agents/${AGENT_ID}/allowance-link`,
			query: { id: AGENT_ID },
		});
		expect(status).toBe(405);
	});
});

describe('GET /api/agents/:id/allowance/:hash', () => {
	const get = (query) =>
		invoke(statusHandler, {
			method: 'GET',
			url: `/api/agents/${AGENT_ID}/allowance/x`,
			query: { id: AGENT_ID, ...query },
		});

	it('rejects a malformed hash or a missing salt before reading the chain', async () => {
		expect((await get({ hash: '0x12', account: ACCOUNT, salt: '1' })).body.error).toBe(
			'invalid_hash',
		);
		expect((await get({ hash: ONCHAIN_GETHASH, account: ACCOUNT })).body.error).toBe(
			'invalid_salt',
		);
	});

	it('answers 409 when the salt and account do not rebuild the hash (the agent wallet changed)', async () => {
		const p = fixedPermission();
		dbState.agent = {
			...dbState.agent,
			wallet_address: '0x3333333333333333333333333333333333333333',
		};
		const { status, body } = await get({
			hash: ONCHAIN_GETHASH,
			account: ACCOUNT,
			salt: p.salt,
		});
		expect(status).toBe(409);
		expect(body.error).toBe('permission_mismatch');
	});
});
