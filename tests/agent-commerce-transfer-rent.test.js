// The SOL an agent-commerce SPL send must hold back, besides fees, is the rent
// of the recipient's token account, and only when that account does not exist
// yet (api/_lib/agent-commerce/transfer.js).
//
// The bug this pins: assertFunded added a fixed ATA_RENT_LAMPORTS to every SPL
// send, whether or not the recipient already had a token account, and at a rate
// SIMD-0437 retired on 2026-12-09. An agent paying a regular counterparty USDC
// was refused for "network fees and the recipient's token account" it was never
// going to pay. When the account IS missing, the rent is read live for the
// account's real size: 165 bytes for a classic SPL mint, 170 or more for
// Token-2022, larger again when the mint carries extensions such as a transfer
// fee.
//
// The real agentTransfer, assertFunded and spend-guard constants run here. Only
// the chain, the signer, the guard's storage and the price feed are stand-ins.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Keypair, PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';

const h = vi.hoisted(() => ({
	lamports: 0,
	recipientAtaExists: false,
	recipientAta: null,
	rentAsked: [],
	submits: 0,
	released: [],
	mintInfo: null,
}));

const RECIPIENT = Keypair.generate().publicKey;
const AGENT_KEY = Keypair.generate();

vi.mock('../api/_lib/solana/connection.js', () => ({
	solanaConnection: () => ({
		getBalance: async () => h.lamports,
		getTokenAccountBalance: async () => ({ value: { amount: '500000000' } }),
		getAccountInfo: async (pk) => (h.recipientAtaExists && h.recipientAta && pk.equals(h.recipientAta)
			? { lamports: 754_475, data: Buffer.alloc(165), owner: TOKEN_PROGRAM_ID }
			: null),
		getMinimumBalanceForRentExemption: async (space) => {
			h.rentAsked.push(space);
			return (space + 128) * 2_575;
		},
	}),
}));
vi.mock('../api/_lib/execution-engine.js', () => ({
	submitProtected: async () => {
		h.submits += 1;
		return { signature: `SIG${h.submits}` };
	},
}));
vi.mock('../api/_lib/agent-purchase.js', () => ({
	loadBuyerAgentKeypair: async () => ({ keypair: AGENT_KEY }),
}));
vi.mock('../api/_lib/agent-trade-guards.js', async () => ({
	...(await vi.importActual('../api/_lib/agent-trade-guards.js')),
	reserveSpendUsd: async () => ({ reservationId: 'res-1' }),
	releaseSpendReservation: async (id, reason) => h.released.push({ id, reason }),
	updateCustodyEvent: async () => {},
}));
vi.mock('../api/_lib/custody/builders.js', async () => ({
	...(await vi.importActual('../api/_lib/custody/builders.js')),
	resolveMint: async () => h.mintInfo,
}));
vi.mock('../api/_lib/agent-commerce/assets.js', async (importActual) => ({
	...(await importActual()),
	atomicsToUsd: async () => 5,
}));

const { agentTransfer } = await import('../api/_lib/agent-commerce/transfer.js');
const { SOL_FEE_HEADROOM_LAMPORTS } = await import('../api/_lib/agent-trade-guards.js');
const { USDC_MINT_BY_NETWORK } = await import('../api/_lib/custody/builders.js');
const { associatedTokenAccountSpace } = await import('../api/_lib/solana/token-account-space.js');
const { _resetRentCacheForTests } = await import('../api/_lib/solana/rent.js');

const FEES = Number(SOL_FEE_HEADROOM_LAMPORTS);
const sendUsdc = () => agentTransfer({
	agentId: 'agent-1', userId: 'user-1', network: 'mainnet', asset: 'USDC',
	recipient: RECIPIENT.toBase58(), atomics: 5_000_000n, category: 'transfer',
});

beforeEach(() => {
	_resetRentCacheForTests();
	h.submits = 0;
	h.released = [];
	h.rentAsked = [];
	h.recipientAtaExists = false;
	h.mintInfo = { programId: TOKEN_PROGRAM_ID, decimals: 6, ataSpace: 165 };
	h.recipientAta = getAssociatedTokenAddressSync(new PublicKey(USDC_MINT_BY_NETWORK.mainnet), RECIPIENT, false, TOKEN_PROGRAM_ID);
});

describe('agentTransfer SOL check for an SPL send', () => {
	it('sends when the recipient already has a token account and the wallet covers fees alone', async () => {
		h.recipientAtaExists = true;
		h.lamports = FEES + 100_000;
		const out = await sendUsdc();
		expect(out.signature).toBe('SIG1');
		expect(h.rentAsked).toEqual([]);
	});

	it('holds back the live rent of the account it opens when the recipient has none', async () => {
		h.lamports = FEES + 754_475 - 1;
		await expect(sendUsdc()).rejects.toMatchObject({ code: 'insufficient_sol_for_fees' });
		expect(h.rentAsked).toEqual([165]);
		expect(h.submits).toBe(0);

		h.lamports = FEES + 754_475;
		const out = await sendUsdc();
		expect(out.signature).toBe('SIG1');
	});

	it('sizes the rent from the mint, so a Token-2022 recipient account is priced at its real length', async () => {
		h.mintInfo = { programId: TOKEN_2022_PROGRAM_ID, decimals: 6, ataSpace: 182 };
		h.recipientAta = getAssociatedTokenAddressSync(new PublicKey(USDC_MINT_BY_NETWORK.mainnet), RECIPIENT, false, TOKEN_2022_PROGRAM_ID);
		h.lamports = FEES + 798_250 - 1;
		await expect(sendUsdc()).rejects.toMatchObject({ code: 'insufficient_sol_for_fees' });
		expect(h.rentAsked).toEqual([182]);
	});
});

describe('associatedTokenAccountSpace', () => {
	it('is 165 bytes for a classic SPL mint', () => {
		expect(associatedTokenAccountSpace(TOKEN_PROGRAM_ID, Buffer.alloc(0))).toBe(165);
	});

	it('is 170 bytes for a Token-2022 mint with no extensions (ImmutableOwner only)', () => {
		expect(associatedTokenAccountSpace(TOKEN_2022_PROGRAM_ID, Buffer.alloc(0))).toBe(170);
	});

	it('adds the account-side extension a transfer-fee mint requires', () => {
		// TLV entry: type 1 (TransferFeeConfig), length 108, then the config bytes.
		const tlv = Buffer.alloc(4 + 108);
		tlv.writeUInt16LE(1, 0);
		tlv.writeUInt16LE(108, 2);
		expect(associatedTokenAccountSpace(TOKEN_2022_PROGRAM_ID, tlv)).toBe(182);
	});
});
