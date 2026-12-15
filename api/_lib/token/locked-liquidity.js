// How much of the main $THREE pool nobody can withdraw, read from Solana.
//
// When a pump.fun coin graduates, its liquidity moves to a PumpSwap pool and the
// LP tokens are burned. LP tokens are the only claim on a pool, so liquidity whose
// LP tokens are burned can be traded against but never taken out, by anyone.
//
// The pool account records every LP token ever credited (`lp_supply`, which a burn
// does not lower) and the LP mint records how many still exist. The difference is
// burned, and that share of the reserves is locked. Nothing here is typed in: the
// pool, its LP mint and both vaults are derived from the $THREE mint, and the whole
// answer comes from ONE getMultipleAccounts call, so the figures belong together.
//
// Honesty contract: a failed read throws, or returns the last good read with its own
// `as_of` and `stale: true`. It is never a zero.

import { PublicKey } from '@solana/web3.js';
import { rpcFallbackFromEnv } from '../solana/rpc-fallback.js';
import { cacheGet, cacheSet } from '../cache.js';
import { TOKEN_MINT, TOKEN_DECIMALS } from './config.js';

export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

const PUMP_PROGRAM = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const PUMP_AMM_PROGRAM = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA');
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const TOKEN_2022_PROGRAM = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');

const CACHE_KEY = 'three-token:locked-liquidity:v1';
const LAST_GOOD_KEY = 'three-token:locked-liquidity:last-good:v1';
const CACHE_TTL_S = 60;
const LAST_GOOD_TTL_S = 7 * 24 * 3600;
const LAMPORTS_PER_SOL = 1e9;

// Byte offsets in the PumpSwap pool account and in SPL mint / token accounts
// (Token-2022 keeps the same base layout and appends its extensions).
const POOL = { base: 43, quote: 75, lpMint: 107, baseVault: 139, quoteVault: 171, lpSupply: 203 };
const MINT_SUPPLY = 36;
const ACCOUNT_AMOUNT = 64;

const pda = (seeds, program) => PublicKey.findProgramAddressSync(seeds, program)[0];
const ata = (owner, mint, tokenProgram) => pda([owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ATA_PROGRAM);

/** The canonical (index 0) SOL pool of a pump.fun coin and its accounts. Pure. */
export function poolAddresses(mintAddress = TOKEN_MINT) {
	const mint = new PublicKey(mintAddress);
	const wsol = new PublicKey(WSOL_MINT);
	const authority = pda([Buffer.from('pool-authority'), mint.toBuffer()], PUMP_PROGRAM);
	const pool = pda([Buffer.from('pool'), Buffer.from([0, 0]), authority.toBuffer(), mint.toBuffer(), wsol.toBuffer()], PUMP_AMM_PROGRAM);
	return {
		pool: pool.toBase58(),
		lpMint: pda([Buffer.from('pool_lp_mint'), pool.toBuffer()], PUMP_AMM_PROGRAM).toBase58(),
		baseVault: ata(pool, mint, TOKEN_2022_PROGRAM).toBase58(),
		quoteVault: ata(pool, wsol, TOKEN_PROGRAM).toBase58(),
	};
}

/** Burned share of a pool's LP tokens, 0..1. */
export function lockedShare(lpSupply, lpOutstanding) {
	if (lpSupply <= 0n || lpOutstanding >= lpSupply) return 0;
	return Number(((lpSupply - lpOutstanding) * 1_000_000n) / lpSupply) / 1_000_000;
}

const u64 = (account, offset) => Buffer.from(account.data).readBigUInt64LE(offset);

async function readPool() {
	const a = poolAddresses();
	const rpc = rpcFallbackFromEnv({ network: 'mainnet', commitment: 'confirmed' });
	const keys = [a.pool, a.lpMint, a.baseVault, a.quoteVault, TOKEN_MINT].map((k) => new PublicKey(k));
	const accounts = await rpc.withFallback((conn) => conn.getMultipleAccountsInfo(keys, 'confirmed'));
	if (!Array.isArray(accounts) || accounts.length !== keys.length || accounts.some((x) => !x?.data)) {
		throw new Error('the $THREE pool accounts could not all be read');
	}
	const [pool, lpMint, baseVault, quoteVault, mint] = accounts;
	const raw = Buffer.from(pool.data);
	const keyAt = (offset) => new PublicKey(raw.subarray(offset, offset + 32)).toBase58();
	const describes =
		raw.length >= POOL.lpSupply + 8 &&
		keyAt(POOL.base) === TOKEN_MINT &&
		keyAt(POOL.quote) === WSOL_MINT &&
		keyAt(POOL.lpMint) === a.lpMint &&
		keyAt(POOL.baseVault) === a.baseVault &&
		keyAt(POOL.quoteVault) === a.quoteVault;
	if (!describes) throw new Error('the pool account does not describe the $THREE / SOL pool');

	const lpSupply = u64(pool, POOL.lpSupply);
	const lpOutstanding = u64(lpMint, MINT_SUPPLY);
	const share = lockedShare(lpSupply, lpOutstanding);
	const three = (Number(u64(baseVault, ACCOUNT_AMOUNT)) / 10 ** TOKEN_DECIMALS) * share;
	const supply = Number(u64(mint, MINT_SUPPLY)) / 10 ** TOKEN_DECIMALS;
	return {
		as_of: new Date().toISOString(),
		stale: false,
		venue: 'PumpSwap',
		pool: a.pool,
		locked_share: share,
		three_amount: three,
		sol_amount: (Number(u64(quoteVault, ACCOUNT_AMOUNT)) / LAMPORTS_PER_SOL) * share,
		pct_of_supply: supply > 0 ? three / supply : null,
		lp: { mint: a.lpMint, credited: lpSupply.toString(), outstanding: lpOutstanding.toString() },
	};
}

/** The locked share of the main $THREE pool. Throws when no read has ever worked. */
export async function lockedLiquidity() {
	const cached = await cacheGet(CACHE_KEY);
	if (cached) return cached;
	try {
		const fresh = await readPool();
		cacheSet(CACHE_KEY, fresh, CACHE_TTL_S).catch(() => {});
		cacheSet(LAST_GOOD_KEY, fresh, LAST_GOOD_TTL_S).catch(() => {});
		return fresh;
	} catch (err) {
		const last = await cacheGet(LAST_GOOD_KEY);
		if (!last) throw err;
		console.warn('[three-token] locked liquidity read failed, serving the last good one:', err?.message || err);
		return { ...last, stale: true };
	}
}
