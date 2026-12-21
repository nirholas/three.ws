// agent-sniper — first-claim entry scoring. Pure, no I/O.
//
// Given a first-claim event (from scanFirstClaims) and a first_claim strategy
// row, decide whether the agent should snipe the claimed coin. Mirrors
// scorer.js for the new-mint path: returns { pass, reasons }, and `reasons`
// always explains the verdict so the logs show WHY a claim was acted on or
// skipped.

function bigOrNull(v) {
	if (v == null || v === '') return null;
	try {
		return BigInt(String(v).split('.')[0]);
	} catch {
		return null;
	}
}

// Attribution labels (api/_lib/pump-claims-attribution.js) that prove which
// coin paid the GitHub account: the claim tx itself carried the distribution,
// the PDA's fee history covers it, or the coin's metadata links a repository
// owned by the claiming account. Everything else (identity_mismatch,
// unresolved_pooled, unverified, verified_creator_wallet) does not show the
// coin's rewards are directed to that GitHub dev, so a github arm never buys it.
export const GITHUB_PROVEN_LABELS = new Set([
	'transaction_attributed',
	'fee_history_attributed',
	'verified_repository',
]);

/**
 * @param {{creator:string, mint:string, signature:string, lamports:number, ts:number,
 *   source?:string, githubUserId?:string, attribution?:{label:string}, held?:boolean}} claim
 * @param {object} strat  agent_sniper_strategies row (trigger = 'first_claim')
 * @returns {{ pass: boolean, reasons: string[] }}
 */
export function scoreClaim(claim, strat) {
	const reasons = [];

	// A claim with no resolvable coin mint isn't snipeable — nothing to buy.
	if (!claim.mint) return { pass: false, reasons: ['no_mint'] };

	if (strat?.claim_source === 'github') {
		if (claim.source !== 'github_fee_claim' || !claim.githubUserId) {
			return { pass: false, reasons: ['not_github_claim'] };
		}
		// Suspected impersonation (new account + copycat coin or fresh repo).
		if (claim.held) return { pass: false, reasons: ['github_claim_held'] };
		const label = claim.attribution?.label || null;
		if (!GITHUB_PROVEN_LABELS.has(label)) {
			return { pass: false, reasons: [`github_unproven:${label || 'none'}`] };
		}
		const excluded = (strat.claim_exclude_github_ids || []).map(String);
		if (excluded.includes(String(claim.githubUserId))) {
			return { pass: false, reasons: ['github_excluded'] };
		}
		reasons.push(`github:${claim.githubUserId}`, `attribution:${label}`);
	}

	const lamports = (() => {
		const n = Number(claim.lamports);
		return Number.isFinite(n) && n > 0 ? BigInt(Math.floor(n)) : 0n;
	})();

	const minClaim = bigOrNull(strat.min_claim_lamports);
	const maxClaim = bigOrNull(strat.max_claim_lamports);
	if (minClaim != null && lamports < minClaim) {
		return { pass: false, reasons: ['claim_below_min'] };
	}
	if (maxClaim != null && lamports > maxClaim) {
		return { pass: false, reasons: ['claim_above_max'] };
	}

	reasons.push(`first_claim_sol:${(Number(lamports) / 1e9).toFixed(4)}`);
	return { pass: true, reasons };
}
