// Paper fills must cost what a live fill costs. A first buy opens the trading
// wallet's token account, locking its rent, and a full exit closes it and gets
// the rent back. SIMD-0437 step 3 (mainnet 2026-12-09) cut rent to 2,575
// lamports per byte, so that account now locks (165 + 128) x 2,575 = 754,475
// for a classic SPL mint and (170 + 128) x 2,575 = 767,350 for a Token-2022
// mint. The paper broker charged the pre-cut 2,039,280 on every buy, which made
// every open paper position look about 1.27M lamports worse than live.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';

import { PaperBroker, PAPER_TX_FEE_LAMPORTS } from '../src/brokers.js';

const MINT = new PublicKey('FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump');

function venue({ program = TOKEN_2022_PROGRAM_ID, rent = (space) => (space + 128) * 2_575 } = {}) {
	const asked = [];
	return {
		asked,
		connection: {
			getMinimumBalanceForRentExemption: async (space) => {
				asked.push(space);
				return rent(space);
			},
		},
		baseTokenProgram: async () => program,
		quoteBuy: async () => ({ costLamports: 10_000_000n, tokens: 1_000n, venue: 'curve' }),
		quoteSell: async () => ({ lamports: 12_000_000n, venue: 'curve' }),
	};
}

test('a paper buy of a Token-2022 coin locks the 170-byte account rent at the current rate', async () => {
	const v = venue();
	const broker = new PaperBroker({ venue: v, ledger: {}, slippagePct: 5 });
	const fill = await broker.buy(MINT, 10_000_000);
	assert.equal(fill.costLamports, 10_000_000 + PAPER_TX_FEE_LAMPORTS + 767_350);
	assert.deepEqual(v.asked, [170]);
});

test('a paper buy of a classic SPL coin locks the 165-byte account rent', async () => {
	const broker = new PaperBroker({ venue: venue({ program: TOKEN_PROGRAM_ID }), ledger: {}, slippagePct: 5 });
	const fill = await broker.buy(MINT, 10_000_000);
	assert.equal(fill.costLamports, 10_000_000 + PAPER_TX_FEE_LAMPORTS + 754_475);
});

test('a full paper exit returns the rent the buy locked, and a partial one returns none', async () => {
	const broker = new PaperBroker({ venue: venue(), ledger: {}, slippagePct: 5 });
	await broker.buy(MINT, 10_000_000);
	const partial = await broker.sell(MINT, 500n);
	assert.equal(partial.proceedsLamports, 12_000_000 - PAPER_TX_FEE_LAMPORTS);
	const full = await broker.sell(MINT, 500n, { closeAccount: true });
	assert.equal(full.proceedsLamports, 12_000_000 - PAPER_TX_FEE_LAMPORTS + 767_350);
});

test('a full exit returns what the buy locked even if the rate moved in between', async () => {
	let rate = 2_575;
	const broker = new PaperBroker({ venue: venue({ rent: (space) => (space + 128) * rate }), ledger: {}, slippagePct: 5 });
	await broker.buy(MINT, 10_000_000);
	rate = 3_000;
	const full = await broker.sell(MINT, 1_000n, { closeAccount: true });
	assert.equal(full.proceedsLamports, 12_000_000 - PAPER_TX_FEE_LAMPORTS + 767_350);
});

test('the rent falls back to the post-cut rate when the RPC cannot answer', async () => {
	const v = venue({ rent: () => { throw new Error('rpc down'); } });
	const broker = new PaperBroker({ venue: v, ledger: {}, slippagePct: 5 });
	const fill = await broker.buy(MINT, 10_000_000);
	assert.equal(fill.costLamports, 10_000_000 + PAPER_TX_FEE_LAMPORTS + 767_350);
});
