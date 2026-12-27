// scripts/build-standalone-skill-repos.mjs cuts the public Claude skill repos
// (github.com/nirholas/three-ws-3d-skills and its siblings) out of .agents/skills.
// These tests run the real builder into a temp directory and check that:
//   - the listing text never contradicts the skills it ships (the published 3D
//     repo once said "no account, no key" after its skills started requiring a
//     free account to make a model);
//   - description, topics and version fit GitHub's and Claude Code's limits;
//   - every repo ships AGENTS.md, SECURITY.md and llms.txt, and the README FAQ links resolve;
//   - the skills are byte-identical to the canonical folders.

import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { collectSkills } from '../scripts/build-skills-pack.mjs';
import { REPO_SPECS, buildSkillRepo, repoSettingsCommand } from '../scripts/build-standalone-skill-repos.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TMP = mkdtempSync(join(tmpdir(), 'skill-repos-'));
const ALL = collectSkills();
const selected = (spec) => ALL.filter(spec.select).sort((a, b) => a.name.localeCompare(b.name));
const skillMd = (skill) => readFileSync(join(ROOT, skill.path, 'SKILL.md'), 'utf8');
const walk = (dir) =>
	readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)).map((g) => `${f}/${g}`) : [f]));

afterAll(() => rmSync(TMP, { recursive: true, force: true }));

describe.each(REPO_SPECS.map((spec) => [spec.repo, spec]))('%s', (_repo, spec) => {
	const skills = selected(spec);
	const dest = buildSkillRepo({ spec, skills, outRoot: TMP });
	const read = (f) => readFileSync(join(dest, f), 'utf8');

	it('never promises "no account" while a shipped skill needs one to make a model', () => {
		const needsAccount = skills.filter((s) => /needs a free three\.ws account/.test(skillMd(s))).map((s) => s.name);
		if (!needsAccount.length) return;
		for (const text of [spec.description, spec.tagline, spec.lead?.('six') ?? '']) {
			expect(text, `${spec.repo} ships ${needsAccount.join(', ')}`).not.toMatch(/no account|no key|no sign[- ]?up/i);
		}
	});

	it('fits the GitHub and plugin listing limits', () => {
		expect(spec.description.length).toBeLessThanOrEqual(350);
		expect(spec.version ?? '1.0.0').toMatch(/^\d+\.\d+\.\d+$/);
		const topics = spec.topics ?? [];
		expect(topics.length).toBeLessThanOrEqual(20);
		expect(new Set(topics).size).toBe(topics.length);
		for (const t of topics) expect(t).toMatch(/^[a-z0-9][a-z0-9-]{0,49}$/);
	});

	it('writes the same version and description into both manifests', () => {
		const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
		const market = JSON.parse(read('.claude-plugin/marketplace.json'));
		expect(plugin.version).toBe(spec.version ?? '1.0.0');
		expect(market.version).toBe(plugin.version);
		expect(market.plugins[0].version).toBe(plugin.version);
		expect(plugin.description).toBe(spec.description);
		expect(market.plugins[0].homepage).toBe(plugin.homepage);
	});

	it('copies every skill byte for byte', () => {
		for (const skill of skills) {
			const src = join(ROOT, skill.path);
			const files = walk(src).filter((f) => !f.endsWith('.DS_Store'));
			expect(walk(join(dest, 'skills', skill.name)).sort()).toEqual(files.sort());
			for (const f of files) expect(readFileSync(join(dest, 'skills', skill.name, f)).equals(readFileSync(join(src, f))), f).toBe(true);
		}
	});

	it('ships AGENTS.md whose layout table lists exactly what the repo holds', () => {
		const agents = read('AGENTS.md');
		expect(agents).toContain('scripts/build-standalone-skill-repos.mjs');
		expect(agents).toContain(`--only ${spec.repo}`);
		const rows = agents.split('\n').filter((l) => /^\| `[^`]+` \|/.test(l)).map((l) => l.match(/^\| `([^`]+)`/)[1]);
		const expected = [
			...readdirSync(join(dest, '.claude-plugin')).map((f) => `.claude-plugin/${f}`),
			...skills.map((s) => `skills/${s.name}/`),
			...readdirSync(dest).filter((f) => !f.startsWith('.') && f !== 'skills'),
		];
		expect(rows.sort()).toEqual(expected.sort());
	});

	it('ships SECURITY.md with the private reporting channels', () => {
		const security = read('SECURITY.md');
		expect(security).toContain('Report a vulnerability');
		expect(security).toContain('mailto:security@three.ws');
		expect(security).toContain(`\`${spec.plugin}\``);
	});

	it('leaves no dangling README anchor and no banned dash', () => {
		const readme = read('README.md');
		const anchors = new Set(
			readme.split('\n').filter((l) => /^#{2,3} /.test(l)).map((l) => l.replace(/^#+ /, '').toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-')),
		);
		for (const [, a] of readme.matchAll(/\]\(#([^)]+)\)/g)) expect(anchors, a).toContain(a);
		for (const f of ['README.md', 'AGENTS.md', 'SECURITY.md', 'llms.txt']) expect(read(f), f).not.toMatch(/[\u2013\u2014]/);
	});

	it('prints a repo settings command carrying the description, homepage and every topic', () => {
		const cmd = repoSettingsCommand(spec);
		expect(cmd).toContain(`gh repo edit nirholas/${spec.repo}`);
		expect(cmd).toContain(`--homepage ${JSON.parse(read('.claude-plugin/plugin.json')).homepage}`);
		for (const t of spec.topics ?? []) expect(cmd).toContain(`--add-topic ${t}`);
	});
});

describe('three-ws-3d-skills', () => {
	const spec = REPO_SPECS.find((s) => s.repo === 'three-ws-3d-skills');

	it('answers the common questions and says which skills need an account', () => {
		const readme = readFileSync(join(buildSkillRepo({ spec, skills: selected(spec), outRoot: join(TMP, '3d') }), 'README.md'), 'utf8');
		expect(readme).toMatch(new RegExp(`^\\*\\*three\\.ws 3D Skills is a free set of ${selected(spec).length} Agent Skills`, 'm'));
		expect(readme).toContain('## FAQ');
		expect(spec.faq.length).toBeGreaterThanOrEqual(8);
		for (const skill of selected(spec)) expect(spec.setup, skill.name).toContain(`\`${skill.name}\``);
	});
});
