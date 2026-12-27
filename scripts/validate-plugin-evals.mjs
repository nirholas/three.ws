#!/usr/bin/env node
// Validates the eval cases a three.ws plugin ships in evals/: prompts that should
// invoke the plugin (hero-workflows.json) and near misses that must not
// (non-invocation.json). The layout follows the evals in fal-ai-community's
// fal-grok-plugin (MIT); the cases themselves are written for three.ws.
//
// Checks, per plugin directory:
//   - both files exist, parse, and are non-empty arrays;
//   - every case has a unique snake_case id (unique across both files) and a
//     prompt, and no prompt appears in both files;
//   - a hero case has a non-empty expected_tool_path and required_behavior, and
//     an optional expected_skills list;
//   - a negative case has non-empty expected_behavior and grading_criteria, and
//     names no tool path or skill;
//   - every tool a hero case names is one the plugin's server serves, read from
//     the README's "What the agent gets" table (generated from the 3D suite's
//     own registry by npm run build:plugin-tools, so it is the served list);
//   - every skill a hero case names is bundled in the plugin's skills/ folder;
//   - every bundled skill is exercised by at least one hero case, so a new skill
//     cannot ship without an eval.
//
// Usage: node scripts/validate-plugin-evals.mjs [plugin dir ...] [--json]
// With no dir, checks integrations/cursor/three-ws and integrations/grok/three-ws.
// Exits 1 when any error is found.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DEFAULT_PLUGINS = Object.freeze(['integrations/cursor/three-ws', 'integrations/grok/three-ws']);
const ID = /^[a-z0-9]+(_[a-z0-9]+)*$/;

/** Tool names in a README's "What the agent gets" table (same parser as scripts/lib/plugin-mcp.mjs). */
export function readmeTools(markdown) {
	const section = markdown.split(/^## What the agent gets$/m)[1]?.split(/^## /m)[0] || '';
	const names = new Set();
	for (const line of section.split('\n')) {
		const cell = line.match(/^\|([^|]+)\|/)?.[1];
		if (cell) for (const m of cell.matchAll(/`([a-z][a-z0-9_]*)`/g)) names.add(m[1]);
	}
	return names;
}

const isStringList = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.trim().length > 0);

/**
 * Checks one plugin's eval cases against its tools and skills.
 * @param {{ hero: unknown, negative: unknown, tools: Set<string>, skills: Set<string> }} input
 * @returns {string[]} problems, empty when valid
 */
export function checkEvals({ hero, negative, tools, skills }) {
	const errors = [];
	const ids = new Set();
	const prompts = new Map();
	const used = new Set();
	const files = [
		['hero-workflows.json', hero, true],
		['non-invocation.json', negative, false],
	];
	for (const [file, cases, positive] of files) {
		if (!Array.isArray(cases) || !cases.length) {
			errors.push(`${file}: must be a non-empty array of cases`);
			continue;
		}
		cases.forEach((c, i) => {
			const where = `${file}[${i}]${c?.id ? ` ${c.id}` : ''}`;
			if (!c || typeof c !== 'object' || Array.isArray(c)) return errors.push(`${where}: a case must be an object`);
			if (typeof c.id !== 'string' || !ID.test(c.id)) errors.push(`${where}: id must be snake_case`);
			else if (ids.has(c.id)) errors.push(`${where}: duplicate id`);
			else ids.add(c.id);
			if (typeof c.prompt !== 'string' || c.prompt.trim().length < 10) errors.push(`${where}: prompt must be a string of at least 10 characters`);
			else {
				const key = c.prompt.trim().toLowerCase();
				if (prompts.has(key) && prompts.get(key) !== positive) errors.push(`${where}: the same prompt is both a hero and a negative case`);
				prompts.set(key, positive);
			}
			if (positive) {
				if (!isStringList(c.expected_tool_path)) errors.push(`${where}: expected_tool_path must be a non-empty list of tool names`);
				else for (const t of c.expected_tool_path) if (!tools.has(t)) errors.push(`${where}: tool ${t} is not served by this plugin's server`);
				if (!isStringList(c.required_behavior)) errors.push(`${where}: required_behavior must be a non-empty list`);
				if (c.expected_skills !== undefined) {
					if (!isStringList(c.expected_skills)) errors.push(`${where}: expected_skills must be a non-empty list when present`);
					else
						for (const s of c.expected_skills) {
							if (!skills.has(s)) errors.push(`${where}: skill ${s} is not bundled in this plugin`);
							used.add(s);
						}
				}
			} else {
				if (!isStringList(c.expected_behavior)) errors.push(`${where}: expected_behavior must be a non-empty list`);
				if (!isStringList(c.grading_criteria)) errors.push(`${where}: grading_criteria must be a non-empty list`);
				if (c.expected_tool_path !== undefined || c.expected_skills !== undefined) errors.push(`${where}: a negative case names no tools or skills`);
			}
		});
	}
	for (const s of [...skills].sort()) if (!used.has(s)) errors.push(`skill ${s} is bundled but no hero case exercises it`);
	return errors;
}

/** Reads and checks one plugin directory. */
export function validatePluginEvals(dir) {
	const abs = resolve(ROOT, dir);
	const evals = join(abs, 'evals');
	const read = (f) => {
		const p = join(evals, f);
		if (!existsSync(p)) return { error: `evals/${f} is missing` };
		try {
			return { value: JSON.parse(readFileSync(p, 'utf8')) };
		} catch (err) {
			return { error: `evals/${f}: invalid JSON (${err.message})` };
		}
	};
	const hero = read('hero-workflows.json');
	const negative = read('non-invocation.json');
	const pre = [hero.error, negative.error].filter(Boolean);
	if (pre.length) return pre;
	const readme = join(abs, 'README.md');
	const tools = existsSync(readme) ? readmeTools(readFileSync(readme, 'utf8')) : new Set();
	if (!tools.size) return ['README.md has no "What the agent gets" tool table to check tool names against'];
	const skillsDir = join(abs, 'skills');
	const skills = new Set(existsSync(skillsDir) ? readdirSync(skillsDir).filter((d) => existsSync(join(skillsDir, d, 'SKILL.md'))) : []);
	return checkEvals({ hero: hero.value, negative: negative.value, tools, skills });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const dirs = args.filter((a) => !a.startsWith('--'));
	const results = (dirs.length ? dirs : DEFAULT_PLUGINS).map((d) => ({ dir: relative(ROOT, resolve(ROOT, d)) || d, errors: validatePluginEvals(d) }));
	if (args.includes('--json')) console.log(JSON.stringify(results, null, 2));
	else
		for (const r of results) {
			console.log(`${r.errors.length ? 'FAIL' : 'ok  '}  ${r.dir}`);
			for (const e of r.errors) console.log(`        ${e}`);
		}
	process.exitCode = results.some((r) => r.errors.length) ? 1 : 0;
}
