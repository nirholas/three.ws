import { describe, it, expect } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import bs58 from 'bs58';

import {
	PASSPORT_VERSION,
	SPEND_PERMISSION_MANAGER,
	POLICY_MANAGER,
	PassportError,
	normalizeSpendPermission,
	spendPermissionHash,
	buildPassportRecord,
	passportDigest,
	signPassport,
	verifyPassportSignature,
	readPassportChain,
	evaluatePassport,
	describeGrant,
	revokeWords,
	formatUnits,
	normalizeBasename,
	passportLinks,
	builderCodeRequest,
	registerBuilderCode,
} from '../api/_lib/agent-passport.js';

// A spend permission approved on an anvil fork of Base Sepolia by
// scripts/agent-passport-sepolia.mjs on 2026-12-20. The hash below is what the
// real SpendPermissionManager.getHash returned for exactly these fields, so the
// offline hash is pinned to the deployed contract, not to our own code.
const PERMISSION = {
	account: '0x376574CC097cce60a706B615bEca4545823bc344',
	spender: '0xfbD6e27BBd1f287e2168E01930D558430d4c1E0a',
	token: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
	allowance: '5000000',
	period: 86400,
	start: 1797740429,
	end: 1801439999,
	salt: '104356944350841512950213450755740906982929363960056861261291113364960334788186',
	extraData: '0x',
};
const MANAGER_GET_HASH = '0x5868f4febede240282ba9ffc81ca0032756efc0440c03ae951fca24c51881257';
const AGENT_KEY = PERMISSION.spender;
const ACCOUNT = PERMISSION.account;
const SEED = new Uint8Array(32).fill(7);
const ISSUER = bs58.encode(ed25519.getPublicKey(SEED));

const baseInput = () => ({
	agentId: '6d8e423f-0000-4000-8000-000000000001',
	chainId: 84532,
	actingKey: AGENT_KEY,
	account: ACCOUNT,
	grants: [{ kind: 'spend-permission', spend_permission: PERMISSION }],
	erc8004: { agent_id: '11434' },
	basename: 'threews-6d8e423f.basetest.eth',
	issuedAt: '2026-12-20T00:00:00.000Z',
});

const USDC_META = { [PERMISSION.token]: { symbol: 'USDC', decimals: 6 } };
const activeReads = (over = {}) => ({
	block_number: 74092812,
	block_time: PERMISSION.start + 3600,
	grants: [
		{
			kind: 'spend-permission',
			hash: MANAGER_GET_HASH,
			approved: true,
			revoked: false,
			period: { start: PERMISSION.start, end: PERMISSION.start + 86400, spend: '2000000' },
			period_error: null,
		},
	],
	erc8004: { owner: AGENT_KEY },
	basename: { resolver: '0x85C87e548091f204C2d0350b39ce1874f02197c6', resolves_to: AGENT_KEY },
	tokens: USDC_META,
	...over,
});

describe('spend permission hash', () => {
	it('matches the deployed manager getHash for the same fields', () => {
		expect(spendPermissionHash(normalizeSpendPermission(PERMISSION), 84532)).toBe(MANAGER_GET_HASH);
	});

	it('changes with the chain (domain separation)', () => {
		expect(spendPermissionHash(normalizeSpendPermission(PERMISSION), 8453)).not.toBe(MANAGER_GET_HASH);
	});

	it('rejects what the manager would reject at approve time', () => {
		expect(() => normalizeSpendPermission({ ...PERMISSION, allowance: '0' })).toThrow(/allowance/);
		expect(() => normalizeSpendPermission({ ...PERMISSION, period: 0 })).toThrow(/period/);
		expect(() => normalizeSpendPermission({ ...PERMISSION, end: PERMISSION.start })).toThrow(/before end/);
		expect(() => normalizeSpendPermission({ ...PERMISSION, spender: '0x123' })).toThrow(PassportError);
	});
});

