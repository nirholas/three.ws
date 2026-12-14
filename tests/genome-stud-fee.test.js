// verifyStudFeePayment used to accept any confirmed transaction that credited
// the stud owner's wallet with enough $THREE: the owner's own DEX buy, an
// airdrop, a tip, from any payer, at any point in the past. A breeder could name
// such a transaction and breed with a paid stud for free. The payment must now
// be signed by a wallet the breeder controls and be recent.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const STUD_OWNER = 'Stud1111111111111111111111111111111111111111';
const BREEDER = 'Breed111111111111111111111111111111111111111';
const STRANGER = 'Strgr111111111111111111111111111111111111111';
const SIG = '5Zx1uWnPZ8kkVYQ9mLXJx3nQ8Yb2c1D4eF5gH6jK7mN8pQ9rS1tU2vW3xY4zA5bC6dE7fG8hJ9kL1mN2pQ3r';

const chain = vi.hoisted(() => ({ tx: null }));
vi.mock('../api/_lib/db.js', () => ({ sql: async () => [] }));
vi.mock('../api/_lib/agent-pumpfun.js', () => ({
	solanaConnection: () => ({ getParsedTransaction: async () => chain.tx }),
}));
vi.mock('../api/_lib/token/config.js', () => ({ TOKEN_MINT: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump', TOKEN_DECIMALS: 6 }));

const { verifyStudFeePayment } = await import('../api/_lib/genome-agent.js');

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

function feeTx({ signer = BREEDER, credited = 25_000_000n, ageSec = 60 } = {}) {
	return {
		blockTime: Math.floor(NOW / 1000) - ageSec,
		meta: {
			err: null,
			preTokenBalances: [{ accountIndex: 2, mint: MINT, owner: STUD_OWNER, uiTokenAmount: { amount: '0' } }],
			postTokenBalances: [{ accountIndex: 2, mint: MINT, owner: STUD_OWNER, uiTokenAmount: { amount: String(credited) } }],
		},
		transaction: { message: { accountKeys: [{ pubkey: signer, signer: true }, { pubkey: STUD_OWNER, signer: false }] } },
	};
}

const args = (over = {}) => ({ signature: SIG, recipientOwners: [STUD_OWNER], payerWallets: [BREEDER], feeThree: 25, now: NOW, ...over });

beforeEach(() => {
	chain.tx = null;
});

describe('verifyStudFeePayment', () => {
	it('accepts a recent payment the breeder signed that covers the fee', async () => {
		chain.tx = feeTx();
		expect(await verifyStudFeePayment(args())).toEqual({ ok: true, atomics: '25000000' });
	});

	it("rejects the stud owner's own incoming transfer (not paid by the breeder)", async () => {
		chain.tx = feeTx({ signer: STUD_OWNER });
		const v = await verifyStudFeePayment(args());
		expect(v.ok).toBe(false);
		expect(v.reason).toMatch(/not signed by a wallet linked to your account/);
	});

	it('rejects a payment from a wallet the breeder does not control', async () => {
		chain.tx = feeTx({ signer: STRANGER });
		expect((await verifyStudFeePayment(args())).ok).toBe(false);
	});

	it('rejects a stale transfer older than the window', async () => {
		chain.tx = feeTx({ ageSec: 3 * 24 * 3600 });
		const v = await verifyStudFeePayment(args());
		expect(v.ok).toBe(false);
		expect(v.reason).toMatch(/too old/);
	});

	it('rejects when the breeder has no Solana wallet to pay from', async () => {
		chain.tx = feeTx();
		const v = await verifyStudFeePayment(args({ payerWallets: [] }));
		expect(v.ok).toBe(false);
		expect(v.reason).toMatch(/link a Solana wallet/);
	});

	it('still rejects a payment that is too small', async () => {
		chain.tx = feeTx({ credited: 24_999_999n });
		expect((await verifyStudFeePayment(args())).reason).toMatch(/too small/);
	});
});
