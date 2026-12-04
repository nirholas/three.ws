import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DENY_RULES } from '../scripts/evolve.mjs';
import { BRANCH, FLEET_DENY, PASSES, passFor, pickNext, selectRepos, sessionPrompt } from '../scripts/fleet-evolve.mjs';
import { MANIFEST_PATH } from '../scripts/install-third-party-skills.mjs';

const repos = [
	{ name: 'alpha', stars: 500 },
	{ name: 'beta', stars: 90 },
	{ name: 'gamma', stars: 10 },
];

describe('fleet-evolve selectRepos', () => {
	const all = [
		{ name: 'gamma', stargazerCount: 10, diskUsage: 40, description: null },
		{ name: 'record-only', stargazerCount: 9000, diskUsage: 0, description: 'no code' },
		{ name: 'alpha', stargazerCount: 500, diskUsage: 900, description: 'a' },
		{ name: 'three.ws', stargazerCount: 289, diskUsage: 2000, description: 'home' },
		{ name: 'beta', stargazerCount: 90, diskUsage: 12, description: 'b' },
	];

	it('orders by stars, drops empty repos and the skip list, and caps at top', () => {
		const picked = selectRepos(all, { top: 2, skip: ['three.ws'] });
		expect(picked.map((r) => r.name)).toEqual(['alpha', 'beta']);
		expect(picked[0]).toEqual({ name: 'alpha', stars: 500, description: 'a' });
	});

	it('an explicit list overrides top and matches names without regard to case', () => {
		const picked = selectRepos(all, { top: 1, skip: ['three.ws'], only: ['GAMMA', 'beta'] });
		expect(picked.map((r) => r.name)).toEqual(['beta', 'gamma']);
	});

	it('never returns a repo with no description as undefined text', () => {
		expect(selectRepos(all, { top: 9 }).find((r) => r.name === 'gamma').description).toBe('');
	});
});

describe('fleet-evolve pickNext', () => {
	it('starts with the most starred repo', () => {
		expect(pickNext(repos, {}, new Map()).name).toBe('alpha');
	});

	it('gives every repo a pass before any repo gets a second one', () => {
		expect(pickNext(repos, { done: { alpha: 1 } }, new Map()).name).toBe('beta');
		expect(pickNext(repos, { done: { alpha: 1, beta: 1, gamma: 1 } }, new Map()).name).toBe('alpha');
	});

	it('never runs two sessions in one clone', () => {
		expect(pickNext(repos, {}, new Map([['alpha', 1]])).name).toBe('beta');
		expect(pickNext(repos, {}, new Map(repos.map((r) => [r.name, 1])))).toBeNull();
	});

	it('parks a repo that keeps failing instead of burning the window on it', () => {
		expect(pickNext(repos, { fails: { alpha: 3 } }, new Map(), 3).name).toBe('beta');
		expect(pickNext(repos, { fails: { alpha: 2 } }, new Map(), 3).name).toBe('alpha');
	});
});

describe('fleet-evolve passes and guard rails', () => {
	it('cycles through every lens in order, then starts over', () => {
		const keys = PASSES.map((p) => p.key);
		expect(keys).toEqual(['triage', 'harden', 'innovate', 'polish']);
		expect([0, 1, 2, 3, 4].map((n) => passFor(n).key)).toEqual([...keys, 'triage']);
	});

	it('names only skills the pinned manifest installs, and every manifest skill serves some pass', () => {
		const pinned = new Set(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')).skills.map((s) => s.name));
		const used = new Set(PASSES.flatMap((p) => p.skills));
		for (const name of used) expect(pinned.has(name), `${name} is not in third-party-skills.json`).toBe(true);
		for (const name of pinned) {
			if (name === 'skill-scanner') continue; // for vetting new skills, not for a repo pass
			expect(used.has(name), `${name} is pinned but no pass uses it`).toBe(true);
		}
	});

	it('tells each session which skills fit its pass', () => {
		const prompt = sessionPrompt({ name: 'alpha', stars: 5, description: 'a' }, passFor(1));
		expect(prompt).toContain('This session\'s pass: harden.');
		expect(prompt).toContain('find-bugs, differential-review, sharp-edges');
		expect(prompt).toContain('Skill tool');
	});

	it('denies every way of writing to GitHub or a registry, on top of the evolve rules', () => {
		expect(DENY_RULES).toContain('Bash(git push:*)');
		for (const rule of [
			'Bash(gh pr create:*)',
			'Bash(gh pr merge:*)',
			'Bash(gh issue comment:*)',
			'Bash(gh release:*)',
			'Bash(gh api*--method*)',
			'Bash(npm publish:*)',
		]) {
			expect(FLEET_DENY).toContain(rule);
		}
	});

	it('keeps work on a branch that is not a default branch', () => {
		expect(BRANCH).toBe('fleet/work');
	});
});
