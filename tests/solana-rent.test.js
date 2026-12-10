// The shared rent module. SIMD-0437 cut Solana's rent rate from 6,960 to
// 2,575 lamports per byte (step 3, mainnet 2026-12-09), so every hardcoded
// 2,039,280 / 890,880 in the tree was overstating rent by about 2.7x. These
// tests pin the post-cut values, measured with getMinimumBalanceForRentExemption
// on mainnet on 2026-12-10, so a future edit cannot drift them silently.

import { describe, it, expect, beforeEach } from 'vitest';
import {
	ACCOUNT_STORAGE_OVERHEAD,
	RENT_LAMPORTS_PER_BYTE,
	PRE_SIMD_0437_LAMPORTS_PER_BYTE,
	SYSTEM_ACCOUNT_SPACE,
	TOKEN_ACCOUNT_SPACE,
	TOKEN_2022_ACCOUNT_SPACE,
	rentLamports,
	rentCeilingLamports,
	liveRentLamports,
	knownRentLamports,
	checkRentDrift,
	lamportsAboveRent,
	_resetRentCacheForTests,
} from '../api/_lib/solana/rent.js';

const conn = (fn) => ({ getMinimumBalanceForRentExemption: fn });

beforeEach(() => _resetRentCacheForTests());

describe('pinned rent', () => {
	it('matches the mainnet readings taken on 2026-12-10', () => {
		expect(rentLamports(SYSTEM_ACCOUNT_SPACE)).toBe(329_600);
		expect(rentLamports(TOKEN_ACCOUNT_SPACE)).toBe(754_475);
		expect(rentLamports(TOKEN_2022_ACCOUNT_SPACE)).toBe(767_350);
		expect(rentLamports(182)).toBe(798_250);
		expect(rentLamports(82)).toBe(540_750);
		expect(rentLamports(679)).toBe(2_078_025);
	});

	it('is (space + 128) x the per-byte rate', () => {
		expect(ACCOUNT_STORAGE_OVERHEAD).toBe(128);
		expect(RENT_LAMPORTS_PER_BYTE).toBe(2_575);
		for (const space of [0, 1, 165, 1000]) {
			expect(rentLamports(space)).toBe((space + 128) * 2_575);
		}
	});

	it('keeps the pre-cut ceiling equal to the old constants', () => {
		expect(PRE_SIMD_0437_LAMPORTS_PER_BYTE).toBe(6_960);
		expect(rentCeilingLamports(SYSTEM_ACCOUNT_SPACE)).toBe(890_880);
		expect(rentCeilingLamports(TOKEN_ACCOUNT_SPACE)).toBe(2_039_280);
		expect(rentCeilingLamports(TOKEN_2022_ACCOUNT_SPACE)).toBe(2_074_080);
	});

	it('refuses a space that is not a non-negative integer', () => {
		expect(() => rentLamports(-1)).toThrow(TypeError);
		expect(() => rentLamports(1.5)).toThrow(TypeError);
		expect(() => rentLamports('165')).toThrow(TypeError);
	});
});

describe('liveRentLamports', () => {
	it('reads the chain for the size asked and caches per size', async () => {
		const asked = [];
		const c = conn(async (space) => { asked.push(space); return space === 165 ? 754_475 : 329_600; });
		expect(await liveRentLamports(c, 165, 1_000)).toBe(754_475);
		expect(await liveRentLamports(c, 165, 2_000)).toBe(754_475);
		expect(await liveRentLamports(c, 0, 2_000)).toBe(329_600);
		expect(asked).toEqual([165, 0]);
		expect(knownRentLamports(165)).toBe(754_475);
	});

	it('re-reads once the cache is an hour old', async () => {
		let v = 754_475;
		const c = conn(async () => v);
		await liveRentLamports(c, 165, 0);
		v = 760_000;
		expect(await liveRentLamports(c, 165, 3_599_999)).toBe(754_475);
		expect(await liveRentLamports(c, 165, 3_600_000)).toBe(760_000);
	});

	it('falls back to the last good reading, then the pinned value, when RPC fails', async () => {
		const bad = conn(async () => { throw new Error('rpc down'); });
		expect(await liveRentLamports(bad, 165, 0)).toBe(754_475);
		expect(knownRentLamports(165)).toBe(754_475);

		const good = conn(async () => 770_000);
		await liveRentLamports(good, 170, 0);
		expect(await liveRentLamports(bad, 170, 10_000_000)).toBe(770_000);
	});

	it('ignores a nonsense reading instead of caching it', async () => {
		expect(await liveRentLamports(conn(async () => 0), 165, 0)).toBe(754_475);
		expect(await liveRentLamports(conn(async () => Number.NaN), 0, 0)).toBe(329_600);
	});

	it('uses the pinned value when no connection is supplied', async () => {
		expect(await liveRentLamports(null, 165)).toBe(754_475);
	});
});

describe('checkRentDrift', () => {
	it('reports no drift when the chain matches the pinned rate', async () => {
		const c = conn(async (space) => (space + 128) * 2_575);
		const r = await checkRentDrift(c);
		expect(r.drifted).toBe(false);
		expect(r.readings.map((x) => x.space)).toEqual([0, 165, 170]);
		expect(r.readings.every((x) => x.live === x.pinned)).toBe(true);
	});

	it('flags drift when live rent is above the pinned value', async () => {
		const c = conn(async (space) => (space + 128) * 3_000);
		const r = await checkRentDrift(c);
		expect(r.drifted).toBe(true);
		expect(r.readings.find((x) => x.space === 165)).toMatchObject({ live: 879_000, pinned: 754_475, above: true });
	});

	it('does not alarm when rent falls further: the floors stay safe', async () => {
		const c = conn(async (space) => (space + 128) * 2_000);
		const r = await checkRentDrift(c);
		expect(r.drifted).toBe(false);
		expect(r.readings.every((x) => x.below)).toBe(true);
	});

	it('reports an unreadable chain as unknown rather than as drift', async () => {
		const r = await checkRentDrift(conn(async () => { throw new Error('rpc down'); }));
		expect(r.drifted).toBe(false);
		expect(r.unreadable).toBe(true);
	});
});

describe('lamportsAboveRent', () => {
	const c = conn(async (space) => (space + 128) * 2_575);

	it('keeps back the rent for the account\'s own data length', async () => {
		expect(await lamportsAboveRent(c, { lamports: 1_000_000, data: Buffer.alloc(0) })).toBe(670_400n);
		expect(await lamportsAboveRent(c, { lamports: 1_000_000, data: Buffer.alloc(48) })).toBe(546_800n);
	});

	it('is zero for a missing account or one holding only its rent', async () => {
		expect(await lamportsAboveRent(c, null)).toBe(0n);
		expect(await lamportsAboveRent(c, { lamports: 300_000, data: Buffer.alloc(0) })).toBe(0n);
	});
});