describe('buildPassportRecord', () => {
	it('builds the documented shape with every grant pointing at an onchain object', () => {
		const r = buildPassportRecord(baseInput());
		expect(r.v).toBe(PASSPORT_VERSION);
		expect(r.chain_id).toBe(84532);
		expect(r.acting_key).toBe(AGENT_KEY);
		expect(r.grants).toHaveLength(1);
		expect(r.grants[0]).toMatchObject({
			kind: 'spend-permission',
			token: PERMISSION.token,
			allowance: '5000000',
			period: 86400,
			start: PERMISSION.start,
			end: PERMISSION.end,
			payees: [AGENT_KEY],
			onchain_ref: { manager: SPEND_PERMISSION_MANAGER, hash: MANAGER_GET_HASH },
		});
		expect(r.erc8004).toEqual({ registry: '0x8004A818BFB912233c491871b3d84c89A494BD9e', agent_id: '11434' });
		expect(r.basename).toBe('threews-6d8e423f.basetest.eth');
		expect(r.revoke.tx_target).toBe(SPEND_PERMISSION_MANAGER);
		expect(r.issued_at).toBe('2026-12-20T00:00:00.000Z');
	});

	it("refuses a grant whose spender is not the agent's key or whose account differs", () => {
		const wrongSpender = baseInput();
		wrongSpender.actingKey = '0x1111111111111111111111111111111111111111';
		expect(() => buildPassportRecord(wrongSpender)).toThrow(/spender/);
		const wrongAccount = baseInput();
		wrongAccount.account = '0x2222222222222222222222222222222222222222';
		expect(() => buildPassportRecord(wrongAccount)).toThrow(/passport account/);
	});

	it('refuses chains other than Base and Base Sepolia, and a basename on the wrong root', () => {
		expect(() => buildPassportRecord({ ...baseInput(), chainId: 1 })).toThrow(/passport chain/);
		expect(() => buildPassportRecord({ ...baseInput(), basename: 'agent.base.eth' })).toThrow(/basetest\.eth/);
		expect(normalizeBasename('Agent-1.Base.eth', 8453)).toBe('agent-1.base.eth');
	});

	it('records a policy grant against the PolicyManager', () => {
		const input = baseInput();
		input.grants.push({
			kind: 'policy',
			binding: { account: ACCOUNT, policy: '0x3333333333333333333333333333333333333333', policyConfig: '0x', validAfter: 0, validUntil: PERMISSION.end, salt: 1 },
			policy_id: `0x${'ab'.repeat(32)}`,
		});
		const r = buildPassportRecord(input);
		expect(r.grants[1].onchain_ref.manager).toBe(POLICY_MANAGER);
		expect(r.revoke.how).toMatch(/uninstall/);
	});
});

describe('signature', () => {
	const signed = signPassport(buildPassportRecord(baseInput()), SEED);

	it('verifies under the pinned issuer and the digest is stable across key order', () => {
		expect(signed.sig.issuer).toBe(ISSUER);
		expect(verifyPassportSignature(signed, { issuer: ISSUER })).toEqual({ valid: true, reason: 'ok', digest: signed.sig.digest });
		const reordered = Object.fromEntries(Object.entries(signed).reverse());
		expect(passportDigest(reordered)).toBe(signed.sig.digest);
	});

	it('fails on any edit to the record', () => {
		const tampered = structuredClone(signed);
		tampered.grants[0].allowance = '50000000';
		expect(verifyPassportSignature(tampered)).toMatchObject({ valid: false, reason: 'digest_mismatch' });
		const resigned = { ...tampered, sig: { ...tampered.sig, digest: passportDigest(tampered) } };
		expect(verifyPassportSignature(resigned)).toMatchObject({ valid: false, reason: 'signature_invalid' });
	});

	it('fails under a different issuer and when unsigned', () => {
		const other = bs58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(9)));
		expect(verifyPassportSignature(signed, { issuer: other })).toMatchObject({ valid: false, reason: 'issuer_mismatch' });
		const { sig: _s, ...bare } = signed;
		expect(verifyPassportSignature(bare)).toMatchObject({ valid: false, reason: 'unsigned' });
	});
});

