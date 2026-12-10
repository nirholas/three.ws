// scripts/export-standalone-repos.mjs (the legacy package exporter) once chose
// its own repository names: "three-ws-<dir>" or a hardcoded name in
// data/standalone-repos.json. data/standalone-mirrors.json already named a
// different repository for the same packages, so a publish created a second
// public repo for one npm package (walk-sdk went to three-ws-walk-sdk while
// 3d-avatar-companion was its mirror, and about thirty more like it). These
// tests hold the exporter to the manifest: a package the manifest mirrors is
// exported under the manifest's repo name, and never under a name the manifest
// gives to another path. A repo the manifest assigns to another exporter is
// that exporter's to push (sync mirrors are replaced whole on every push, so an
// overlay commit from here would be lost and would overwrite their settings).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agentsMd, citation, llmsTxt, meta, resolveTargets } from '../scripts/export-standalone-repos.mjs';

const mirrors = JSON.parse(readFileSync(new URL('../data/standalone-mirrors.json', import.meta.url), 'utf8')).mirrors;
const outbound = mirrors.filter((m) => m.direction === 'out' && m.repo);
const repoForPath = new Map();
for (const m of outbound) repoForPath.set(m.path, [...(repoForPath.get(m.path) || []), m.repo]);
const pathForRepo = new Map(mirrors.filter((m) => m.repo).map((m) => [m.repo, m.path]));

describe('export-standalone-repos target names', () => {
	const targets = resolveTargets();

	it('exports a mirrored package under the repo the manifest names for it', () => {
		const wrong = targets
			.filter((t) => repoForPath.get(t.source)?.length === 1 && repoForPath.get(t.source)[0] !== t.repo)
			.map((t) => `${t.source}: ${t.repo} (manifest: ${repoForPath.get(t.source)[0]})`);
		expect(wrong).toEqual([]);
	});

	it('never takes a repo name the manifest gives to a different path', () => {
		const stolen = targets
			.filter((t) => pathForRepo.has(t.repo) && pathForRepo.get(t.repo) !== t.source)
			.map((t) => `${t.repo}: exporter ${t.source}, manifest ${pathForRepo.get(t.repo)}`);
		expect(stolen).toEqual([]);
	});

	it('gives every target its own repo', () => {
		const seen = new Map();
		for (const t of targets) seen.set(t.repo, [...(seen.get(t.repo) || []), t.source]);
		expect([...seen].filter(([, sources]) => sources.length > 1)).toEqual([]);
	});

	it('publishes nothing to a repo another exporter owns, or to one the manifest does not list', () => {
		const exporterFor = new Map(outbound.map((m) => [m.path, m.exporter]));
		const loose = targets
			.filter((t) => !t.hold && exporterFor.get(t.source) !== 'standalone-repos')
			.map((t) => `${t.source} -> ${t.repo} (${exporterFor.get(t.source) ?? 'not in the manifest'})`);
		expect(loose).toEqual([]);
		const owned = targets.find((t) => t.source === 'walk-sdk');
		expect(owned.hold).toMatch(/sync-standalone-repos\.mjs/);
	});

	it('walk-sdk goes to 3d-avatar-companion, not a second repo', () => {
		expect(targets.find((t) => t.source === 'walk-sdk')?.repo).toBe('3d-avatar-companion');
	});
});

describe('export-standalone-repos generated files', () => {
	// agent-guards: its package.json description carries an em-dash and its
	// engines field asks for Node ^22.20.0 || >=24.5.0.
	const target = resolveTargets().find((t) => t.source === 'packages/agent-guards');
	const m = meta(target);
	const files = { 'AGENTS.md': agentsMd(m, target), 'llms.txt': llmsTxt(m, target), 'CITATION.cff': citation(m) };

	it('never copies an em-dash or en-dash out of package.json', () => {
		expect(m.pkg.description).toMatch(/[\u2013\u2014]/);
		for (const [name, text] of Object.entries(files)) expect(text, name).not.toMatch(/[\u2013\u2014]/);
	});

	it('states the Node versions package.json requires, not a hardcoded one', () => {
		expect(files['AGENTS.md']).toContain(`Node ${m.pkg.engines.node}`);
		expect(files['AGENTS.md']).not.toContain('Node 20 or newer');
	});

	it('states the license package.json declares and invents none when it is missing', () => {
		expect(files['llms.txt']).toContain(`License: ${m.pkg.license}`);
		const bare = { ...m, pkg: { ...m.pkg, license: undefined } };
		expect(llmsTxt(bare, target)).not.toContain('Apache-2.0');
		expect(citation(bare)).not.toContain('license:');
	});
});
