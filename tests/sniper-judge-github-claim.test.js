import { describe, it, expect } from 'vitest';
import { githubClaimHeader } from '../workers/agent-sniper/llm-judge.js';

describe('githubClaimHeader', () => {
	it('states the first-claim event with the dev and attribution facts', () => {
		const h = githubClaimHeader({
			login: 'octodev', user_id: '42', account_age_days: 900, public_repos: 31, followers: 12,
			claimed_sol: 1.23456, attribution: 'fee_history_attributed', attribution_headline: 'Paid by this coin',
		});
		expect(h).toMatch(/FIRST time/);
		expect(h).toContain('github_login: octodev');
		expect(h).toContain('github_account_age_days: 900');
		expect(h).toContain('first_claim_sol: 1.2346');
		expect(h).toContain('attribution: fee_history_attributed (Paid by this coin)');
		expect(h.trim().endsWith('Coin:')).toBe(true);
	});

	it('omits facts it does not have instead of guessing', () => {
		const h = githubClaimHeader({ user_id: '42', attribution: 'verified_repository' });
		expect(h).toContain('github_login: unknown');
		expect(h).not.toMatch(/account_age|public_repos|followers|first_claim_sol/);
	});
});
