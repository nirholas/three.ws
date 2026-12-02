// Settlement verification when two quote legs land on the same token account.
// REWARDS_SINK falls back to the treasury, so a deployment without a distinct
// rewards wallet pays both legs into one account. Each leg must then be funded
// in addition to the other, not satisfied by one shared balance delta.
import { describe, it, expect, vi, beforeEach } from 'vitest';

process.env.GAME_TOKEN_SECRET = 'test-secret-for-game-token-legs';
import { Keypair } from '@solana/web3.js';
const TREASURY_KEY = Keypair.generate().publicKey.toBase58();
const OTHER_KEY = Keypair.generate().publicKey.toBase58();
const BUYER_KEY = Keypair.generate().publicKey.toBase58();
const BLOCKHASH = Keypair.generate().publicKey.toBase58();
process.env.GAME_TOKEN_TREASURY = TREASURY_KEY;

const state = { tx: null };
vi.mock('@solana/web3.js', async (orig) => {
	const real = await orig();
	class Connection {
		async getParsedTransaction() {
			return state.tx;
		}
		async getAccountInfo() {
			return { lamports: 1 };
		}
		async getLatestBlockhash() {
			return { blockhash: BLOCKHASH };
		}
	}
	return { ...real, Connection };
});

const gt = await import('../multiplayer/src/game-token.js');
const { PublicKey } = await import('@solana/web3.js');
const { getAssociatedTokenAddress } = await import('@solana/spl-token');

const SIG = 's'.repeat(64);
const TREASURY = process.env.GAME_TOKEN_TREASURY;
const MINT = gt.TOKEN_MINT;

async function ata(wallet) {
	return (await getAssociatedTokenAddress(new PublicKey(MINT), new PublicKey(wallet))).toBase58();
}

