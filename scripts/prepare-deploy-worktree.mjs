#!/usr/bin/env node
// prepare-deploy-worktree.mjs: stage a clean deploy worktree, correctly, in one command.
//
// This is the missing half of the worktree lifecycle. clean-deploy-worktrees.mjs
// reclaims deploy trees after the fact; nothing created them, so every deploy
// re-ran the runbook's five-command ritual by hand. That ritual has three ways
// to go wrong, and each one fails minutes later somewhere that does not name the
// real cause:
//
//   1. `cp -al` of an artifact that does not exist in the source tree. Both
//      nested dependency trees are gitignored, so a machine that has never run
//      a deploy has no chat/node_modules and no character-studio/build. The
//      copy dies with "No such file or directory", and an agent who continues
//      anyway hits the failures in (2).
//   2. Skipping a nested artifact. Missing chat/node_modules fails the chat
//      build with "Cannot find package '@sveltejs/vite-plugin-svelte'"; missing
//      character-studio/build makes ensure:avatar-studio run the real
//      avatar-studio vite build, which gets OOM-killed (exit 144) on a box
//      already hosting concurrent agent builds. Both land several minutes in.
//   3. `cp -al` across a filesystem boundary. Hardlinks cannot span devices, so
//      a worktree staged on another filesystem than the repo silently falls
//      back to nothing at all: cp exits non-zero and the tree is left half-staged.
//
// This script closes all three: it BUILDS a missing artifact instead of failing
// on it, stages every one of them, and verifies the hardlink target shares a
// device with the source before it starts.
//
//   node scripts/prepare-deploy-worktree.mjs            plan only, writes nothing
//   node scripts/prepare-deploy-worktree.mjs --apply    stage the worktree
//   node scripts/prepare-deploy-worktree.mjs --apply --path ../.deploy-wt-2
//   node scripts/prepare-deploy-worktree.mjs --apply --ref threews/main
//
// --ref (default HEAD) stages any commit without moving the shared checkout.
// That checkout is where every concurrent session keeps its uncommitted work,
// so it can sit hundreds of commits behind the tip and be unable to
// fast-forward (2026-11-27: 226 behind threews/main, every dirty file
// overlapping an upstream change). Staging HEAD there would have shipped the
// stale commit and missed every fix after it. The plan warns whenever the
// staged commit is behind threews/main as of the last fetch.
//
// node_modules is hardlinked only when the shared tree matches the lockfile of
// the commit being staged (the same comparison audit:deploy makes). When it
// does not, a hardlinked tree is a guaranteed audit:deploy refusal minutes
// later, and npm ci cannot repair it in place because it writes through the
// links into the shared tree. So the staged tree gets its own `npm ci` instead,
// which costs a full install but ships exactly the locked versions.
//
// --path (default .deploy-wt beside the repo, so /workspaces/.deploy-wt in the
// codespace) lets concurrent agents stage their own
// tree instead of colliding on the shared default. --force replaces an existing
// tree at that path, but only when clean-deploy-worktrees.mjs would have judged
// it reclaimable, so a tree holding uncommitted work is never destroyed.

import { execFileSync } from 'node:child_process';
import { existsSync, statSync, statfsSync, copyFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { dirtyCount } from './clean-deploy-worktrees.mjs';
import { findLockDrift } from './audit-deploy-artifacts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const TARGET = (() => {
	const i = process.argv.indexOf('--path');
	const raw = i === -1 ? path.join(path.dirname(ROOT), '.deploy-wt') : process.argv[i + 1];
	if (!raw || raw.startsWith('--')) fail('--path needs a directory argument');
	return path.resolve(raw);
})();
const REF = (() => {
	const i = process.argv.indexOf('--ref');
	if (i === -1) return 'HEAD';
	const raw = process.argv[i + 1];
	if (!raw || raw.startsWith('--')) fail('--ref needs a commit argument, e.g. --ref threews/main');
	return raw;
})();

/** The project production serves from (moved back from project three-ws on 2026-12-07, when that project's trial billing ended). */
const LIVE_PROJECT = 'aerial-vehicle-466722-p5';

/**
 * The artifacts `build:gcp` needs that git does not carry. Order matters only
 * for readability; each is independent.
 *
 * `build` is how we regenerate the artifact when the source tree lacks it, run
 * from ROOT. A null build means the artifact cannot be regenerated cheaply and
 * its absence is a hard stop.
 */
