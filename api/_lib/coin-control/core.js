// Coin Control: pure rules for what a coin's fee engine does with its money.
//
// No I/O here, so tests pin every decision: how many tokens a buyback actually
// bought (read from the confirmed transaction, not from the quote, so a burn never
// destroys more than the buy delivered), and how amounts are written for display.
//
// Caller: api/_lib/coin-control/chain.js (on-chain reads and sends).

/**
 * How many raw units of `mint` the `owner` gained in a confirmed transaction,
 * from its pre/post token balances. Zero when the owner has no balance change.
 *
 * @param {{ preTokenBalances?: any[], postTokenBalances?: any[] } | null} meta
 */
export function tokenDeltaFromMeta(meta, owner, mint) {
	const sum = (rows) => (rows || [])
		.filter((b) => b?.mint === mint && b?.owner === owner)
		.reduce((a, b) => a + BigInt(b?.uiTokenAmount?.amount ?? '0'), 0n);
	const delta = sum(meta?.postTokenBalances) - sum(meta?.preTokenBalances);
	return delta > 0n ? delta : 0n;
}

/** Lamports to a SOL string with up to 9 decimals and no trailing zeros. */
export function lamportsToSolString(lamports) {
	const v = BigInt(lamports);
	const whole = v / 1_000_000_000n;
	const frac = (v % 1_000_000_000n).toString().padStart(9, '0').replace(/0+$/, '');
	return frac ? `${whole}.${frac}` : `${whole}`;
}

/** Raw token units to a decimal string, exact (no float rounding). */
export function rawToUi(raw, decimals) {
	const v = BigInt(String(raw ?? '0').split('.')[0] || '0');
	const d = Math.max(0, Number(decimals) || 0);
	if (!d) return v.toString();
	const base = 10n ** BigInt(d);
	const frac = (v % base).toString().padStart(d, '0').replace(/0+$/, '');
	return frac ? `${v / base}.${frac}` : `${v / base}`;
}