describe('evaluatePassport over fixed chain reads', () => {
	const record = signPassport(buildPassportRecord(baseInput()), SEED);
	const sig = verifyPassportSignature(record, { issuer: ISSUER });

	it('active grant: remaining this period, identity and basename held by the agent key', () => {
		const v = evaluatePassport(record, activeReads(), sig);
		expect(v.ok).toBe(true);
		expect(v.problems).toEqual([]);
		expect(v.grants[0]).toMatchObject({ status: 'active', hash_matches: true, period: { spent: '2000000', remaining: '3000000' } });
		expect(v.erc8004).toEqual({ registered: true, owner: AGENT_KEY, held_by: 'acting_key' });
		expect(v.basename.points_at).toBe('acting_key');
		expect(v.checked_at_block).toBe(74092812);
	});

	it('revoked grant stays a truthful record with status revoked', () => {
		const reads = activeReads();
		reads.grants[0] = { ...reads.grants[0], revoked: true, period: null };
		const v = evaluatePassport(record, reads, sig);
		expect(v.ok).toBe(true);
		expect(v.grants[0].status).toBe('revoked');
		expect(v.grants[0].period).toBeUndefined();
	});

	it('expired, not yet approved, and overspent periods', () => {
		const expired = evaluatePassport(record, activeReads({ block_time: PERMISSION.end }), sig);
		expect(expired.grants[0].status).toBe('expired');
		const reads = activeReads();
		reads.grants[0] = { ...reads.grants[0], approved: false };
		expect(evaluatePassport(record, reads, sig).grants[0].status).toBe('not_approved');
		const full = activeReads();
		full.grants[0].period.spend = '5000000';
		expect(evaluatePassport(record, full, sig).grants[0].period.remaining).toBe('0');
	});

	it('flags a record whose hash, identity owner or basename differ from chain', () => {
		const reads = activeReads({
			erc8004: { owner: '0x4444444444444444444444444444444444444444' },
			basename: { resolver: null, resolves_to: null },
		});
		reads.grants[0].hash = `0x${'00'.repeat(32)}`;
		const v = evaluatePassport(record, reads, sig);
		expect(v.ok).toBe(false);
		expect(v.problems).toHaveLength(3);
		expect(v.grants[0].hash_matches).toBe(false);
		expect(v.erc8004.held_by).toBeNull();
		expect(v.basename.points_at).toBeNull();
	});

	it('a bad signature makes the verdict fail even when chain agrees', () => {
		const v = evaluatePassport(record, activeReads(), { valid: false, reason: 'issuer_mismatch' });
		expect(v.ok).toBe(false);
		expect(v.problems[0]).toMatch(/issuer_mismatch/);
	});

	it('policy grants read installed, uninstalled and active', () => {
		const input = baseInput();
		input.grants = [{
			kind: 'policy',
			binding: { account: ACCOUNT, policy: '0x3333333333333333333333333333333333333333', validUntil: PERMISSION.end },
			policy_id: `0x${'ab'.repeat(32)}`,
		}];
		const r = buildPassportRecord(input);
		const reads = activeReads();
		reads.grants = [{ kind: 'policy', policy_id: `0x${'AB'.repeat(32)}`, installed: true, uninstalled: false, active_now: true }];
		expect(evaluatePassport(r, reads, null).grants[0]).toMatchObject({ status: 'active', policy_id_matches: true });
		reads.grants[0].uninstalled = true;
		expect(evaluatePassport(r, reads, null).grants[0].status).toBe('revoked');
	});
});

