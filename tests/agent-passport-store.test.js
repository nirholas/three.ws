import { describe, it, expect, beforeAll } from 'vitest';
import { Keypair } from '@solana/web3.js';

import { checkPassportOnChain, passportView } from '../api/_lib/agent-passport-store.js';
import { PassportError, verifyPassportSignature } from '../api/_lib/agent-passport.js';

// Same spend permission as tests/agent-passport.test.js: approved on an anvil
// fork of Base Sepolia, hash pinned to the manager's getHash.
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
const HASH = '0x5868f4febede240282ba9ffc81ca0032756efc0440c03ae951fca24c51881257';
const AGENT = {
	id: '6d8e423f-0000-4000-8000-000000000001',
	user_id: 'u1',
	is_public: true,
	wallet_address: PERMISSION.spender.toLowerCase(),
	chain_id: 84532,
	erc8004_agent_id: '11434',
	erc8004_registry: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
	passport: null,
};
const BODY = { chain_id: 84532, account: PERMISSION.account.toLowerCase(), grants: [{ kind: 'spend-permission', spend_permission: PERMISSION }] };

// A chain that answers with fixed reads, as the deployed contracts did on the fork.
function chain({ approved = true, revoked = false } = {}) {
	const answers = {
		getHash: HASH,
		isApproved: approved,
		isRevoked: revoked,
		getCurrentPeriod: { start: PERMISSION.start, end: PERMISSION.start + 86400, spend: 1250000n },
		ownerOf: PERMISSION.spender,
	};
	return {
		getBlock: async () => ({ number: 74092900n, timestamp: BigInt(PERMISSION.start + 600) }),
		readContract: async ({ functionName }) => answers[functionName],
	};
}

describe('checkPassportOnChain', () => {
	it('accepts a passport the chain backs, without asking for a signature, and stores normalized fields', async () => {
		const stored = await checkPassportOnChain(AGENT, BODY, { client: chain(), now: new Date('2026-12-20T05:00:00Z') });
		expect(stored).toMatchObject({
			chain_id: 84532,
			account: PERMISSION.account,
			grants: [{ kind: 'spend-permission', spend_permission: { spender: PERMISSION.spender, allowance: '5000000' } }],
			erc8004: { agent_id: '11434' },
			issued_at: '2026-12-20T05:00:00.000Z',
		});
	});

	it('refuses grants that are not approved or already revoked, listing why', async () => {
		const notApproved = checkPassportOnChain(AGENT, BODY, { client: chain({ approved: false }) });
		await expect(notApproved).rejects.toBeInstanceOf(PassportError);
		await expect(notApproved).rejects.toMatchObject({ status: 422, problems: ['grants[0]: not approved on chain'] });
		await expect(checkPassportOnChain(AGENT, BODY, { client: chain({ revoked: true }) })).rejects.toMatchObject({
			problems: ['grants[0]: revoked on chain'],
		});
	});

	it('refuses an agent with no EVM key and an empty grant list', async () => {
		await expect(checkPassportOnChain({ ...AGENT, wallet_address: null }, BODY, { client: chain() })).rejects.toMatchObject({ code: 'no_agent_wallet', status: 409 });
		await expect(checkPassportOnChain(AGENT, { ...BODY, grants: [] }, { client: chain() })).rejects.toMatchObject({ code: 'validation_error' });
	});
});

describe('passportView', () => {
	const attester = Keypair.generate();
	beforeAll(() => {
		process.env.ATTEST_AGENT_SECRET_KEY = JSON.stringify(Array.from(attester.secretKey));
	});

	it('returns the empty state when the owner has not registered a passport', async () => {
		expect(await passportView(AGENT, { client: chain() })).toEqual({ agent_id: AGENT.id, acting_key: AGENT.wallet_address, passport: null });
	});

	it('signs with the platform attester, verifies from chain and says it in plain words', async () => {
		const stored = await checkPassportOnChain(AGENT, BODY, { client: chain(), now: new Date('2026-12-20T05:00:00Z') });
		const view = await passportView({ ...AGENT, passport: stored }, { client: chain() });
		expect(view.issuer).toBe(attester.publicKey.toBase58());
		expect(verifyPassportSignature(view.passport, { issuer: view.issuer }).valid).toBe(true);
		expect(view.verification.ok).toBe(true);
		expect(view.verification.grants[0].period).toMatchObject({ spent: '1250000', remaining: '3750000' });
		expect(view.summary).toEqual({
			grants: [{ index: 0, text: 'This agent may spend up to $5 a day in USDC until 2027-01-31.', status: 'active' }],
			revoke: 'The owner can revoke this at any time.',
		});
		expect(view.chain).toEqual({ id: 84532, name: 'Base Sepolia', testnet: true, explorer: 'https://sepolia.basescan.org' });
		const again = await passportView({ ...AGENT, passport: stored }, { client: chain() });
		expect(again.passport.sig).toEqual(view.passport.sig);
	});

	it('turns an RPC that does not answer into a 502 chain_unavailable', async () => {
		const stored = await checkPassportOnChain(AGENT, BODY, { client: chain() });
		const down = { getBlock: async () => { throw new Error('fetch failed'); }, readContract: async () => { throw new Error('fetch failed'); } };
		await expect(passportView({ ...AGENT, passport: stored }, { client: down })).rejects.toMatchObject({ code: 'chain_unavailable', status: 502 });
		await expect(checkPassportOnChain(AGENT, BODY, { client: down })).rejects.toMatchObject({ code: 'chain_unavailable' });
	});

	it('answers 503 agent_passport_not_configured without an attester key', async () => {
		const saved = process.env.ATTEST_AGENT_SECRET_KEY;
		delete process.env.ATTEST_AGENT_SECRET_KEY;
		try {
			const stored = await checkPassportOnChain(AGENT, BODY, { client: chain() });
			await expect(passportView({ ...AGENT, passport: stored }, { client: chain() })).rejects.toMatchObject({ code: 'agent_passport_not_configured', status: 503 });
		} finally {
			process.env.ATTEST_AGENT_SECRET_KEY = saved;
		}
	});
});
