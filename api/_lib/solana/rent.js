// Solana rent, in one place.
//
// SIMD-0437 lowered the rent rate in steps; step 3 went live on mainnet on
// 2026-12-09 and left it at 2,575 lamports per byte (it was 6,960). Rent for an
// account of `space` data bytes is (space + 128) x rate, the 128 being the
// fixed per-account storage overhead. Readings taken with
// getMinimumBalanceForRentExemption on mainnet on 2026-12-10: 0 bytes 329,600,
// 165 bytes 754,475, 170 bytes 767,350, 182 bytes 798,250. All four match the
// formula exactly.
//
// Three ways to ask, by what the caller needs:
//
//   rentLamports(space)          The pinned post-cut value. Deterministic, so
//                                use it for floors that two processes must agree
//                                on (the wallet minimum the API reclaims down to
//                                and the minimum the sniper worker trades from).
//                                A per-process live read could disagree for an
//                                hour; disagreement there once emptied wallets.
//   liveRentLamports(conn, space) What the chain charges right now, cached an
//                                hour per size. Use it when one transaction is
//                                being built and a connection is in hand. Falls
//                                back to the last good reading, then the pinned
//                                value.
//   rentCeilingLamports(space)   The pre-cut value. Only for bounds that must
//                                admit a transaction built by any client,
//                                including one still using old constants.
//
// checkRentDrift(conn) is run by the x402 fee-audit cron and alerts when live
// rent rises above the pinned values, which is the only way the pinned floors
// could become too low.

export const ACCOUNT_STORAGE_OVERHEAD = 128;
export const RENT_LAMPORTS_PER_BYTE = 2_575;
export const PRE_SIMD_0437_LAMPORTS_PER_BYTE = 6_960;

export const SYSTEM_ACCOUNT_SPACE = 0;
export const TOKEN_ACCOUNT_SPACE = 165;
// A Token-2022 account with the ImmutableOwner extension, as the associated
// token account program creates it.
export const TOKEN_2022_ACCOUNT_SPACE = 170;

const CACHE_MS = 3_600_000;
const DRIFT_SIZES = [SYSTEM_ACCOUNT_SPACE, TOKEN_ACCOUNT_SPACE, TOKEN_2022_ACCOUNT_SPACE];

function assertSpace(space) {
	if (!Number.isInteger(space) || space < 0) {
		throw new TypeError(`account space must be a non-negative integer, got ${String(space)}`);
	}
}

/** Pinned post-SIMD-0437 rent-exempt minimum for an account of `space` bytes. */
export function rentLamports(space) {
	assertSpace(space);
	return (space + ACCOUNT_STORAGE_OVERHEAD) * RENT_LAMPORTS_PER_BYTE;
}

/** Pre-SIMD-0437 rent-exempt minimum: an upper bound on what any client might fund. */
export function rentCeilingLamports(space) {
	assertSpace(space);
	return (space + ACCOUNT_STORAGE_OVERHEAD) * PRE_SIMD_0437_LAMPORTS_PER_BYTE;
}

const cache = new Map();

/** Best value known without a network call: the last live reading, else the pinned value. */
export function knownRentLamports(space) {
	return cache.get(space)?.value || rentLamports(space);
}

/**
 * Live rent-exempt minimum for `space` bytes. Cached an hour per size; on an
 * RPC failure or a nonsense answer it returns the last good reading, then the
 * pinned value, so a caller building a transaction never stalls on it.
 */
export async function liveRentLamports(conn, space, now = Date.now()) {
	assertSpace(space);
	const hit = cache.get(space);
	if (hit && now - hit.at < CACHE_MS) return hit.value;
	if (conn && typeof conn.getMinimumBalanceForRentExemption === 'function') {
		try {
			const v = Number(await conn.getMinimumBalanceForRentExemption(space));
			if (Number.isFinite(v) && v > 0) {
				cache.set(space, { value: v, at: now });
				return v;
			}
		} catch {
			// RPC failure: fall through to the last good or pinned value.
		}
	}
	return knownRentLamports(space);
}

/**
 * Lamports an account holds above its own rent-exempt minimum: what a program
 * that keeps the account alive (a pump.fun fee vault claim) can pay out. Uses
 * the account's real data length and the live rent for that size. 0n when the
 * account is missing or holds only its rent.
 */
export async function lamportsAboveRent(conn, info) {
	if (!info) return 0n;
	const space = info.data?.length ?? 0;
	const above = BigInt(info.lamports) - BigInt(await liveRentLamports(conn, space));
	return above > 0n ? above : 0n;
}

/**
 * Compare live rent with the pinned values. `drifted` is true only when the
 * chain charges MORE than pinned (the floors built on the pinned values would
 * then be short). Cheaper rent leaves the floors safe and is reported as
 * `below` for information.
 */
export async function checkRentDrift(conn) {
	const readings = [];
	let unreadable = false;
	for (const space of DRIFT_SIZES) {
		const pinned = rentLamports(space);
		let live = null;
		try {
			const v = Number(await conn.getMinimumBalanceForRentExemption(space));
			if (Number.isFinite(v) && v > 0) live = v;
		} catch {
			live = null;
		}
		if (live == null) unreadable = true;
		readings.push({ space, pinned, live, above: live != null && live > pinned, below: live != null && live < pinned });
	}
	return { drifted: readings.some((r) => r.above), unreadable, readings };
}

export function _resetRentCacheForTests() {
	cache.clear();
}
