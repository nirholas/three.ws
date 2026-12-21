import { describe, it, expect } from 'vitest';
import { scoreClaim } from '../workers/agent-sniper/claim-scorer.js';

function claim(overrides = {}) {
	return {
		creator: 'Creator1111111111111111111111111111111111111',
		mint: 'THREEsynthetic1111111111111111111111111111111',
		signature: 'sig_abc',
		lamports: 2_000_000_000, // 2 SOL
		ts: 1000,
		...overrides,
	};
}

const ONE_SOL = 1_000_000_000;

describe('scoreClaim — first-claim entry filter', () => {
	it('skips a claim with no resolvable mint', () => {
		const r = scoreClaim(claim({ mint: '' }), {});
		expect(r.pass).toBe(false);
		expect(r.reasons).toContain('no_mint');
	});

	it('passes when no claim-size filters are set', () => {
		const r = scoreClaim(claim(), {});
		expect(r.pass).toBe(true);
	});

	it('rejects a claim below min_claim_lamports', () => {
		const r = scoreClaim(claim({ lamports: ONE_SOL }), { min_claim_lamports: '1500000000' });
		expect(r.pass).toBe(false);
		expect(r.reasons).toContain('claim_below_min');
	});

	it('rejects a claim above max_claim_lamports', () => {
		const r = scoreClaim(claim({ lamports: 5 * ONE_SOL }), { max_claim_lamports: '3000000000' });
		expect(r.pass).toBe(false);
		expect(r.reasons).toContain('claim_above_max');
	});

	it('passes a claim inside [min,max]', () => {
		const r = scoreClaim(claim({ lamports: 2 * ONE_SOL }), {
			min_claim_lamports: '1000000000',
			max_claim_lamports: '3000000000',
		});
		expect(r.pass).toBe(true);
		expect(r.reasons.some((x) => x.startsWith('first_claim_sol:'))).toBe(true);
	});

	it('treats min exactly equal to the claim as a pass (inclusive floor)', () => {
		const r = scoreClaim(claim({ lamports: ONE_SOL }), { min_claim_lamports: '1000000000' });
		expect(r.pass).toBe(true);
	});

	it('handles a missing/zero lamports amount without throwing', () => {
		const r = scoreClaim(claim({ lamports: 0 }), { min_claim_lamports: '1' });
		expect(r.pass).toBe(false);
		expect(r.reasons).toContain('claim_below_min');
	});

	it('ignores numeric column values coming back from postgres as decimals', () => {
		// numeric(40,0) can arrive as a string; bigOrNull must tolerate it.
		const r = scoreClaim(claim({ lamports: 2 * ONE_SOL }), { min_claim_lamports: '1000000000.0' });
		expect(r.pass).toBe(true);
	});
});

describe('scoreClaim: github first-claim arm (claim_source = github)', () => {
	const gh = (overrides = {}) => claim({
		source: 'github_fee_claim',
		githubUserId: '1234',
		attribution: { label: 'fee_history_attributed' },
		held: false,
		...overrides,
	});
	const strat = { claim_source: 'github', claim_exclude_github_ids: ['22895867'] };

	it('passes a proven, unheld GitHub claim', () => {
		const r = scoreClaim(gh(), strat);
		expect(r.pass).toBe(true);
		expect(r.reasons).toContain('attribution:fee_history_attributed');
	});

	it('rejects an ordinary wallet claim', () => {
		const r = scoreClaim(claim(), strat);
		expect(r).toEqual({ pass: false, reasons: ['not_github_claim'] });
	});

	it('rejects a claim held as suspected impersonation', () => {
		expect(scoreClaim(gh({ held: true }), strat).reasons).toEqual(['github_claim_held']);
	});

	it.each(['identity_mismatch', 'unresolved_pooled', 'unverified', 'verified_creator_wallet', undefined])(
		'rejects attribution %s (does not prove the coin pays that GitHub account)',
		(label) => {
			const r = scoreClaim(gh({ attribution: label ? { label } : undefined }), strat);
			expect(r.pass).toBe(false);
			expect(r.reasons[0]).toMatch(/^github_unproven:/);
		},
	);

	it.each(['transaction_attributed', 'verified_repository'])('accepts attribution %s', (label) => {
		expect(scoreClaim(gh({ attribution: { label } }), strat).pass).toBe(true);
	});

	it("never buys on an excluded GitHub account (the owner's own)", () => {
		expect(scoreClaim(gh({ githubUserId: '22895867' }), strat).reasons).toEqual(['github_excluded']);
	});

	it('still applies the claim-size floor', () => {
		const r = scoreClaim(gh({ lamports: ONE_SOL }), { ...strat, min_claim_lamports: '1500000000' });
		expect(r.reasons).toEqual(['claim_below_min']);
	});

	it('leaves arms without claim_source unchanged (GitHub claims still count)', () => {
		expect(scoreClaim(gh({ attribution: { label: 'unverified' } }), {}).pass).toBe(true);
	});
});
