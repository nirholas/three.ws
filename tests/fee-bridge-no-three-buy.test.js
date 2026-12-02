// The Fee Bridge no longer buys $THREE. Buybacks are a closed product
// (api/_lib/closed-products.js): the platform buying its own coin with revenue
// supports the price for holders. The platform's share of a converted batch now
// goes to the treasury as the USDC it already is, and a buy broadcast before the
// closure is only ever resolved, never re-sent.

import { Keypair } from '@solana/web3.js';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ batch: null, transfers: [], quotes: [], resolve: 'landed', updates: [] }));

vi.mock('../api/_lib/db.js', () => ({
	sql: vi.fn(async (strings, ...vals) => {
		const q = strings.join('?').replace(/\s+/g, ' ');
		if (/select \* from fee_bridge_batches where stage in/.test(q)) return state.batch ? [state.batch] : [];
		if (/select \* from fee_bridge_batches where id/.test(q)) return [state.batch];
		if (/update fee_bridge_batches set/.test(q)) {
			state.updates.push(q);
			const stage = q.match(/set stage = '(\w+)'/);
			if (stage) state.batch = { ...state.batch, stage: stage[1] };
			if (/set sweep_sig = \?/.test(q)) state.batch = { ...state.batch, sweep_sig: vals[0], sweep_blockhash: vals[1] };
			if (/set buy_sig = null/.test(q)) state.batch = { ...state.batch, buy_sig: null, buy_blockhash: null };
			if (/set sweep_sig = null/.test(q)) state.batch = { ...state.batch, sweep_sig: null, sweep_blockhash: null };
			return /returning/.test(q) ? [state.batch] : [];
		}
		return [];
	}),
}));

vi.mock('../api/_lib/token/jupiter.js', () => ({
	jupiterQuote: vi.fn(async (args) => {
		state.quotes.push(args);
		throw new Error('the fee bridge must not price a swap in this test');
	}),
	jupiterSwapTx: vi.fn(async () => {
		throw new Error('the fee bridge must not build a swap in this test');
	}),
}));

vi.mock('../api/_lib/fee-bridge/chain.js', () => ({
	broadcast: vi.fn(async () => {}),
	buildSigned: vi.fn(async () => ({ tx: {}, signature: 'sweepSig1', blockhash: 'bh1' })),
	landedMeta: vi.fn(async () => ({ meta: null })),
	lamports: vi.fn(async () => 0n),
	planDistribution: vi.fn(),
	readSharingState: vi.fn(),
	resolveTracked: vi.fn(async () => state.resolve),
	routesOnlyTo: vi.fn(() => true),
	signPrebuilt: vi.fn(),
	splBalance: vi.fn(async () => 0n),
	splTransferInstructions: vi.fn(async (args) => {
		state.transfers.push(args);
		return [];
	}),
}));

vi.mock('../api/_lib/fee-bridge/ledger.js', () => ({
	handleBalance: vi.fn(),
	handlesAtOrAbove: vi.fn(async () => []),
	resolveClaimant: vi.fn(),
	solanaWallets: vi.fn(async () => []),
}));

const signer = Keypair.generate();
const treasury = Keypair.generate().publicKey.toBase58();

vi.mock('../api/_lib/fee-bridge/config.js', async (importActual) => ({
	...(await importActual()),
	isEnabled: () => true,
	bridgeAddress: vi.fn(async () => signer.publicKey.toBase58()),
	loadBridgeSigner: vi.fn(async () => signer),
}));

const saved = process.env.THREE_TREASURY_WALLET;
process.env.THREE_TREASURY_WALLET = treasury;

const { runTick } = await import('../api/_lib/fee-bridge/engine.js');
const { publicConfig, USDC_MINT } = await import('../api/_lib/fee-bridge/config.js');

function swappedBatch(extra = {}) {
	return {
		id: 'b1',
		stage: 'swapped',
		usdc_from_sol_atomics: '1000000',
		sol_net_lamports: '0',
		recipient_usdc_atomics: '800000',
		buyback_usdc_atomics: '200000',
		three_bought_atomics: '0',
		buy_sig: null,
		buy_blockhash: null,
		sweep_sig: null,
		sweep_blockhash: null,
		...extra,
	};
}

beforeEach(() => {
	state.transfers.length = 0;
	state.quotes.length = 0;
	state.updates.length = 0;
	state.resolve = 'landed';
});

afterAll(() => {
	if (saved === undefined) delete process.env.THREE_TREASURY_WALLET;
	else process.env.THREE_TREASURY_WALLET = saved;
});

describe('fee bridge conversion without a $THREE buy', () => {
	it("sends the platform's USDC share to the treasury and credits the batch, pricing no swap", async () => {
		state.batch = swappedBatch();
		const out = await runTick();
		expect(state.quotes).toHaveLength(0);
		expect(state.transfers).toHaveLength(1);
		expect(state.transfers[0]).toMatchObject({ to: treasury, mint: USDC_MINT, amount: 200000n });
		expect(out.conversion.outcome).toBe('credited');
	});

	it('resolves a buy broadcast before the closure and never sends a new one', async () => {
		state.batch = swappedBatch({ buy_sig: 'legacyBuy', buy_blockhash: 'bh0' });
		state.resolve = 'failed';
		const out = await runTick();
		expect(state.quotes).toHaveLength(0);
		expect(state.batch.buy_sig).toBe(null);
		expect(out.conversion.outcome).toBe('waiting');
	});

	it('advertises a platform fee in USDC, not a $THREE buyback', () => {
		const cfg = publicConfig(signer.publicKey.toBase58());
		expect(cfg).not.toHaveProperty('buyback_bps');
		expect(cfg).not.toHaveProperty('buyback_asset');
		expect(cfg.platform_fee_bps + cfg.recipient_bps).toBe(10_000);
	});
});
