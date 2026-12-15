// The $THREE liquidity nobody can withdraw, read from the canonical PumpSwap pool.
// Every address is derived from the mint, every figure comes from one account
// snapshot, and a failed read is never shown as a zero.

import { PublicKey } from '@solana/web3.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const cache = new Map();
vi.mock('../api/_lib/cache.js', () => ({
	cacheGet: async (k) => cache.get(k) ?? null,
	cacheSet: async (k, v) => void cache.set(k, v),
}));

const rpcState = { fail: false, accounts: new Map(), calls: 0 };
vi.mock('../api/_lib/solana/rpc-fallback.js', () => ({
	rpcFallbackFromEnv: () => ({
		withFallback: async (fn) =>
			fn({
				getMultipleAccountsInfo: async (keys) => {
					rpcState.calls += 1;
					if (rpcState.fail) throw new Error('all rpc lanes exhausted');
					return keys.map((k) => {
						const data = rpcState.accounts.get(k.toBase58());
						return data ? { data } : null;
					});
				},
			}),
	}),
}));

const { poolAddresses, lockedShare, lockedLiquidity, WSOL_MINT } = await import('../api/_lib/token/locked-liquidity.js');
const { TOKEN_MINT } = await import('../api/_lib/token/config.js');
const { renderLocked, renderSpent } = await import('../src/three-token-locked.js');

const A = poolAddresses(TOKEN_MINT);

function u64At(size, offset, value) {
	const b = Buffer.alloc(size);
	b.writeBigUInt64LE(BigInt(value), offset);
	return b;
}
function poolAccount({ lpSupply, base = TOKEN_MINT, lpMint = A.lpMint }) {
	const b = Buffer.alloc(301);
	b.writeUInt16LE(0, 9);
	const put = (offset, key) => new PublicKey(key).toBuffer().copy(b, offset);
	put(43, base);
	put(75, WSOL_MINT);
	put(107, lpMint);
	put(139, A.baseVault);
	put(171, A.quoteVault);
	b.writeBigUInt64LE(BigInt(lpSupply), 203);
	return b;
}
function seed({ lpSupply = 4_193_388_301_945n, lpOutstanding = 0n, base = 150_000_000_000_000n, quote = 792_000_000_000n, supply = 1_000_000_000_000_000n, pool } = {}) {
	rpcState.accounts = new Map([
		[A.pool, pool || poolAccount({ lpSupply })],
		[A.lpMint, u64At(82, 36, lpOutstanding)],
		[A.baseVault, u64At(165, 64, base)],
		[A.quoteVault, u64At(165, 64, quote)],
		[TOKEN_MINT, u64At(82, 36, supply)],
	]);
}

beforeEach(() => {
	cache.clear();
	rpcState.fail = false;
	rpcState.calls = 0;
	seed();
});

describe('locked liquidity read', () => {
	it('derives the canonical pool and its accounts from the $THREE mint', () => {
		// Read on mainnet on 2026-12-15.
		expect(A.pool).toBe('5ByL7MZoLABYnwMPZKPKjf4MGkZ7FeBzrAnos19Pre2z');
		expect(A.lpMint).toBe('FVGwiwiU4PNaVvLJ6PktAZJCrifq7JkNr3WXKHKoNga1');
		expect(A.baseVault).toBe('5jeRNm8Rx8CrbhbiyNWE4wStfrtfrVpXU76cK9jovyGd');
		expect(A.quoteVault).toBe('9dMrbDzoV19Aab86WPdGaWoKemVgkdwaBEzW4x8mi6Kw');
	});

	it('reports the whole pool as locked when every LP token is burned', async () => {
		const r = await lockedLiquidity();
		expect(r).toMatchObject({ locked_share: 1, three_amount: 150_000_000, sol_amount: 792, pct_of_supply: 0.15, stale: false });
		expect(r.lp.outstanding).toBe('0');
		expect(rpcState.calls).toBe(1);
	});

	it('counts only the burned share when someone holds LP tokens', async () => {
		seed({ lpSupply: 1000n, lpOutstanding: 250n });
		const r = await lockedLiquidity();
		expect(r.locked_share).toBe(0.75);
		expect(r.three_amount).toBe(112_500_000);
		expect(r.sol_amount).toBe(594);
	});

	it('never reports more than the pool or less than zero', () => {
		expect(lockedShare(0n, 0n)).toBe(0);
		expect(lockedShare(100n, 200n)).toBe(0);
		expect(lockedShare(100n, 0n)).toBe(1);
	});

	it('refuses a pool account that does not describe the $THREE pool', async () => {
		seed({ pool: poolAccount({ lpSupply: 10n, base: WSOL_MINT }) });
		await expect(lockedLiquidity()).rejects.toThrow(/pool/i);
	});

	it('serves the last good read, marked stale, when every RPC lane is down', async () => {
		const good = await lockedLiquidity();
		cache.delete('three-token:locked-liquidity:v1');
		rpcState.fail = true;
		const r = await lockedLiquidity();
		expect(r).toMatchObject({ three_amount: good.three_amount, as_of: good.as_of, stale: true });
	});

	it('throws instead of inventing a zero when there is no read at all', async () => {
		rpcState.fail = true;
		await expect(lockedLiquidity()).rejects.toThrow();
	});
});

describe('locked liquidity card', () => {
	it('states the amounts, the share and the two accounts that prove them', async () => {
		const html = renderLocked(await lockedLiquidity());
		expect(html).toContain('150.00M');
		expect(html).toContain('15.0%');
		expect(html).toContain('792');
		expect(html).toContain(`https://solscan.io/account/${A.pool}`);
		expect(html).toContain(`https://solscan.io/token/${A.lpMint}`);
	});

	it('does not say all liquidity is locked when some is not', async () => {
		seed({ lpSupply: 1000n, lpOutstanding: 250n });
		const html = renderLocked(await lockedLiquidity());
		expect(html).toContain('75%');
		expect(html).not.toMatch(/every LP token/i);
	});

	it('shows spend only once a payment has settled', () => {
		expect(renderSpent({ payment_count: 0, gross_atomics: '0', token: { decimals: 6 } })).toBe('');
		expect(renderSpent(null)).toBe('');
		const html = renderSpent({ payment_count: 3, gross_atomics: '2500000000', token: { decimals: 6 } });
		expect(html).toContain('2,500');
		expect(html).toContain('3 payments');
	});
});
