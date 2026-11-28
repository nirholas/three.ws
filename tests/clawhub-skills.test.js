// integrations/clawhub/three-ws/skills is the copy published to ClawHub, the
// OpenClaw skill registry. ClawHub's security analysis flags a skill whose
// instructions use an env var or binary its frontmatter does not declare, and
// the registry rejects per-skill license terms (everything there is MIT-0).
// These tests pin both, plus the catalog rules a publish would otherwise only
// discover at the registry.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { describe, it, expect } from 'vitest';
import YAML from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PKG = join(ROOT, 'integrations/clawhub/three-ws');
const SKILLS = join(PKG, 'skills');
const SOURCE = join(ROOT, 'public/skills/3d-studio');
const read = (p) => readFileSync(p, 'utf8');
const catalog = JSON.parse(read(join(PKG, 'clawhub.json')));

const names = readdirSync(SKILLS, { withFileTypes: true })
	.filter((d) => d.isDirectory())
	.map((d) => d.name)
	.sort();

function parse(name) {
	const text = read(join(SKILLS, name, 'SKILL.md'));
	const m = text.match(/^---\n([\s\S]*?)\n---\n/);
	return { fm: YAML.parse(m[1]), text, body: text.slice(m[0].length) };
}

function allMarkdown(name) {
	return readdirSync(join(SKILLS, name))
		.filter((f) => f.endsWith('.md'))
		.map((f) => read(join(SKILLS, name, f)))
		.join('\n');
}

describe('ClawHub skills package', () => {
	it('publishes exactly the skills in the portable 3D pack', () => {
		const source = readdirSync(SOURCE, { withFileTypes: true })
			.filter((d) => d.isDirectory() && existsSync(join(SOURCE, d.name, 'SKILL.md')))
			.map((d) => d.name)
			.sort();
		expect(names).toEqual(source);
		expect(Object.keys(catalog.skills).sort()).toEqual(names);
	});

	it('matches its generator byte for byte', () => {
		const out = execFileSync('node', [join(ROOT, 'scripts/build-clawhub-skills.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8' });
		expect(out).toMatch(/matches/);
	});

	for (const name of names) {
		describe(name, () => {
			const { fm, body } = parse(name);
			const md = allMarkdown(name);
			const openclaw = fm.metadata?.openclaw;

			it('keeps the portable name and description', () => {
				expect(fm.name).toBe(name);
				expect(fm.description.length).toBeGreaterThan(40);
			});

			it('carries no license line, since ClawHub forces MIT-0', () => {
				expect(fm.license).toBeUndefined();
			});

			it('declares every env var and binary its instructions use', () => {
				expect(openclaw.homepage).toBe('https://three.ws');
				const usesKey = md.includes('$THREE_WS_API_KEY');
				const usesCurl = /```(?:bash|sh|shell)\n[\s\S]*?(^|\s)curl\s[\s\S]*?```/m.test(md);
				expect(openclaw.requires?.env || []).toEqual(usesKey ? ['THREE_WS_API_KEY'] : []);
				expect(openclaw.requires?.bins || []).toEqual(usesCurl ? ['curl'] : []);
				if (usesKey) {
					expect(openclaw.primaryEnv).toBe('THREE_WS_API_KEY');
					expect(openclaw.envVars).toEqual([expect.objectContaining({ name: 'THREE_WS_API_KEY', required: true })]);
				} else {
					expect(openclaw.primaryEnv).toBeUndefined();
				}
			});

			it('leads with a setup section that links signup', () => {
				const firstH2 = body.match(/^## .*/m)?.[0];
				expect(firstH2).toBe('## Setup');
				expect(body).toContain('https://three.ws');
				if (openclaw.primaryEnv) {
					expect(body).toContain(catalog.signupUrl);
					expect(body).toContain(catalog.apiKeyUrl);
					expect(body).toContain(`"${name}": { apiKey:`);
				}
			});

			it('uses valid ClawHub catalog metadata', () => {
				const entry = catalog.skills[name];
				expect(entry.displayName).toMatch(/^three\.ws /);
				expect(entry.categories.length).toBeGreaterThan(0);
				expect(entry.categories.length).toBeLessThanOrEqual(3);
				expect(entry.topics.length).toBeLessThanOrEqual(5);
			});
		});
	}
});
