// POST /api/portfolio/send signs a transfer from an agent's custodial wallet.
// It only checked the destination allowlist (with no USD value, so the
// per-destination caps were skipped too), while the real withdraw paths
// (api/agents/solana-wallet.js, api/_lib/evm-leg/wallet.js) also enforce the
// per-user withdraw budget, the lock on a balance promised to marketplace
// bidders, the platform-signing mode, and the full spend policy. A seller could
// list an agent with its balance, take escrowed bids, then empty the wallet
// here so the buyer received nothing.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const h = vi.hoisted(() => ({ listed: [], signingMode: null }));

vi.mock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => h.listed) }));
vi.mock('../api/_lib/custody/signing.js', () => ({
	assertPlatformSigningAllowed: vi.fn(async () => {
		if (h.signingMode) {
			throw Object.assign(new Error(`This agent is in ${h.signingMode} signing mode`), { status: 409, code: 'platform_signing_disabled', expose: true });
		}
	}),
}));

const { guardOwnerWalletSend } = await import('../api/_lib/agent-wallet-send-guard.js');

beforeEach(() => {
	h.listed = [];
	h.signingMode = null;
});

describe('guardOwnerWalletSend', () => {
	it('passes an agent with no listed balance in platform custody', async () => {
		await expect(guardOwnerWalletSend({ agentId: 'a1' })).resolves.toBeUndefined();
	});

	it('refuses while the balance is promised to marketplace bidders', async () => {
		h.listed = [{ id: 'listing-1' }];
		await expect(guardOwnerWalletSend({ agentId: 'a1' })).rejects.toMatchObject({ status: 409, code: 'balance_listed' });
	});

	it('refuses when the agent is not in platform signing mode', async () => {
		h.signingMode = 'external';
		await expect(guardOwnerWalletSend({ agentId: 'a1' })).rejects.toMatchObject({ code: 'platform_signing_disabled' });
	});
});

describe('/api/portfolio/send applies the withdraw guards', () => {
	const src = readFileSync(new URL('../api/portfolio/[action].js', import.meta.url), 'utf8');
	const handler = src.slice(src.indexOf('async function handleSend'));
	const solana = src.slice(src.indexOf('async function sendSolana'), src.indexOf('async function handleSend'));
	const evm = src.slice(src.indexOf('async function sendEvm'), src.indexOf('async function sendSolana'));

	it('shares the per-user withdraw budget and runs the listing and signing-mode guard', () => {
		expect(handler).toMatch(/limits\.withdrawalPerUser\(user\.id\)/);
		expect(handler).toMatch(/await guardOwnerWalletSend\(/);
	});

	it('runs the full Solana spend policy with a USD value and records the spend', () => {
		expect(solana).toMatch(/await enforceSpendLimit\(\{[^}]*category: 'withdraw'[^}]*usdValue/);
		expect(solana).toMatch(/recordCustodyEvent\(/);
		expect(solana).not.toMatch(/enforceDestinationAllowlist\(/);
	});

	it('runs the EVM spend policy and reserves the spend against the daily ceiling', () => {
		expect(evm).toMatch(/await enforceEvmSpend\(/);
		expect(evm).toMatch(/await reserveEvmSpend\(/);
		expect(evm).not.toMatch(/enforceDestinationAllowlist\(/);
	});

	it('checks the policy before the key is decrypted', () => {
		expect(solana.indexOf('enforceSpendLimit(')).toBeLessThan(solana.indexOf('recoverSolanaAgentKeypair('));
		expect(evm.indexOf('enforceEvmSpend(')).toBeLessThan(evm.indexOf('recoverAgentKey('));
	});
});