async function txPaying(nonce, deltas) {
	const keys = Object.keys(deltas);
	return {
		meta: {
			err: null,
			preTokenBalances: keys.map((k, i) => ({ mint: MINT, accountIndex: i, uiTokenAmount: { amount: '0' } })),
			postTokenBalances: keys.map((k, i) => ({
				mint: MINT,
				accountIndex: i,
				uiTokenAmount: { amount: String(deltas[k]) },
			})),
		},
		transaction: {
			message: {
				accountKeys: keys.map((k) => ({ pubkey: { toBase58: () => k } })),
				instructions: [{ programId: { toString: () => 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr' }, parsed: nonce }],
			},
		},
	};
}

describe('shared rewards/treasury token account', () => {
	beforeEach(() => {
		state.tx = null;
	});

	it('verifySpinPayment rejects a single half-price transfer into the shared account', async () => {
		const quoteToken = gt.signQuote({
			purpose: 'spin',
			nonce: 'n1',
			buyer: 'buyer',
			rewardsAddr: TREASURY,
			treasuryAddr: TREASURY,
			rewardsRaw: '500',
			treasuryRaw: '500',
		});
		state.tx = await txPaying('n1', { [await ata(TREASURY)]: 500 });
		const r = await gt.verifySpinPayment({ quoteToken, txSig: SIG });
		expect(r.ok).toBe(false);
	});

	it('verifySpinPayment accepts the full combined amount', async () => {
		const quoteToken = gt.signQuote({
			purpose: 'spin',
			nonce: 'n2',
			buyer: 'buyer',
			rewardsAddr: TREASURY,
			treasuryAddr: TREASURY,
			rewardsRaw: '500',
			treasuryRaw: '500',
		});
		state.tx = await txPaying('n2', { [await ata(TREASURY)]: 1000 });
		const r = await gt.verifySpinPayment({ quoteToken, txSig: SIG });
		expect(r.ok).toBe(true);
	});

	it('verifyTokenPurchase rejects a half payment and counts the creator leg on the same account', async () => {
		const quoteToken = gt.signQuote({
			purpose: 'boutique',
			nonce: 'n3',
			buyer: 'buyer',
			rewardsAddr: TREASURY,
			treasuryAddr: TREASURY,
			creatorAddr: TREASURY,
			rewardsRaw: '300',
			treasuryRaw: '300',
			creatorRaw: '400',
		});
		state.tx = await txPaying('n3', { [await ata(TREASURY)]: 400 });
		expect((await gt.verifyTokenPurchase({ quoteToken, txSig: SIG, purpose: 'boutique' })).ok).toBe(false);
		state.tx = await txPaying('n3', { [await ata(TREASURY)]: 1000 });
		expect((await gt.verifyTokenPurchase({ quoteToken, txSig: SIG, purpose: 'boutique' })).ok).toBe(true);
	});

	it('distinct accounts still verify per leg', async () => {
		const other = OTHER_KEY;
		const quoteToken = gt.signQuote({
			purpose: 'spin',
			nonce: 'n4',
			buyer: 'buyer',
			rewardsAddr: other,
			treasuryAddr: TREASURY,
			rewardsRaw: '500',
			treasuryRaw: '500',
		});
		state.tx = await txPaying('n4', { [await ata(other)]: 500, [await ata(TREASURY)]: 500 });
		expect((await gt.verifySpinPayment({ quoteToken, txSig: SIG })).ok).toBe(true);
	});
});

// Holder rewards and paid spins are closed (docs/closed-products.md). A $THREE
// purchase pays the treasury, plus the coin creator when there is one, and
// nothing is routed to a holder-rewards wallet even when one is still set.
describe('closed holder rewards and paid spins', () => {
	beforeEach(() => {
		state.tx = null;
		process.env.THREE_REWARDS_WALLET = OTHER_KEY;
		process.env.GAME_TOKEN_REWARDS = OTHER_KEY;
	});

	it('no longer builds a paid spin or exposes a rewards sink', () => {
		expect(gt.buildSpinPayment).toBeUndefined();
		expect(gt.REWARDS_SINK).toBeUndefined();
		expect(gt.splitTreasuryRewards).toBeUndefined();
	});

	it('splits a sale between the creator and the treasury only', () => {
		expect(gt.splitCreatorTreasury(1000n, 4000)).toEqual({ creator: 400n, treasury: 600n });
		expect(gt.splitCreatorTreasury(1001n, 0)).toEqual({ creator: 0n, treasury: 1001n });
	});

	it('builds a boutique purchase that pays the whole amount to the treasury', async () => {
		const built = await gt.buildTokenPurchase({ buyerWallet: BUYER_KEY, amountRaw: 1000n, purpose: 'boutique' });
		expect(built.quote.treasuryRaw).toBe('1000');
		expect(built.quote).not.toHaveProperty('rewardsAddr');
		expect(built.quote).not.toHaveProperty('rewardsRaw');
		const nonce = built.quote.nonce;
		state.tx = await txPaying(nonce, { [await ata(TREASURY)]: 999 });
		expect((await gt.verifyTokenPurchase({ quoteToken: built.quoteToken, txSig: SIG, purpose: 'boutique' })).ok).toBe(false);
		state.tx = await txPaying(nonce, { [await ata(TREASURY)]: 1000 });
		expect((await gt.verifyTokenPurchase({ quoteToken: built.quoteToken, txSig: SIG, purpose: 'boutique' })).ok).toBe(true);
	});

	it('pays a coin creator their share and the treasury the rest', async () => {
		const built = await gt.buildTokenPurchase({
			buyerWallet: BUYER_KEY,
			amountRaw: 1000n,
			purpose: 'boutique',
			creator: { wallet: OTHER_KEY, bps: 2500 },
		});
		expect(built.quote).toMatchObject({ creatorAddr: OTHER_KEY, creatorRaw: '250', treasuryRaw: '750' });
		state.tx = await txPaying(built.quote.nonce, { [await ata(OTHER_KEY)]: 250, [await ata(TREASURY)]: 750 });
		expect((await gt.verifyTokenPurchase({ quoteToken: built.quoteToken, txSig: SIG, purpose: 'boutique' })).ok).toBe(true);
	});
});