export const ARTIFACTS = [
	{
		rel: 'node_modules',
		build: null,
		missingHint: 'run `npm install` in the main worktree first',
		why: 'every step of build:gcp',
	},
	{
		rel: 'chat/node_modules',
		build: ['npm', ['run', 'deps:chat']],
		why: "build:chat, which otherwise fails with \"Cannot find package '@sveltejs/vite-plugin-svelte'\"",
	},
	{
		rel: 'character-studio/build',
		build: ['npm', ['run', 'build:avatar-studio']],
		why: 'ensure:avatar-studio, which otherwise runs the real build and gets OOM-killed (exit 144)',
	},
	{
		// Not in the runbook's list, but staging it means a worktree whose
		// character-studio/build is ever invalidated can rebuild in place
		// instead of dying on a missing dependency tree.
		rel: 'character-studio/node_modules',
		build: null,
		optional: true,
		why: 'an in-worktree avatar-studio rebuild',
	},
	{
		// The workspace symlink node_modules/@three-ws/agent-payments resolves to
		// ../../agent-payments-sdk, whose package.json main/module/exports all
		// point into dist/. dist/ is gitignored, so a fresh worktree carries the
		// package source with no entry behind it, and every importer dies with
		// "Failed to resolve entry for package @three-ws/agent-payments" rather
		// than naming the artifact that is actually missing.
		rel: 'agent-payments-sdk/dist',
		build: ['npm', ['run', 'build', '--prefix', 'agent-payments-sdk']],
		why: 'anything importing @three-ws/agent-payments, which otherwise fails to resolve its entry',
	},
	{
		rel: 'agent-payments-sdk/node_modules',
		build: null,
		optional: true,
		why: 'an in-worktree agent-payments-sdk rebuild',
	},
	// The four below are not inputs to build:gcp, which is green without them.
	// They are what lets a deploy worktree run the repository's own gate and test
	// suite, which is the only way to verify the exact commit being shipped
	// rather than the shared tree with every concurrent session's work in it.
	// Without them a full vitest run from a worktree reports eighteen failures
	// that are all missing files, and `npm run gate` cannot pass at all, which
	// reads as a broken commit and is why the pre-ship verification kept being
	// taken in the dirty main tree instead.
	{
		// tour-sdk pins its own esbuild (0.27.7 against the root's 0.28.1) and the
		// committed public/tour-builder/tour.global.js is that version's output.
		// Built with the root's esbuild the helper prelude differs, so
		// audit:tour-global reports the bundle stale over a toolchain version
		// nobody changed, and the gate can never go green in a fresh worktree.
		rel: 'tour-sdk/node_modules',
		build: null,
		optional: true,
		why: 'audit:tour-global, which rebuilds the bundle with the esbuild tour-sdk pins',
	},
	{
		// Same shape as agent-payments-sdk/dist: gitignored, so the package source
		// arrives with nothing behind its entry and tour-sdk's importers die on
		// "Failed to resolve entry for package @three-ws/walk".
		rel: 'walk-sdk/dist',
		build: ['npm', ['run', 'build', '--prefix', 'walk-sdk']],
		optional: true,
		why: "tour-sdk's suites, which import @three-ws/walk",
	},
	{
		rel: 'multiplayer/node_modules',
		build: null,
		optional: true,
		why: 'the multiplayer server-boot suite, which joins a real colyseus room',
	},
	{
		// Gitignored GLB fixtures, ~113 MB, hardlinked so they cost nothing.
		rel: 'animation-sources',
		build: null,
		optional: true,
		why: 'the glb-diff and model-diff suites, whose fixtures are gitignored',
	},
];

/**
 * Every workspace dependency tree npm nests instead of hoisting, read from the
 * root lockfile so a new workspace can never drift out of this list. npm nests
 * a dep when the workspace's range conflicts with the root's, so without its
 * own copy staged Node resolves the hoisted one: packages/skill-import wants
 * js-yaml 5, finds the root's js-yaml 3, and check:api-imports died on "does
 * not provide an export named 'load'" for a commit that was fine (2026-10-30).
 *
 * @param {{packages: Record<string, unknown>}} lock parsed package-lock.json
 * @returns {string[]} worktree-relative node_modules paths
 */
