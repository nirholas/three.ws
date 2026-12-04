#!/usr/bin/env node
// Install the pinned third-party Claude Code skills listed in
// scripts/third-party-skills.json into ~/.claude/skills, so every Claude Code
// session on this machine sees them: three.ws work, Evolve, and every
// fleet-evolve session across the public repos.
//
//   node scripts/install-third-party-skills.mjs                  install or update to the pinned commits
//   node scripts/install-third-party-skills.mjs --check          exit 1 when an installed skill drifts
//   node scripts/install-third-party-skills.mjs --dest <dir> --dry-run
//
// Each skill is fetched at its exact commit (content-addressed, so a moved
// branch or a re-tagged release cannot change what lands), written to a temp
// dir and swapped into place. A `.third-party.json` marker records where it
// came from. The installer only replaces or prunes directories that carry its
// own marker, so a skill you wrote by hand under ~/.claude/skills is never
// touched. Eval suites, bundled tests and agent manifests for other runtimes
// are left out: a session needs the instructions and the scripts they run.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARKER = '.third-party.json';
const here = dirname(fileURLToPath(import.meta.url));
export const MANIFEST_PATH = join(here, 'third-party-skills.json');

const SKIPPED_DIRS = new Set(['agents', 'assets', 'evals', 'evals-extra', 'tests', '__pycache__']);
const SKIPPED_FILE = /(^|\/)(test_[^/]*\.py|[^/]*\.(test|spec)\.[cm]?[jt]s|\.DS_Store)$/;
const LICENSE_FILE = /^(LICEN[CS]E|COPYING)(\.(md|txt))?$/i;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;

/** Throws on the first entry that could not be installed safely. */
export function validateManifest(manifest) {
	if (!manifest || !Array.isArray(manifest.skills) || manifest.skills.length === 0) {
		throw new Error('third-party-skills.json: "skills" must be a non-empty array');
	}
	const seen = new Set();
	for (const s of manifest.skills) {
		const where = `third-party-skills.json: ${JSON.stringify(s?.name ?? s)}`;
		if (!NAME.test(s?.name ?? '')) throw new Error(`${where}: name must be lowercase letters, digits and hyphens`);
		if (seen.has(s.name)) throw new Error(`${where}: duplicate name`);
		seen.add(s.name);
		if (!REPO.test(s.repo ?? '')) throw new Error(`${where}: repo must be owner/name`);
		if (!COMMIT.test(s.commit ?? '')) throw new Error(`${where}: commit must be a full 40-character SHA`);
		const parts = String(s.path ?? '').split('/');
		if (s.path !== '.' && (!s.path || parts.some((p) => p === '' || p === '.' || p === '..'))) {
			throw new Error(`${where}: path must be a plain relative directory, or "." for a skill at the repo root`);
		}
		if (!s.license) throw new Error(`${where}: license is required`);
	}
	return manifest.skills;
}

/**
 * From a git tree listing, the files to install for one skill and the path
 * each lands at inside the skill directory. A skill at the repo root (path
 * ".") leaves out dot-directories and dotfiles, which hold the repo's own
 * CI, issue templates and plugin manifests rather than the skill.
 */
export function selectFiles(tree, skillPath) {
	const atRoot = skillPath === '.';
	const prefix = atRoot ? '' : `${skillPath}/`;
	const out = [];
	for (const entry of tree) {
		if (entry.type !== 'blob' || !entry.path.startsWith(prefix)) continue;
		const rel = entry.path.slice(prefix.length);
		const segments = rel.split('/');
		if (segments.some((p) => p === '' || p === '.' || p === '..')) continue;
		if (atRoot && segments.some((p) => p.startsWith('.'))) continue;
		if (segments.slice(0, -1).some((d) => SKIPPED_DIRS.has(d))) continue;
		if (SKIPPED_FILE.test(rel)) continue;
		out.push({ src: entry.path, rel });
	}
	if (!out.some((f) => f.rel === 'SKILL.md')) throw new Error(`${skillPath}: no SKILL.md at that path`);
	return out;
}

/** The repo-root license file, for skills that do not ship their own. */
export function rootLicense(tree) {
	return tree.find((e) => e.type === 'blob' && !e.path.includes('/') && LICENSE_FILE.test(e.path))?.path ?? null;
}

/**
 * What to do, given the manifest and what is installed. `installed` maps a
 * directory name to its parsed marker, or to null for a directory without one.
 */
export function plan(skills, installed) {
	const install = [];
	const current = [];
	const blocked = [];
	for (const s of skills) {
		if (!installed.has(s.name)) install.push(s);
		else if (installed.get(s.name) === null) blocked.push(s);
		else {
			const m = installed.get(s.name);
			if (m.repo === s.repo && m.commit === s.commit && m.path === s.path) current.push(s);
			else install.push(s);
		}
	}
	const wanted = new Set(skills.map((s) => s.name));
	const prune = [...installed].filter(([name, m]) => m !== null && !wanted.has(name)).map(([name]) => name);
	return { install, current, blocked, prune };
}

function readInstalled(dest) {
	const installed = new Map();
	if (!existsSync(dest)) return installed;
	for (const d of readdirSync(dest, { withFileTypes: true })) {
		if (!d.isDirectory() || d.name.startsWith('.')) continue;
		const markerPath = join(dest, d.name, MARKER);
		if (!existsSync(markerPath)) {
			installed.set(d.name, null);
			continue;
		}
		try {
			installed.set(d.name, JSON.parse(readFileSync(markerPath, 'utf8')));
		} catch {
			installed.set(d.name, { repo: null, commit: null, path: null });
		}
	}
	return installed;
}

