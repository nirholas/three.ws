import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { MANIFEST_PATH, plan, rootLicense, selectFiles, validateManifest } from '../scripts/install-third-party-skills.mjs';

const entry = (over = {}) => ({
	name: 'find-bugs',
	repo: 'getsentry/skills',
	commit: 'a582c51ee29d0f35e6ac321340796f77d43da733',
	path: 'skills/find-bugs',
	license: 'Apache-2.0',
	...over,
});

describe('third-party skills manifest', () => {
	it('the committed manifest is valid and pins every skill to a full commit', () => {
		const skills = validateManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')));
		expect(skills.length).toBeGreaterThan(10);
		for (const s of skills) expect(s.commit).toMatch(/^[0-9a-f]{40}$/);
	});

	it('leaves out skills that stop to ask a human, which would stall unattended sessions', () => {
		const names = validateManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))).map((s) => s.name);
		for (const interactive of ['semgrep', 'brainstorming', 'grill-me', 'grilling']) expect(names).not.toContain(interactive);
	});

	it('rejects branch names, traversal paths, unsafe names and duplicates', () => {
		expect(() => validateManifest({ skills: [entry({ commit: 'main' })] })).toThrow(/40-character SHA/);
		expect(() => validateManifest({ skills: [entry({ path: 'skills/../../etc' })] })).toThrow(/plain relative/);
		expect(() => validateManifest({ skills: [entry({ path: '/abs' })] })).toThrow(/plain relative/);
		expect(() => validateManifest({ skills: [entry({ name: '../x' })] })).toThrow(/lowercase/);
		expect(() => validateManifest({ skills: [entry(), entry()] })).toThrow(/duplicate/);
		expect(() => validateManifest({ skills: [entry({ license: '' })] })).toThrow(/license/);
		expect(() => validateManifest({ skills: [] })).toThrow(/non-empty/);
	});

	it('accepts "." for a skill at the repo root, and nothing else made of dots', () => {
		expect(validateManifest({ skills: [entry({ path: '.' })] })[0].path).toBe('.');
		for (const path of ['', './skills/x', 'skills/.', '..']) {
			expect(() => validateManifest({ skills: [entry({ path })] }), path).toThrow(/plain relative/);
		}
	});
});

describe('selectFiles', () => {
	const tree = [
		{ type: 'blob', path: 'plugins/x/skills/x/SKILL.md' },
		{ type: 'blob', path: 'plugins/x/skills/x/references/a.md' },
		{ type: 'blob', path: 'plugins/x/skills/x/scripts/run.py' },
		{ type: 'blob', path: 'plugins/x/skills/x/scripts/test_run.py' },
		{ type: 'blob', path: 'plugins/x/skills/x/agents/openai.yaml' },
		{ type: 'blob', path: 'plugins/x/skills/x/assets/mark.svg' },
		{ type: 'blob', path: 'plugins/x/skills/x/evals/case.md' },
		{ type: 'blob', path: 'plugins/x/skills/x/lib/util.test.js' },
		{ type: 'tree', path: 'plugins/x/skills/x/references' },
		{ type: 'blob', path: 'plugins/x/skills/xy/SKILL.md' },
		{ type: 'blob', path: 'plugins/x/README.md' },
	];

	it('keeps the instructions and scripts, and drops evals, tests, other-runtime manifests and sibling dirs', () => {
		expect(selectFiles(tree, 'plugins/x/skills/x').map((f) => f.rel)).toEqual(['SKILL.md', 'references/a.md', 'scripts/run.py']);
	});

	it('maps each file to its path inside the skill dir', () => {
		expect(selectFiles(tree, 'plugins/x/skills/x')[1]).toEqual({ src: 'plugins/x/skills/x/references/a.md', rel: 'references/a.md' });
	});

	it('refuses a path with no SKILL.md, so a moved skill fails loudly instead of installing junk', () => {
		expect(() => selectFiles(tree, 'plugins/x')).toThrow(/no SKILL.md/);
	});

	it('installs a repo-root skill without the repo\'s dot-directories, dotfiles or other-runtime manifests', () => {
		const root = [
			{ type: 'blob', path: 'SKILL.md' },
			{ type: 'blob', path: 'LICENSE' },
			{ type: 'blob', path: 'README.md' },
			{ type: 'blob', path: 'scripts/check.py' },
			{ type: 'blob', path: '.github/workflows/validate.yml' },
			{ type: 'blob', path: '.claude-plugin/plugin.json' },
			{ type: 'blob', path: '.gitignore' },
			{ type: 'blob', path: 'agents/openai.yaml' },
		];
		expect(selectFiles(root, '.').map((f) => f.rel)).toEqual(['SKILL.md', 'LICENSE', 'README.md', 'scripts/check.py']);
		expect(selectFiles(root, '.')[0]).toEqual({ src: 'SKILL.md', rel: 'SKILL.md' });
	});

	it('never emits a path that climbs out of the skill dir', () => {
		const evil = [{ type: 'blob', path: 's/SKILL.md' }, { type: 'blob', path: 's/../../etc/passwd' }];
		expect(selectFiles(evil, 's').map((f) => f.rel)).toEqual(['SKILL.md']);
	});
});

describe('rootLicense', () => {
	it('finds the repo-root license and ignores nested ones', () => {
		expect(rootLicense([{ type: 'blob', path: 'plugins/a/LICENSE' }, { type: 'blob', path: 'LICENSE.md' }])).toBe('LICENSE.md');
		expect(rootLicense([{ type: 'blob', path: 'README.md' }])).toBeNull();
	});
});

describe('plan', () => {
	const a = entry({ name: 'a' });
	const b = entry({ name: 'b' });

	it('installs missing skills and skips ones already at the pinned commit', () => {
		const installed = new Map([['a', { repo: a.repo, commit: a.commit, path: a.path }]]);
		const p = plan([a, b], installed);
		expect(p.current.map((s) => s.name)).toEqual(['a']);
		expect(p.install.map((s) => s.name)).toEqual(['b']);
	});

	it('reinstalls a skill whose pinned commit changed', () => {
		const installed = new Map([['a', { repo: a.repo, commit: '0'.repeat(40), path: a.path }]]);
		expect(plan([a], installed).install.map((s) => s.name)).toEqual(['a']);
	});

	it('never overwrites or prunes a directory it did not install', () => {
		const installed = new Map([
			['a', null],
			['mine', null],
			['dropped', { repo: 'x/y', commit: '1'.repeat(40), path: 'p' }],
		]);
		const p = plan([a], installed);
		expect(p.blocked.map((s) => s.name)).toEqual(['a']);
		expect(p.install).toEqual([]);
		expect(p.prune).toEqual(['dropped']);
	});
});
