#!/usr/bin/env node
// Publish the three.ws 3D skills to ClawHub, the OpenClaw skill registry.
//
//   npm run clawhub:publish                    # dry run: what each publish would send
//   npm run clawhub:publish -- --live          # publish (owner-approved, gate 2)
//   npm run clawhub:publish -- --check         # read-only: what ClawHub serves now
//   npm run clawhub:publish -- --live --only generate-3d-model
//
// One-time sign-in on the publishing machine: `npx clawhub@0.27.0 login`
// (GitHub device flow). Set CLAWHUB_OWNER to publish under an org handle instead
// of the signed-in user.
//
// Each skill is published from integrations/clawhub/three-ws/skills/<name> with
// GitHub provenance (repo, commit, path), so a ClawHub page links back to the
// exact source. That only resolves when the commit is on GitHub, so a live
// publish refuses unless HEAD is already contained in threews/main and the
// generated tree is committed and in sync.
//
// Categories and topics are sent only on a skill's FIRST publish. ClawHub keeps
// stored values when the flags are omitted, and passing them forces a new patch
// version even when the files did not change, so resending them on every run
// would mint a version per run.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIR = join(ROOT, 'integrations', 'clawhub', 'three-ws');
const SKILLS_DIR = join(PACKAGE_DIR, 'skills');
const CLI = ['-y', 'clawhub@0.27.0'];
const SITE = 'https://clawhub.ai';

const args = process.argv.slice(2);
const live = args.includes('--live');
const checkOnly = args.includes('--check');
const onlyIdx = args.indexOf('--only');
const only = onlyIdx === -1 ? null : new Set(args[onlyIdx + 1]?.split(',').filter(Boolean));
const owner = process.env.CLAWHUB_OWNER || '';

const catalog = JSON.parse(readFileSync(join(PACKAGE_DIR, 'clawhub.json'), 'utf8'));
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();

function clawhub(cliArgs, { capture = true } = {}) {
	const res = spawnSync('npx', [...CLI, '--no-input', ...cliArgs], {
		cwd: ROOT,
		encoding: 'utf8',
		stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
	});
	return { ok: res.status === 0, out: `${res.stdout || ''}${res.stderr || ''}`.trim() };
}

/** The published record for a slug, or null when ClawHub has none. */
function inspect(slug) {
	const ref = owner ? `@${owner}/${slug}` : slug;
	const res = clawhub(['inspect', ref, '--json']);
	if (!res.ok) {
		if (/not found|unavailable/i.test(res.out)) return null;
		throw new Error(`clawhub inspect ${ref} failed: ${res.out}`);
	}
	return JSON.parse(res.out.slice(res.out.indexOf('{')));
}

const names = readdirSync(SKILLS_DIR, { withFileTypes: true })
	.filter((d) => d.isDirectory())
	.map((d) => d.name)
	.filter((n) => !only || only.has(n))
	.sort();
if (!names.length) {
	console.error(only ? `no generated skill matches --only ${[...only].join(',')}` : `no skills in ${relative(ROOT, SKILLS_DIR)}`);
	process.exit(1);
}

if (checkOnly) {
	let missing = 0;
	for (const name of names) {
		const rec = inspect(name);
		if (!rec) {
			missing++;
			console.log(`  MISSING  ${name}`);
			continue;
		}
		const version = rec.latestVersion?.version || rec.skill?.latestVersion?.version || rec.version || '?';
		const handle = rec.owner?.handle || rec.skill?.owner?.handle || owner || '?';
		console.log(`  live     ${name.padEnd(24)} v${version}  ${SITE}/${handle}/skills/${name}`);
	}
	process.exit(missing ? 1 : 0);
}

// The generated tree must match its source, or we would publish stale text.
const sync = spawnSync('node', [join(ROOT, 'scripts', 'build-clawhub-skills.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' });
if (sync.status !== 0) process.exit(1);

const commit = git('rev-parse', 'HEAD');
if (live) {
	const dirty = git('status', '--porcelain', '--', relative(ROOT, PACKAGE_DIR));
	if (dirty) {
		console.error(`refusing to publish: ${relative(ROOT, PACKAGE_DIR)} has uncommitted changes, so the provenance commit would not match the files:\n${dirty}`);
		process.exit(1);
	}
	const onRemote = git('branch', '-r', '--contains', commit).split('\n').map((s) => s.trim());
	if (!onRemote.includes('threews/main')) {
		console.error(`refusing to publish: ${commit.slice(0, 9)} is not on threews/main, so ClawHub's source link would 404. Push first (git push threews main).`);
		process.exit(1);
	}
	const who = clawhub(['whoami']);
	if (!who.ok) {
		console.error(`not signed in to ClawHub. Run once: npx ${CLI.slice(1).join(' ')} login\n${who.out}`);
		process.exit(1);
	}
	console.log(`signed in: ${who.out.split('\n').pop()}`);
}

let failed = 0;
for (const name of names) {
	const meta = catalog.skills[name];
	const existing = inspect(name);
	const sourcePath = relative(ROOT, join(SKILLS_DIR, name));
	const cmd = [
		'skill', 'publish', sourcePath,
		'--slug', name,
		'--name', meta.displayName,
		'--source-repo', catalog.sourceRepo,
		'--source-commit', commit,
		'--source-ref', 'main',
		'--source-path', sourcePath,
		'--changelog', `Synced from ${catalog.sourceRepo}@${commit.slice(0, 9)}`,
	];
	if (owner) cmd.push('--owner', owner);
	if (!existing) cmd.push('--categories', meta.categories.join(','), '--topics', meta.topics.join(','));
	if (!live) cmd.push('--dry-run');

	console.log(`\n${live ? 'PUBLISH' : 'dry run'}  ${name}${existing ? '  (update)' : '  (first publish)'}`);
	const res = clawhub(cmd);
	console.log(res.out.split('\n').map((l) => `  ${l}`).join('\n'));
	if (!res.ok) failed++;
}

if (failed) {
	console.error(`\n${failed} of ${names.length} skill(s) failed`);
	process.exit(1);
}
console.log(live
	? `\npublished ${names.length} skill(s). ClawHub keeps each release pending until its security scan passes; confirm with: npm run clawhub:publish -- --check`
	: `\ndry run OK for ${names.length} skill(s). Publish with: npm run clawhub:publish -- --live`);