function githubToken() {
	if (process.env.GITHUB_TOKEN || process.env.GH_TOKEN) return process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
	try {
		return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() || null;
	} catch {
		return null;
	}
}

async function fetchOk(url, headers, what) {
	let lastErr;
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
			if (res.ok) return res;
			lastErr = new Error(`${what}: HTTP ${res.status} from ${url}`);
			if (res.status < 500 && res.status !== 429) break;
		} catch (err) {
			lastErr = new Error(`${what}: ${err.message} (${url})`);
		}
		await new Promise((r) => setTimeout(r, attempt * 1000));
	}
	throw lastErr;
}

async function installAll(toInstall, dest) {
	const token = githubToken();
	const apiHeaders = { accept: 'application/vnd.github+json', 'user-agent': 'three-ws-skill-installer' };
	if (token) apiHeaders.authorization = `Bearer ${token}`;
	const trees = new Map();
	const treeFor = async (repo, commit) => {
		const key = `${repo}@${commit}`;
		if (!trees.has(key)) {
			const res = await fetchOk(`https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`, apiHeaders, `${repo} tree`);
			const body = await res.json();
			if (body.truncated) throw new Error(`${repo}: tree listing truncated by GitHub`);
			trees.set(key, body.tree);
		}
		return trees.get(key);
	};

	mkdirSync(dest, { recursive: true });
	for (const s of toInstall) {
		const tree = await treeFor(s.repo, s.commit);
		const files = selectFiles(tree, s.path);
		const license = files.some((f) => !f.rel.includes('/') && LICENSE_FILE.test(f.rel)) ? null : rootLicense(tree);
		const staging = join(dest, `.${s.name}.installing`);
		rmSync(staging, { recursive: true, force: true });
		const raw = (p) => `https://raw.githubusercontent.com/${s.repo}/${s.commit}/${p.split('/').map(encodeURIComponent).join('/')}`;
		const jobs = files.map((f) => ({ url: raw(f.src), to: f.rel }));
		if (license) jobs.push({ url: raw(license), to: 'LICENSE.upstream' });
		for (let i = 0; i < jobs.length; i += 8) {
			await Promise.all(
				jobs.slice(i, i + 8).map(async (j) => {
					const target = resolve(staging, j.to);
					if (!target.startsWith(staging + sep)) throw new Error(`${s.name}: refusing to write outside the skill dir: ${j.to}`);
					const res = await fetchOk(j.url, { 'user-agent': 'three-ws-skill-installer' }, s.name);
					mkdirSync(dirname(target), { recursive: true });
					writeFileSync(target, Buffer.from(await res.arrayBuffer()));
				}),
			);
		}
		writeFileSync(
			join(staging, MARKER),
			`${JSON.stringify({ repo: s.repo, commit: s.commit, path: s.path, license: s.license, source: `https://github.com/${s.repo}/tree/${s.commit}${s.path === '.' ? '' : `/${s.path}`}`, files: jobs.length, installedBy: 'three.ws scripts/install-third-party-skills.mjs' }, null, '\t')}\n`,
		);
		const final = join(dest, s.name);
		rmSync(final, { recursive: true, force: true });
		renameSync(staging, final);
		console.log(`installed ${s.name}  ${s.repo}@${s.commit.slice(0, 7)}  (${jobs.length} files)`);
	}
}

async function main(argv) {
	const args = new Set(argv.filter((a) => a.startsWith('--')));
	const destIdx = argv.indexOf('--dest');
	const dest = resolve(destIdx >= 0 ? argv[destIdx + 1] : join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills'));
	const skills = validateManifest(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')));
	const p = plan(skills, readInstalled(dest));

	for (const s of p.blocked) {
		console.warn(`skip ${s.name}: ${join(dest, s.name)} exists and was not installed by this script. Rename it to let the pinned skill install.`);
	}

	if (args.has('--check')) {
		const drift = [...p.install.map((s) => `missing or outdated: ${s.name}`), ...p.prune.map((n) => `no longer in the manifest: ${n}`)];
		if (drift.length) {
			console.error(`${drift.join('\n')}\nRun: node scripts/install-third-party-skills.mjs`);
			process.exit(1);
		}
		console.log(`${p.current.length} third-party skills installed at their pinned commits in ${dest}`);
		return;
	}

	if (args.has('--dry-run')) {
		console.log(JSON.stringify({ dest, install: p.install.map((s) => s.name), current: p.current.map((s) => s.name), prune: p.prune, blocked: p.blocked.map((s) => s.name) }, null, 2));
		return;
	}

	await installAll(p.install, dest);
	for (const name of p.prune) {
		rmSync(join(dest, name), { recursive: true, force: true });
		console.log(`removed ${name} (dropped from the manifest)`);
	}
	console.log(`${p.install.length} installed, ${p.current.length} already current, ${p.prune.length} removed, ${p.blocked.length} skipped. Skills dir: ${dest}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main(process.argv.slice(2)).catch((err) => {
		console.error(`install-third-party-skills: ${err.message}`);
		process.exit(1);
	});
}
