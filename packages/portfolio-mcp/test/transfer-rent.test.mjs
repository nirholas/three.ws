// The rent preview_transfer reports. SIMD-0437 step 3 (mainnet 2026-12-09) cut
// rent to 2,575 lamports per byte, so an account of `space` bytes is
// rent-exempt at (space + 128) x 2,575.
//
// Two bugs this pins. A new Token-2022 recipient account was priced at 165
// bytes, the classic SPL size, though the associated token account program
// opens it at 170 (ImmutableOwner) or more (a transfer-fee mint makes it 182),
// so the preview under-reported the SOL needed. And the fallback when the RPC
// could not answer was the pre-cut 2,039,280. Separately, a SOL send that
// would leave the sender holding more than 0 but less than a system account's
// rent is refused on chain, and the preview said it would execute.
//
// Offline: the connection is a stand-in that answers rent like mainnet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';

import { recipientAccountRentLamports, strandsBelowRent } from '../src/lib/solana.js';

function conn(rent = (space) => (space + 128) * 2_575) {
	const asked = [];
	return {
		asked,
		getMinimumBalanceForRentExemption: async (space) => {
			asked.push(space);
			return rent(space);
		},
	};
}

function transferFeeTlv() {
	// TLV entry: type 1 (TransferFeeConfig), length 108, then the config bytes.
	const tlv = Buffer.alloc(4 + 108);
	tlv.writeUInt16LE(1, 0);
	tlv.writeUInt16LE(108, 2);
	return tlv;
}

test('a classic SPL recipient account is priced at 165 bytes', async () => {
	const c = conn();
	assert.equal(await recipientAccountRentLamports(c, TOKEN_PROGRAM_ID, Buffer.alloc(0)), 754_475);
	assert.deepEqual(c.asked, [165]);
});

test('a Token-2022 recipient account is priced at 170 bytes with ImmutableOwner', async () => {
	const c = conn();
	assert.equal(await recipientAccountRentLamports(c, TOKEN_2022_PROGRAM_ID, Buffer.alloc(0)), 767_350);
	assert.deepEqual(c.asked, [170]);
});

test('a transfer-fee mint adds its account-side extension', async () => {
	const c = conn();
	assert.equal(await recipientAccountRentLamports(c, TOKEN_2022_PROGRAM_ID, transferFeeTlv()), 798_250);
	assert.deepEqual(c.asked, [182]);
});

test('an unreachable RPC falls back to the post-cut rate for the real size', async () => {
	const down = conn(() => { throw new Error('rpc down'); });
	assert.equal(await recipientAccountRentLamports(down, TOKEN_PROGRAM_ID, Buffer.alloc(0)), 754_475);
	assert.equal(await recipientAccountRentLamports(down, TOKEN_2022_PROGRAM_ID, Buffer.alloc(0)), 767_350);
	assert.equal(await recipientAccountRentLamports(conn(() => 0), TOKEN_PROGRAM_ID, Buffer.alloc(0)), 754_475);
});

test('a SOL send may empty the sender or leave it rent-exempt, but not strand it in between', () => {
	assert.equal(strandsBelowRent(1_000_000n, 0n, 329_600), false);
	assert.equal(strandsBelowRent(1_000_000n, 329_600n, 329_600), false);
	assert.equal(strandsBelowRent(1_000_000n, 329_599n, 329_600), true);
	assert.equal(strandsBelowRent(1_000_000n, 1n, 329_600), true);
});

test('a sender already below rent is not newly stranded by a send that shrinks it', () => {
	assert.equal(strandsBelowRent(200_000n, 100_000n, 329_600), false);
});