describe('readPassportChain', () => {
	it('asks the chain for exactly the facts the verdict needs', async () => {
		const record = buildPassportRecord(baseInput());
		const calls = [];
		const answers = {
			getHash: MANAGER_GET_HASH,
			isApproved: true,
			isRevoked: false,
			getCurrentPeriod: { start: PERMISSION.start, end: PERMISSION.start + 86400, spend: 2000000n },
			ownerOf: AGENT_KEY,
			resolver: '0x85C87e548091f204C2d0350b39ce1874f02197c6',
			addr: AGENT_KEY,
		};
		const client = {
			getBlock: async () => ({ number: 74092812n, timestamp: BigInt(PERMISSION.start + 3600) }),
			readContract: async ({ address, functionName }) => {
				calls.push(`${functionName}@${address}`);
				return answers[functionName];
			},
		};
		const reads = await readPassportChain(record, client);
		expect(reads).toEqual(activeReads());
		expect(calls).toContain(`getHash@${SPEND_PERMISSION_MANAGER}`);
		expect(calls).toContain('ownerOf@0x8004A818BFB912233c491871b3d84c89A494BD9e');
		expect(calls).toContain('resolver@0x1493b2567056c2181630115660963E13A8E32735');
		expect(calls.some((c) => c.startsWith('symbol@'))).toBe(false);
	});

	it('records a period read that reverts after the end instead of throwing', async () => {
		const record = buildPassportRecord({ ...baseInput(), erc8004: null, basename: null });
		const client = {
			getBlock: async () => ({ number: 1n, timestamp: BigInt(PERMISSION.end + 1) }),
			readContract: async ({ functionName }) => {
				if (functionName === 'getCurrentPeriod') throw Object.assign(new Error('reverted'), { data: { errorName: 'AfterSpendPermissionEnd' } });
				return { getHash: MANAGER_GET_HASH, isApproved: true, isRevoked: false }[functionName];
			},
		};
		const reads = await readPassportChain(record, client);
		expect(reads.grants[0]).toMatchObject({ period: null, period_error: 'AfterSpendPermissionEnd' });
		expect(evaluatePassport(record, reads, null).grants[0].status).toBe('expired');
	});
});

describe('plain words and links', () => {
	it('says what the grant allows in one sentence', () => {
		const r = buildPassportRecord(baseInput());
		expect(describeGrant(r.grants[0], USDC_META)).toBe('This agent may spend up to $5 a day in USDC until 2027-01-31.');
		expect(describeGrant({ ...r.grants[0], allowance: '2500000', period: 604800 }, USDC_META)).toBe(
			'This agent may spend up to $2.5 a week in USDC until 2027-01-31.',
		);
		expect(formatUnits('1234500', 6)).toBe('1.2345');
	});

	it('switches to past tense once the chain says revoked or expired, and drops the revoke line', () => {
		const g = buildPassportRecord(baseInput()).grants[0];
		expect(describeGrant(g, USDC_META, 'revoked')).toBe(
			"The owner revoked this agent's allowance (up to $5 a day in USDC). Its key can no longer spend under it.",
		);
		expect(describeGrant(g, USDC_META, 'expired')).toBe("This agent's allowance (up to $5 a day in USDC) ended on 2027-01-31.");
		expect(describeGrant(g, USDC_META, 'not_approved')).toMatch(/^Claimed but not found on chain/);
		expect(revokeWords(['revoked', 'expired'])).toBeNull();
		expect(revokeWords(['revoked', 'active'])).toBe('The owner can revoke this at any time.');
	});

	it('links every part to the explorer for the chain', () => {
		const links = passportLinks(buildPassportRecord(baseInput()));
		expect(links.account).toBe(`https://sepolia.basescan.org/address/${ACCOUNT}`);
		expect(links.erc8004).toBe('https://sepolia.basescan.org/token/0x8004A818BFB912233c491871b3d84c89A494BD9e?a=11434');
	});
});

describe('builder code', () => {
	it('builds the Base request without sending it', () => {
		expect(builderCodeRequest(AGENT_KEY.toLowerCase())).toEqual({
			url: 'https://api.base.dev/v1/agents/builder-codes',
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ wallet_address: AGENT_KEY }),
		});
	});

	it('returns the code from a response and rejects a response without one', async () => {
		const reply = (status, body) => async () => ({ ok: status < 300, status, text: async () => body });
		await expect(registerBuilderCode(AGENT_KEY, { fetchImpl: reply(200, '{"builder_code":"bc_threews1"}') })).resolves.toBe('bc_threews1');
		await expect(registerBuilderCode(AGENT_KEY, { fetchImpl: reply(200, '{}') })).rejects.toThrow(/builder_code/);
		await expect(registerBuilderCode(AGENT_KEY, { fetchImpl: reply(429, 'slow down') })).rejects.toThrow(/429/);
	});
});