export function nestedWorkspaceTrees(lock) {
	const trees = new Set();
	for (const key of Object.keys(lock.packages)) {
		if (!key || key.startsWith('node_modules/') || !key.includes('/node_modules/')) continue;
		trees.add(`${key.split('/node_modules/')[0]}/node_modules`);
	}
	return [...trees].sort();
}

for (const rel of nestedWorkspaceTrees(JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')))) {
	if (ARTIFACTS.some((a) => a.rel === rel)) continue;
	// Optional because a source tree that never installed the workspace has
	// nothing to stage; check:api-imports names the module if that matters.
	ARTIFACTS.push({ rel, build: null, optional: true, why: `${rel.split('/node_modules')[0]}'s own pinned dependencies` });
}

/**
 * How to hardlink one artifact into the staged tree.
 *
 * An artifact is not always all-or-nothing in git. `animation-sources` holds
 * tracked .fbx sources next to gitignored .glb fixtures, so `git worktree add`
 * creates the directory with only the tracked half in it. Treating a
 * destination that merely EXISTS as already staged then drops every file this
 * entry was added for, and the suite fails on 25 missing fixtures that read as
 * a broken commit rather than an unstaged tree. So an existing destination is
 * merged into instead of skipped: `--update=none` hardlinks what checkout could
 * not produce and leaves every file the worktree already owns exactly as it is,
 * which matters because a hardlinked tracked file would make an edit in the
 * deploy tree rewrite the source tree too.
 *
 * @param {string} src absolute path in the source tree
 * @param {string} dest absolute path in the staged tree
 * @param {boolean} destExists does dest already exist (git checked part of it out)
 * @returns {string[]} argv for `cp`
 */
export function cpArgsFor(src, dest, destExists) {
	return destExists ? ['-al', '--update=none', `${src}/.`, `${dest}/`] : ['-al', src, dest];
}

/**
 * The source tree is shared and live: a test run in it creates and deletes
 * temp files under node_modules (e.g. .vitest-cache/.tmp-*) while `cp -al`
 * walks it, and cp exits non-zero for a file that vanished between readdir and
 * link even though every other file was linked. That is not a staging failure.
 * Returns the vanished paths when EVERY stderr line is such a file and none of
 * them exists any more; null for anything else, which must still fail.
 *
 * @param {string} stderr cp's stderr
 * @param {(p: string) => boolean} exists presence oracle (existsSync)
 * @returns {string[] | null}
 */
export function vanishedDuringCopy(stderr, exists) {
	const lines = String(stderr || '')
		.split('\n')
		.map((l) => l.trim())
		.filter(Boolean);
	if (!lines.length) return null;
	const vanished = [];
	for (const line of lines) {
		const m = /^cp: cannot stat '(.+)': No such file or directory$/.exec(line);
		if (!m || exists(m[1])) return null;
		vanished.push(m[1]);
	}
	return vanished;
}

/** Env files copied (never hardlinked: a deploy tree must not share their inode). */
const ENV_FILES = ['.env', '.env.local'];

/**
 * Decide what to do with each artifact, given only a presence oracle. Pure, so
 * the rule that a missing REQUIRED artifact is built rather than skipped can be
 * pinned by tests without staging a real worktree.
 *
 * `npmInstalls` names the trees a fresh `npm ci` in the staged tree will
 * produce (see nodeModulesStrategy). Those are never hardlinked, whether or not
 * the source tree has them.
 *
 * @param {(rel: string) => boolean} present does this artifact exist in the source tree
 * @param {typeof ARTIFACTS} artifacts
 * @param {Set<string>} [npmInstalls] trees npm ci produces in the staged tree
 * @returns {{rel:string, action:'stage'|'build'|'skip'|'blocked'|'install'}[]}
 */
export function planArtifacts(present, artifacts = ARTIFACTS, npmInstalls = new Set()) {
	return artifacts.map((a) => {
		if (npmInstalls.has(a.rel)) return { ...a, action: 'install' };
		if (present(a.rel)) return { ...a, action: 'stage' };
		if (a.optional) return { ...a, action: 'skip' };
		return { ...a, action: a.build ? 'build' : 'blocked' };
	});
}

/**
 * Hardlink the shared node_modules, or install fresh in the staged tree.
 *
 * @param {{path:string, locked:string, installed:string|null}[]} drift findLockDrift output for the staged commit's lockfile
 * @returns {{mode:'hardlink'} | {mode:'install', count:number, reason:string}}
 */
export function nodeModulesStrategy(drift) {
	if (!drift.length) return { mode: 'hardlink' };
	const shown = drift.slice(0, 3).map((d) => `${d.path} locked ${d.locked}, ${d.installed === null ? 'not installed' : `installed ${d.installed}`}`);
	const more = drift.length > shown.length ? `, and ${drift.length - shown.length} more` : '';
	return { mode: 'install', count: drift.length, reason: `${shown.join('; ')}${more}` };
}

/** Free space a fresh install needs: the root tree is about 5.5 GB, plus npm's extraction headroom. */
export const INSTALL_FREE_FLOOR = 8 * 1024 ** 3;

/**
 * Refuse a fresh install the disk cannot hold. The disk is shared with every
 * concurrent session, so an install that dies at 100% takes their builds down too.
 *
 * @param {number} freeBytes bytes available to this user on the target filesystem
 * @returns {string|null} the refusal, or null when there is room
 */
export function installRoomError(freeBytes) {
	if (freeBytes >= INSTALL_FREE_FLOOR) return null;
	const gib = (n) => `${(n / 1024 ** 3).toFixed(1)} GiB`;
	return `a fresh npm ci needs about ${gib(INSTALL_FREE_FLOOR)} and the target filesystem has ${gib(freeBytes)} free. Make room first (npm run clean:worktrees -- --apply reclaims idle deploy trees), then re-run.`;
}

/**
 * The warning printed when the staged commit lacks commits the upstream has.
 * Not a refusal: shipping an older commit on purpose (a rollback build) is legitimate.
 *
 * @param {string} sha staged commit
 * @param {number} behind commits on the upstream that the staged commit lacks
 * @param {string} [upstream]
 * @returns {string|null}
 */
export function behindWarning(sha, behind, upstream = 'threews/main') {
	if (!behind) return null;
	return `${sha.slice(0, 9)} is ${behind} commit(s) behind ${upstream} as of the last fetch, so none of their fixes would ship. To ship the tip: git fetch threews, then re-run with --ref ${upstream}.`;
}

/**
 * What to run once the tree is staged. Always the gated npm script, never a bare
 * `gcloud builds submit`, which skips db:check, audit:deploy and check:api-imports.
 *
 * @param {string} target staged tree
 * @param {Record<string, string|undefined>} env
 * @returns {string[]}
 */
export function nextSteps(target, env = process.env) {
	const project = env.GCP_PROJECT || LIVE_PROJECT;
	if (project === LIVE_PROJECT) {
		return [`  cd ${target} && npm run deploy:gcp:full`, '  (build:gcp, every submit gate, the build, cron sync, CDN purge, then smoke:prod)'];
	}
	const vars = [
		`GCP_PROJECT=${project}`,
		env.GCP_BUILD_MACHINE_TYPE ? `GCP_BUILD_MACHINE_TYPE=${env.GCP_BUILD_MACHINE_TYPE}` : null,
		env.GCP_BUILD_TIMEOUT ? `GCP_BUILD_TIMEOUT=${env.GCP_BUILD_TIMEOUT}` : null,
	]
		.filter(Boolean)
		.join(' ');
	return [
		`  cd ${target} && npm run build:gcp && ${vars} npm run deploy:gcp:submit`,
		`  (submit only: deploy:gcp would also sync every cron into ${project}, and crons move there only at cutover; see docs/ops/gcp-project-migration.md)`,
	];
}

function fail(message) {
	console.error(`[prep:worktree] ${message}`);
	process.exit(1);
}

function git(args, cwd = ROOT, timeoutMs = 600_000) {
	// The lockfile alone is several MB, past execFileSync's 1 MB default buffer.
	return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Same-device check. `cp -al` cannot cross a filesystem boundary. */
function sameDevice(a, b) {
	try {
		return statSync(a).dev === statSync(b).dev;
	} catch {
		return false;
	}
}

function run() {
	const mainTop = path.resolve(git(['rev-parse', '--show-toplevel']).trim());
	if (mainTop !== ROOT) fail(`run this from the main worktree (${ROOT}), not ${mainTop}`);
	if (TARGET === ROOT) fail('--path must not be the main worktree');

	let head = '';
	try {
		head = git(['rev-parse', '--verify', '--quiet', `${REF}^{commit}`]).trim();
	} catch {
		head = '';
	}
	if (!head) fail(`--ref ${REF} is not a commit in this repository. If it names a remote branch, run \`git fetch threews\` first.`);
	console.log(`[prep:worktree] target ${TARGET}`);
	console.log(`[prep:worktree] source ${ROOT} at ${head.slice(0, 9)}${REF === 'HEAD' ? '' : ` (--ref ${REF})`}`);

	let behind = 0;
	try {
		behind = Number(git(['rev-list', '--count', `${head}..refs/remotes/threews/main`]).trim()) || 0;
	} catch {
		// No threews/main remote-tracking ref on this machine, so there is nothing to compare against.
		behind = 0;
	}
	const warning = behindWarning(head, behind);
	if (warning) console.log(`[prep:worktree] WARNING: ${warning}`);

	let lock;
	try {
		lock = JSON.parse(git(['show', `${head}:package-lock.json`]));
	} catch (err) {
		fail(`cannot read package-lock.json at ${head.slice(0, 9)} (${String(err.message).slice(0, 120)})`);
	}
	const strategy = nodeModulesStrategy(existsSync(path.join(ROOT, 'node_modules')) ? findLockDrift({ lock, root: ROOT }) : [{ path: 'node_modules', locked: 'the whole tree', installed: null }]);
	const npmInstalls = strategy.mode === 'install' ? new Set(['node_modules', ...nestedWorkspaceTrees(lock)]) : new Set();
	if (strategy.mode === 'install') {
		console.log(`[prep:worktree] the shared node_modules differs from package-lock.json at ${head.slice(0, 9)} in ${strategy.count} package(s): ${strategy.reason}`);
		console.log('[prep:worktree] so the staged tree gets its own `npm ci` (a full install, several GB) instead of a hardlinked copy that audit:deploy would refuse');
	}

	// Hardlinks are the whole point: a full copy of node_modules is several GB
	// per tree and is what filled the disk in the first place.
	const parent = path.dirname(TARGET);
	if (!existsSync(parent)) fail(`parent directory ${parent} does not exist`);
	if (!sameDevice(ROOT, parent)) {
		fail(`${parent} is on a different filesystem than ${ROOT}, so cp -al cannot hardlink into it. Pick a --path under the same mount.`);
	}

	if (strategy.mode === 'install') {
		const { bavail, bsize } = statfsSync(parent);
		const room = installRoomError(bavail * bsize);
		if (room && APPLY) fail(room);
		if (room) console.log(`[prep:worktree] WARNING: --apply will refuse: ${room}`);
	}

	const existing = existsSync(TARGET);
	if (existing && !FORCE) {
		fail(`${TARGET} already exists. Another agent may be building there. Pass --force to replace it, or --path to stage your own.`);
	}
	if (existing && FORCE) {
		// Reuse the reclaimability rule rather than inventing a second one:
		// uncommitted work is the one thing here that cannot be regenerated.
		let dirty = 0;
		try {
			dirty = dirtyCount(git(['status', '--porcelain'], TARGET, 180_000));
		} catch (err) {
			fail(`cannot read git status in ${TARGET} (${String(err.message).slice(0, 80)}), refusing to replace it`);
		}
		if (dirty > 0) fail(`${TARGET} holds ${dirty} uncommitted file(s). Refusing to replace it even with --force.`);
	}

	// Plan the artifact work before touching anything, so plan mode is honest.
	const plan = planArtifacts((rel) => existsSync(path.join(ROOT, rel)), ARTIFACTS, npmInstalls).map((p) => ({ ...p, src: path.join(ROOT, p.rel) }));
	for (const p of plan.filter((x) => x.action === 'blocked')) {
		fail(`${p.rel} is missing from ${ROOT} and cannot be regenerated here: ${p.missingHint}`);
	}

	console.log('');
	for (const p of plan) {
		const verb = { stage: 'STAGE', build: 'BUILD', skip: 'SKIP', install: 'INSTALL' }[p.action].padEnd(8);
		const note = {
			build: ' (missing, will be generated first)',
			skip: ' (absent and optional)',
			install: ' (npm ci in the staged tree, not hardlinked)',
		}[p.action] || '';
		console.log(`  ${verb}${p.rel}${note}\n          needed by ${p.why}`);
	}

	const envPlan = ENV_FILES.map((f) => ({ file: f, present: existsSync(path.join(ROOT, f)) }));
	console.log('');
	for (const e of envPlan) {
		console.log(`  ${(e.present ? 'COPY' : 'ABSENT').padEnd(6)} ${e.file}${e.present ? '' : ' (not on this machine; build:gcp does not need it, deploy:gcp does)'}`);
	}

	if (!APPLY) {
		console.log('\nPlan only. Re-run with --apply to stage the worktree.');
		process.exit(0);
	}

	// Build the missing artifacts in the SOURCE tree, not the new one. They are
	// gitignored, so building them here also makes every later deploy fast.
	for (const p of plan.filter((x) => x.action === 'build')) {
		console.log(`\n[prep:worktree] building ${p.rel} in ${ROOT} (this is the slow part, and it happens once)`);
		const [cmd, args] = p.build;
		execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit', timeout: 1_800_000 });
		if (!existsSync(p.src)) fail(`${p.rel} still missing after \`${cmd} ${args.join(' ')}\``);
	}

	if (existing && FORCE) {
		console.log(`\n[prep:worktree] removing the existing clean tree at ${TARGET}`);
		git(['worktree', 'remove', '--force', TARGET]);
	}

	console.log(`\n[prep:worktree] git worktree add --detach ${TARGET} ${head.slice(0, 9)}`);
	execFileSync('git', ['worktree', 'add', '--detach', TARGET, head], { cwd: ROOT, stdio: 'inherit', timeout: 900_000 });

	// npm ci runs BEFORE any hardlinking: the postinstall builds dist trees such
	// as agent-payments-sdk/dist, and it must write into fresh files rather than
	// through a hardlink into the shared tree. The merge copy below then adds only
	// what the install did not produce.
	if (strategy.mode === 'install') {
		console.log(`\n[prep:worktree] npm ci in ${TARGET} (the locked versions at ${head.slice(0, 9)}; the shared tree is not touched)`);
		execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: TARGET, stdio: 'inherit', timeout: 1_800_000 });
	}

	for (const p of plan) {
		if (p.action === 'skip' || p.action === 'install') continue;
		const dest = path.join(TARGET, p.rel);
		const merging = existsSync(dest);
		try {
			execFileSync('cp', cpArgsFor(p.src, dest, merging), { cwd: ROOT, timeout: 900_000, stdio: ['ignore', 'pipe', 'pipe'] });
		} catch (err) {
			const vanished = vanishedDuringCopy(err.stderr, existsSync);
			if (!vanished) throw err;
			console.log(`[prep:worktree] ${vanished.length} file(s) in ${p.rel} were deleted by a live process mid-copy and were skipped (e.g. ${path.relative(ROOT, vanished[0])})`);
		}
		console.log(`[prep:worktree] hardlinked ${merging ? `the untracked half of ${p.rel}` : p.rel}`);
	}

	for (const e of envPlan) {
		if (!e.present) continue;
		copyFileSync(path.join(ROOT, e.file), path.join(TARGET, e.file));
		console.log(`[prep:worktree] copied ${e.file}`);
	}

	// Prove the tree is actually usable rather than asserting it.
	const missing = ARTIFACTS.filter((a) => !a.optional).filter((a) => !existsSync(path.join(TARGET, a.rel)));
	if (missing.length) fail(`staged tree is incomplete, missing: ${missing.map((m) => m.rel).join(', ')}`);
	if (!existsSync(path.join(TARGET, 'character-studio/build/index.html'))) {
		fail('character-studio/build/index.html is absent in the staged tree, so ensure:avatar-studio would rebuild and risk exit 144');
	}

	console.log(`\n[prep:worktree] ready at ${TARGET}`);
	console.log('Next:');
	for (const line of nextSteps(TARGET)) console.log(line);
	console.log(`\nWhen the deploy lands: git worktree remove --force ${TARGET}`);
	console.log('(or leave it for `npm run clean:worktrees -- --apply` once it is idle past the age floor)');
}

// Importing this file must not stage anything; only a direct invocation acts.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	run();
}
