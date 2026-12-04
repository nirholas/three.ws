#!/usr/bin/env node
// fleet-evolve.mjs: spend an idle Claude subscription window improving the
// owner's other public GitHub repos, several at a time, until a deadline.
//
// evolve.mjs works the three.ws queue one session at a time. This runner does
// the same job for every other repo: it lists the account's public repos by
// stars, keeps a dedicated clone of each of the top N, and drives headless
// Claude Code sessions (`claude -p`) through them in parallel. Each repo gets
// one pass at a time, rotating through five lenses (triage, harden, innovate,
// polish, discover), and a notes file outside the clone carries what one pass
// learned to the next.
//
// Nothing leaves the machine. Work is committed on the local branch
// `fleet/work` of each clone; pushing is blocked three ways (the evolve deny
// rules, the evolve push-URL rewrite, and a dead push URL on the clone), and
// every command that writes to GitHub or a package registry is denied.
//
//   node scripts/fleet-evolve.mjs start [--hours 8] [--concurrency 4] [--top 14]
//                                       [--repos a,b,c] [--with-evolve]
//   node scripts/fleet-evolve.mjs status    what ran, what is committed, how to ship it
//   node scripts/fleet-evolve.mjs scale 6   change parallel sessions while it runs
//   node scripts/fleet-evolve.mjs stop      stop the loop and every running session
//
// Docs: docs/ops/fleet-evolve.md

import { execFileSync, spawn } from 'node:child_process';
import {
	appendFileSync,
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	statfsSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DENY_RULES, PUSH_BLOCK_ENV, interpretResult } from './evolve.mjs';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');
const env = (name, fallback) => process.env[name] || fallback;

const CONFIG = {
	home: path.resolve(env('FLEET_HOME', path.join(os.homedir(), '.fleet-evolve'))),
	owner: env('FLEET_OWNER', 'nirholas'),
	model: env('FLEET_MODEL', 'opus'),
	effort: env('FLEET_EFFORT', ''),
	skip: env('FLEET_SKIP', 'three.ws,fresh-start').split(',').filter(Boolean),
	minFreeGb: Number(env('FLEET_MIN_FREE_GB', '3')),
	runTimeoutMin: Number(env('FLEET_RUN_TIMEOUT_MIN', '150')),
	limitBackoffMin: Number(env('FLEET_LIMIT_BACKOFF_MIN', '15')),
	maxFails: Number(env('FLEET_MAX_FAILS', '3')),
};

export const BRANCH = 'fleet/work';

const REPOS_DIR = path.join(CONFIG.home, 'repos');
const NOTES_DIR = path.join(CONFIG.home, 'notes');
const LOG_DIR = path.join(CONFIG.home, 'logs');
const STATE_FILE = path.join(CONFIG.home, 'state.json');
const CONTROL_FILE = path.join(CONFIG.home, 'control.json');
const RUNS_FILE = path.join(CONFIG.home, 'runs.jsonl');
const PID_FILE = path.join(CONFIG.home, 'daemon.pid');
const DAEMON_LOG = path.join(CONFIG.home, 'daemon.log');

/** Writes to GitHub or a registry. Denied on top of the evolve rules. */
export const FLEET_DENY = [
	'Bash(gh pr create:*)',
	'Bash(gh pr merge:*)',
	'Bash(gh pr comment:*)',
	'Bash(gh pr close:*)',
	'Bash(gh pr review:*)',
	'Bash(gh pr edit:*)',
	'Bash(gh pr reopen:*)',
	'Bash(gh issue create:*)',
	'Bash(gh issue comment:*)',
	'Bash(gh issue close:*)',
	'Bash(gh issue edit:*)',
	'Bash(gh issue reopen:*)',
	'Bash(gh issue delete:*)',
	'Bash(gh release:*)',
	'Bash(gh repo edit:*)',
	'Bash(gh repo delete:*)',
	'Bash(gh repo create:*)',
	'Bash(gh repo rename:*)',
	'Bash(gh repo archive:*)',
	'Bash(gh workflow:*)',
	'Bash(gh secret:*)',
	'Bash(gh variable:*)',
	'Bash(gh gist:*)',
	'Bash(gh api*-X*)',
	'Bash(gh api*--method*)',
	'Bash(gh api*-f *)',
	'Bash(gh api*-F *)',
	'Bash(gh api*--field*)',
	'Bash(gh api*--raw-field*)',
	'Bash(gh api*--input*)',
	'Bash(npm publish:*)',
	'Bash(pnpm publish:*)',
	'Bash(yarn publish:*)',
	'Bash(yarn npm publish:*)',
	'Bash(twine upload:*)',
	'Bash(cargo publish:*)',
	'Bash(docker push:*)',
];

/**
 * One lens per pass. A repo cycles through them in order, then starts over.
 * `skills` names the pinned third-party skills (scripts/third-party-skills.json,
 * installed at user level by `node scripts/install-third-party-skills.mjs`) that fit the lens.
 */
export const PASSES = [
	{
		key: 'triage',
		brief: `Clear what users have already told us is wrong. Read every open issue and pull request with gh (read only). For each reported bug: write a test that reproduces it, confirm it fails for the reported reason, fix the root cause, confirm it passes. For each open pull request: check its claims against the code, and where the change is good, apply the equivalent change yourself with a test, crediting the author in the commit body. Then follow the README install and quick-start steps exactly as a new user would, in a clean directory, and fix every step that does not work as written. Write the replies the owner should post on each issue and pull request into the notes file; never post them yourself.`,
		skills: ['systematic-debugging', 'test-driven-development', 'verification-before-completion'],
	},
	{
		key: 'harden',
		brief: `Make what exists dependable. Run the build, the type check, the linter and the full test suite, and fix every failure at its root. Find the code paths users depend on that have no test and cover them with real tests (no mocks of the thing under test). Review the code for security defects (input handling, injection, path traversal, unsafe defaults, secrets in the tree, vulnerable dependencies with a fix available) and fix what you can prove with a test. Handle errors at the network and user-input boundaries so a failure tells the user what went wrong and what to do.`,
		skills: ['find-bugs', 'differential-review', 'sharp-edges', 'supply-chain-risk-auditor', 'property-based-testing', 'solana-vulnerability-scanner', 'supabase-postgres-best-practices', 'security-audit', 'ponytail-audit', 'code-review-and-quality'],
	},
	{
		key: 'innovate',
		brief: `Ship the one feature that would make this repository worth starring again. Study what the project does, who uses it (issues, forks, dependents, the README promise) and what the best comparable projects offer that this one lacks. Choose the single most valuable capability you can finish completely in this session, and build it end to end: real implementation against real APIs, tests, documentation, an example, and a changelog entry when the repository keeps one. Do not pick something an earlier pass already shipped (see the notes file).`,
		skills: ['mcp-builder', 'frontend-design', 'impeccable', 'api-and-interface-design', 'test-driven-development', 'webapp-testing'],
	},
	{
		key: 'polish',
		brief: `Make the first five minutes excellent. Check every claim, command, flag, endpoint and example in the README and docs against the code and fix whichever side is wrong. Run every example. Improve the CLI help, error messages, package metadata (description, keywords, exports, types, engines) and the API surface a developer touches first. Remove dead code, stale files and misleading comments. Leave the repository in a state where a senior engineer reading it cold finds nothing sloppy.`,
		skills: ['web-design-guidelines', 'impeccable', 'accessibility', 'core-web-vitals', 'web-perf', 'documentation-and-adrs', 'humanizer', 'webapp-testing', 'verification-before-completion'],
	},
	{
		key: 'discover',
		brief: `Make the project easy to find and easy to use, for a person searching and for an AI agent choosing a tool. Work on what this repository ships, in two places. First, its website or docs site when the source is in the repository: a robots.txt with one wildcard group that lets search and AI crawlers in and names the sitemap, a sitemap that lists only canonical URLs that exist, a real 404 for unknown paths, one unique title and meta description per page, a self-referencing canonical, Open Graph and Twitter card tags, one H1 and ordered headings, alt text, internal links to every page that matters, the main content present in the HTML without JavaScript, JSON-LD that describes only what the page visibly says (SoftwareApplication or SoftwareSourceCode, Organization, WebSite, BreadcrumbList, and FAQPage only for questions the page shows), and llms.txt plus llms-full.txt served from the site root. Second, the README and the package metadata, which GitHub, npm, PyPI and AI assistants read before anything else: an opening paragraph that says in plain words what the project is, who it is for and what it does; install and quick start near the top; headings phrased the way people ask; an FAQ or comparison table only when every answer and every row is checked against the code; description, keywords, homepage, repository and bugs fields in the package manifest; llms.txt and AGENTS.md that match the code as it is today. Never invent a rating, review, testimonial, download count, benchmark or customer. Never stuff keywords, hide text, or generate thin pages in bulk. The skills' own examples carry placeholder ratings, prices, quotes, statistics and a robots.txt that shuts out AI training crawlers: copy none of them, and let every crawler in unless the repository already states a different policy. Do not run third-party scanners or generators against the site, do not send requests with a crawler's user agent, and do not recommend the paid tools the skills name. Prove the work: build the site, parse every JSON-LD block you touched, check that every sitemap URL and every link you added resolves, and read the rendered page. Write into the notes file what only the owner can do, with the exact command or URL: repository topics, description and homepage, Search Console, Bing Webmaster Tools and Brave submission, and directory listings.`,
		skills: ['seo-audit', 'ai-seo', 'schema', 'verification-before-completion'],
	},
];

export function passFor(doneCount) {
	return PASSES[doneCount % PASSES.length];
}

/**
 * The next repo to work: not running, not parked, fewest finished passes, and
 * under `rounds` passes when a round limit is set. `repos` is in priority
 * order (stars), which breaks ties.
 */
export function pickNext(repos, { done = {}, fails = {} }, running, maxFails = CONFIG.maxFails, rounds = Infinity) {
	let best = null;
	for (const repo of repos) {
		if (running.has(repo.name)) continue;
		if ((fails[repo.name] || 0) >= maxFails) continue;
		if ((done[repo.name] || 0) >= rounds) continue;
		if (!best || (done[repo.name] || 0) < (done[best.name] || 0)) best = repo;
	}
	return best;
}

/**
 * How many sessions the daemon should run right now. The control file wins
 * when it holds a whole number, and 0 is a real answer: it holds new sessions
 * while the running ones finish.
 */
export function wantedConcurrency(control, fallback) {
	const n = control?.concurrency;
	return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/**
 * Where Claude Code keeps one session's scratch files and background-task
 * output: <tmp>/claude-<uid>/<working directory with every non-alphanumeric
 * character turned into a dash>/<session id>. Builds that sessions run there
 * reach a gigabyte or more, and nothing removes them when the session ends.
 */
export function sessionScratch(dir, sessionId, { tmp = os.tmpdir(), uid = process.getuid() } = {}) {
	if (!sessionId || !/^[A-Za-z0-9-]+$/.test(sessionId)) return null;
	return path.join(tmp, `claude-${uid}`, dir.replace(/[^A-Za-z0-9]/g, '-'), sessionId);
}

/** Filter and order the account's repo list into the fleet's work list. */
export function selectRepos(all, { top, skip = [], only = [] }) {
	const wanted = new Set(only.map((n) => n.toLowerCase()));
	const skipped = new Set(skip.map((n) => n.toLowerCase()));
	return all
		.filter((r) => r.diskUsage > 0 && !skipped.has(r.name.toLowerCase()))
		.filter((r) => wanted.size === 0 || wanted.has(r.name.toLowerCase()))
		.sort((a, b) => b.stargazerCount - a.stargazerCount)
		.slice(0, wanted.size ? wanted.size : top)
		.map((r) => ({ name: r.name, stars: r.stargazerCount, description: r.description || '' }));
}

const UNATTENDED = (repo, dir, notes) => `You are the fleet evolve loop: an unattended Claude Code session started by scripts/fleet-evolve.mjs in the three.ws repository. No human is watching and nobody will ever answer a question, so never ask one and never stop to wait for approval. Finish the task.

Where you are: a dedicated clone of github.com/${CONFIG.owner}/${repo.name} at ${dir}, on the local branch \`${BRANCH}\`. Work only inside this directory. Run \`git status\` first: an earlier session may have left uncommitted work, which you finish and commit or discard with a reason. The notes file ${notes} holds what earlier passes did and what they left; read it before you start and append a dated section before you finish (what you shipped, what remains, replies the owner should post, any owner-only action with its exact command).

Nothing leaves this machine. Do not push, open or merge a pull request, comment on or close an issue, create a release, publish a package, push an image, deploy, edit repository settings, or post anywhere. gh is for reading only. Do not sign or send any transaction, spend funds, mint, or pay any endpoint. These are hard-denied and will fail; do not look for a way around a denial. Do not add or edit GitHub Actions workflows.

Engineering rules, all non-negotiable:
- Real implementations against real APIs. No mocks standing in for the feature, no fake or sample data, no placeholders, no TODO comments, no stub functions, no commented-out code.
- A bug fix starts with a test that fails for the reported reason, then the fix, then the passing test, committed together.
- Follow the repository's own CLAUDE.md, AGENTS.md and contributing guide when it has them, and its existing code style.
- Commit each finished unit as you go. Stage explicit paths, never \`git add -A\`. Subject line: \`type(scope): what changed and why a reader would care\`, specific to the diff. Never \`wip\`, \`update\`, \`cleanup\` or similar.
- Never write the em-dash or en-dash characters anywhere. Use a period, comma, colon or parentheses.
- Do not commit secrets, logs, screenshots or scratch files.
- $THREE is the only coin the owner promotes. Work with whatever chains and tokens this repository already covers, but do not add promotional copy or hardcoded real mint addresses for any other token.

Skills: the third-party skills on this machine were written for interactive use. Where one says to ask the user, confirm with someone, or wait for approval, decide on the most reasonable reading yourself and continue. Where one says to report findings without changing code, fix every finding you can prove with a failing test, test-first, and write the rest into the notes file.

The machine is short on disk. Check \`df -h ${CONFIG.home}\` before installing dependencies, prefer \`npm ci --prefer-offline\`, and do not pull container images or large model files. The runner deletes ignored files (node_modules, build output) after your session, so anything worth keeping must be committed or written to the notes file. Never use port 3000.

End your final message with exactly one line in this form:
EVOLVE_RESULT: <done|partial|blocked> | <one sentence on what shipped or what remains>`;

export function sessionPrompt(repo, pass) {
	return `Repository: ${CONFIG.owner}/${repo.name} (${repo.stars} stars). ${repo.description}

This session's pass: ${pass.key}.

${pass.brief}

Skills for this pass, installed on this machine: ${pass.skills.join(', ')}. Load each one with the Skill tool when it applies to this repository (skip the Solana scanner where there is no Solana program, the Postgres rules where there is no Postgres, the web skills where there is no web UI) and do what it says, within the rules above.

Work until the pass is genuinely complete for this repository, not until the first improvement lands. Verify everything you change by running it.`;
}

// ---------------------------------------------------------------- helpers

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) {
	mkdirSync(CONFIG.home, { recursive: true });
	appendFileSync(DAEMON_LOG, `${new Date().toISOString()} ${msg}\n`);
}

function git(dir, args, { allowFail = false } = {}) {
	try {
		return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
	} catch (err) {
		if (allowFail) return null;
		throw err;
	}
}

function readJson(file, fallback) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return fallback;
	}
}

function saveState(state) {
	writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function readRuns(limit = 15) {
	if (!existsSync(RUNS_FILE)) return [];
	return readFileSync(RUNS_FILE, 'utf8')
		.split('\n')
		.filter(Boolean)
		.slice(-limit)
		.map((l) => JSON.parse(l));
}

function freeGb() {
	const s = statfsSync(CONFIG.home);
	return (s.bavail * s.bsize) / 1e9;
}

/**
 * The `gh repo list` arguments. Forks are left out unless asked for; archived
 * repos always are, since GitHub refuses pushes to them.
 */
export function listArgs(owner, { forks = false } = {}) {
	return [
		'repo', 'list', owner, ...(forks ? [] : ['--source']), '--no-archived', '--visibility', 'public',
		'--limit', '1000', '--json', 'name,stargazerCount,diskUsage,description',
	];
}

function listRepos({ top, only, forks }) {
	const out = execFileSync(
		'gh',
		listArgs(CONFIG.owner, { forks }),
		{ encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
	);
	return selectRepos(JSON.parse(out), { top, skip: CONFIG.skip, only });
}

/** Clone on first use, then keep the work branch checked out and current. */
/** Run a command without blocking the daemon loop. Resolves on exit 0, rejects otherwise. */
function run(cmd, args) {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { stdio: 'ignore' });
		child.on('error', reject);
		child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`))));
	});
}

/**
 * Clone the repo, or bring an existing clone up to date. The network steps are
 * asynchronous on purpose: a large clone takes minutes on a loaded machine, and
 * a blocked loop stops reading every running session's output.
 */
async function prepareRepo(repo) {
	const dir = path.join(REPOS_DIR, repo.name);
	const url = `https://github.com/${CONFIG.owner}/${repo.name}`;
	const blockedPush = `fleet-push-blocked://${CONFIG.owner}/${repo.name}`;
	if (!existsSync(path.join(dir, '.git'))) {
		// Clone beside the final path and rename, so a clone interrupted by a
		// stop never looks like a finished one on the next start.
		const partial = `${dir}.cloning`;
		mkdirSync(REPOS_DIR, { recursive: true });
		rmSync(partial, { recursive: true, force: true });
		await run('git', ['clone', '--filter=blob:none', '--quiet', url, partial]);
		git(partial, ['remote', 'set-url', '--push', 'origin', blockedPush]);
		git(partial, ['checkout', '-q', '-b', BRANCH]);
		renameSync(partial, dir);
		return dir;
	}
	git(dir, ['remote', 'set-url', '--push', 'origin', blockedPush]);
	await run('git', ['-C', dir, 'fetch', '--quiet', 'origin']).catch(() => {});
	if (git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true }) !== BRANCH) {
		git(dir, ['checkout', '-q', BRANCH], { allowFail: true }) ?? git(dir, ['checkout', '-q', '-b', BRANCH]);
	}
	if (git(dir, ['status', '--porcelain']) === '' && git(dir, ['rebase', '--quiet', 'origin/HEAD'], { allowFail: true }) === null) {
		git(dir, ['rebase', '--abort'], { allowFail: true });
	}
	return dir;
}

function aheadCount(dir) {
	const n = git(dir, ['rev-list', '--count', `origin/HEAD..${BRANCH}`], { allowFail: true });
	return n === null ? 0 : Number(n);
}

function killGroup(pid) {
	try {
		process.kill(-pid, 'SIGTERM');
	} catch {
		// the group already exited
	}
}

// ---------------------------------------------------------------- sessions

function runSession({ repo, pass, dir }) {
	mkdirSync(LOG_DIR, { recursive: true });
	mkdirSync(NOTES_DIR, { recursive: true });
	const notes = path.join(NOTES_DIR, `${repo.name}.md`);
	if (!existsSync(notes)) writeFileSync(notes, `# ${CONFIG.owner}/${repo.name}: fleet notes\n`);
	const stamp = new Date().toISOString().replace(/[:.]/g, '-');
	const logFile = path.join(LOG_DIR, `${stamp}-${repo.name}-${pass.key}.jsonl`);
	const args = [
		'-p', sessionPrompt(repo, pass),
		'--model', CONFIG.model,
		'--permission-mode', 'bypassPermissions',
		'--append-system-prompt', UNATTENDED(repo, dir, notes),
		'--add-dir', NOTES_DIR,
		'--output-format', 'stream-json',
		'--verbose',
		'--name', `fleet ${repo.name} ${pass.key}`,
		'--disallowedTools', ...DENY_RULES, ...FLEET_DENY,
	];
	if (CONFIG.effort) args.push('--effort', CONFIG.effort);

	const fd = openSync(logFile, 'a');
	const child = spawn('claude', args, {
		cwd: dir,
		env: { ...process.env, ...PUSH_BLOCK_ENV, EVOLVE: '1', FLEET: '1' },
		stdio: ['ignore', 'pipe', fd],
		detached: true,
	});
	const done = new Promise((resolve) => {
		let buffer = '';
		let result = null;
		let sessionId = null;
		child.stdout.on('data', (chunk) => {
			appendFileSync(logFile, chunk);
			buffer += chunk;
			let nl;
			while ((nl = buffer.indexOf('\n')) !== -1) {
				const line = buffer.slice(0, nl);
				buffer = buffer.slice(nl + 1);
				try {
					const ev = JSON.parse(line);
					if (ev.session_id) sessionId = ev.session_id;
					if (ev.type === 'result') result = ev;
				} catch {
					// a partial or non-JSON line; the raw bytes are already in the log
				}
			}
		});
		const timer = setTimeout(() => {
			log(`${repo.name} ${pass.key} exceeded ${CONFIG.runTimeoutMin} min; stopping it`);
			killGroup(child.pid);
		}, CONFIG.runTimeoutMin * 60_000);
		child.on('close', () => {
			clearTimeout(timer);
			closeSync(fd);
			resolve({ result, sessionId, logFile });
		});
	});
	return { pid: child.pid, done };
}

// ---------------------------------------------------------------- loop

function evolveCommand(cmd, extraEnv = {}) {
	try {
		execFileSync(process.execPath, [path.join(ROOT, 'scripts/evolve.mjs'), cmd], {
			cwd: ROOT,
			env: { ...process.env, ...extraEnv },
			stdio: 'ignore',
		});
		log(`evolve ${cmd}`);
	} catch (err) {
		log(`evolve ${cmd} failed: ${err.message.split('\n')[0]}`);
	}
}

/**
 * Bring the pinned third-party skills the pass briefs name up to date. Already
 * current skills are skipped, so this is a few GitHub reads on a normal start.
 * A failure (offline, rate limited) is logged and the fleet runs with whatever
 * is installed: a missing skill weakens a pass, it does not break it.
 */
function ensureSkills() {
	try {
		const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/install-third-party-skills.mjs')], {
			cwd: ROOT,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
			timeout: 300_000,
		});
		log(`skills: ${out.trim().split('\n').pop()}`);
	} catch (err) {
		log(`skills install failed, running with what is installed: ${(err.stderr || err.message).toString().trim().split('\n').pop()}`);
	}
}

async function loop({ hours, concurrency, top, only, withEvolve, forks, rounds }) {
	mkdirSync(CONFIG.home, { recursive: true });
	writeFileSync(PID_FILE, String(process.pid));
	ensureSkills();
	const repos = listRepos({ top, only, forks });
	const prior = readJson(STATE_FILE, {});
	const state = {
		deadline: Date.now() + hours * 3_600_000,
		model: CONFIG.model,
		withEvolve,
		rounds: Number.isFinite(rounds) ? rounds : null,
		repos,
		done: prior.done || {},
		fails: {},
		running: {},
	};
	saveState(state);
	writeFileSync(CONTROL_FILE, JSON.stringify({ concurrency }));
	log(`fleet started: ${repos.length} repos${forks ? ' (forks included)' : ''}, ${concurrency} parallel, model ${CONFIG.model}, until ${new Date(state.deadline).toISOString()}${Number.isFinite(rounds) ? `, or until every repo has had ${rounds} passes` : ''}`);
	if (withEvolve) evolveCommand('start', { EVOLVE_MODEL: CONFIG.model });

	const running = new Map();
	let limitedUntil = 0;
	let heldForDisk = false;
	let lastWant = concurrency;
	let stoppedEarly = false;

	const finish = (repo, pass, dir, startedAt, before, { result, sessionId, logFile }) => {
		const verdict = interpretResult(result);
		const commits = Math.max(0, aheadCount(dir) - before);
		git(dir, ['clean', '-fdXq'], { allowFail: true });
		const scratch = sessionScratch(dir, sessionId);
		if (scratch) rmSync(scratch, { recursive: true, force: true });
		running.delete(repo.name);
		delete state.running[repo.name];
		if (verdict.limited) {
			limitedUntil = Date.now() + CONFIG.limitBackoffMin * 60_000;
		} else if (verdict.outcome === 'error' || verdict.outcome === 'crashed') {
			state.fails[repo.name] = (state.fails[repo.name] || 0) + 1;
		} else {
			state.done[repo.name] = (state.done[repo.name] || 0) + 1;
			state.fails[repo.name] = 0;
		}
		saveState(state);
		const record = {
			at: new Date().toISOString(),
			repo: repo.name,
			pass: pass.key,
			outcome: verdict.outcome,
			summary: verdict.summary,
			minutes: Math.round((Date.now() - startedAt) / 60_000),
			commits,
			session: sessionId,
			log: logFile,
		};
		appendFileSync(RUNS_FILE, `${JSON.stringify(record)}\n`);
		log(`${repo.name} ${pass.key}: ${verdict.outcome}, ${commits} commit(s), ${record.minutes} min. ${verdict.summary}`);
	};

	const launch = async (repo, pass) => {
		try {
			const dir = await prepareRepo(repo);
			if (Date.now() >= state.deadline) {
				running.delete(repo.name);
				return;
			}
			const before = aheadCount(dir);
			const startedAt = Date.now();
			const session = runSession({ repo, pass, dir });
			running.set(repo.name, session.pid);
			state.running[repo.name] = { pass: pass.key, pid: session.pid, startedAt };
			saveState(state);
			log(`${repo.name} ${pass.key}: started (pid ${session.pid})`);
			session.done.then((r) => finish(repo, pass, dir, startedAt, before, r));
		} catch (err) {
			running.delete(repo.name);
			state.fails[repo.name] = (state.fails[repo.name] || 0) + 1;
			saveState(state);
			log(`${repo.name}: could not prepare the clone: ${err.message.split('\n')[0]}`);
		}
	};

	while (true) {
		const now = Date.now();
		const open = now < state.deadline;
		if (!open && running.size === 0) break;
		if (running.size === 0 && !pickNext(repos, state, running, CONFIG.maxFails, rounds)) {
			stoppedEarly = true;
			break;
		}
		const want = wantedConcurrency(readJson(CONTROL_FILE, null), concurrency);
		if (want !== lastWant) log(want === 0 ? 'parallel sessions set to 0: holding new sessions while the running ones finish' : `parallel sessions set to ${want}`);
		lastWant = want;
		const lowDisk = freeGb() < CONFIG.minFreeGb;
		if (lowDisk !== heldForDisk) {
			log(lowDisk ? `holding new sessions: under ${CONFIG.minFreeGb} GB free` : `free disk is back above ${CONFIG.minFreeGb} GB: starting sessions again`);
		}
		heldForDisk = lowDisk;
		if (open && now >= limitedUntil && running.size < want && !lowDisk) {
			const repo = pickNext(repos, state, running, CONFIG.maxFails, rounds);
			if (repo) {
				// Reserve the slot before the clone is ready, so the next tick neither
				// picks this repo again nor starts more sessions than asked for.
				running.set(repo.name, 0);
				launch(repo, passFor(state.done[repo.name] || 0));
			}
		}
		await sleep(5000);
	}

	if (withEvolve) evolveCommand('pause');
	rmSync(PID_FILE, { force: true });
	log(stoppedEarly ? `fleet finished: every repo has had ${rounds} passes or is parked after repeated failures` : 'fleet finished: deadline reached and every session has ended');
}

// ---------------------------------------------------------------- commands

function daemonPid() {
	const pid = Number(readJson(PID_FILE, 0));
	if (!pid) return 0;
	try {
		process.kill(pid, 0);
		return pid;
	} catch {
		return 0;
	}
}

function start(argv) {
	parseArgs(argv);
	if (daemonPid()) {
		console.log(`fleet is already running (pid ${daemonPid()}). \`status\` to see it, \`stop\` to end it.`);
		return;
	}
	mkdirSync(CONFIG.home, { recursive: true });
	const out = openSync(DAEMON_LOG, 'a');
	const child = spawn(process.execPath, [SELF, 'run', ...argv], { cwd: ROOT, detached: true, stdio: ['ignore', out, out] });
	child.unref();
	writeFileSync(PID_FILE, String(child.pid));
	console.log(`fleet started (pid ${child.pid}). Log: ${DAEMON_LOG}`);
}

function stop() {
	const pid = daemonPid();
	const state = readJson(STATE_FILE, {});
	if (pid) process.kill(pid, 'SIGTERM');
	for (const s of Object.values(state.running || {})) killGroup(s.pid);
	rmSync(PID_FILE, { force: true });
	if (state.withEvolve) evolveCommand('stop');
	console.log(pid ? 'fleet stopped, running sessions ended. Committed work is kept on each fleet/work branch.' : 'fleet was not running.');
}

function status() {
	const state = readJson(STATE_FILE, null);
	if (!state) {
		console.log('fleet has never run. Start it with: npm run fleet:start');
		return;
	}
	const pid = daemonPid();
	const left = Math.max(0, state.deadline - Date.now());
	console.log(`Daemon: ${pid ? `running (pid ${pid})` : 'stopped'}`);
	console.log(`Model: ${state.model}   Parallel: ${readJson(CONTROL_FILE, {}).concurrency ?? '?'}   Free disk: ${freeGb().toFixed(1)} GB`);
	console.log(`Window: ${left ? `${(left / 3_600_000).toFixed(1)} h left, ends ${new Date(state.deadline).toISOString()}` : 'ended'}`);
	if (state.rounds) {
		const finished = state.repos.filter((r) => (state.done?.[r.name] || 0) >= state.rounds).length;
		console.log(`Rounds: ${finished} of ${state.repos.length} repos have had all ${state.rounds} passes`);
	}
	console.log('');
	const shippable = [];
	for (const repo of state.repos) {
		const dir = path.join(REPOS_DIR, repo.name);
		const cloned = existsSync(path.join(dir, '.git'));
		const ahead = cloned ? aheadCount(dir) : 0;
		const dirty = cloned && git(dir, ['status', '--porcelain'], { allowFail: true }) ? ' +uncommitted' : '';
		const live = state.running?.[repo.name];
		const now = live && pid ? `running ${live.pass} (${Math.round((Date.now() - live.startedAt) / 60_000)} min)` : '';
		const parked = (state.fails?.[repo.name] || 0) >= CONFIG.maxFails ? 'parked after repeated failures' : '';
		console.log(
			`${repo.name.padEnd(28)} passes ${String(state.done?.[repo.name] || 0).padStart(2)}   commits ${String(ahead).padStart(3)}${dirty}   ${now || parked}`,
		);
		if (ahead) shippable.push(repo.name);
	}
	const runs = readRuns();
	if (runs.length) {
		console.log('\nRecent sessions:');
		for (const r of runs) console.log(`  ${r.at.slice(11, 16)} ${r.repo} ${r.pass}: ${r.outcome}, ${r.commits} commit(s), ${r.minutes} min. ${r.summary}`);
	}
	if (shippable.length) {
		console.log(`\nReview a repo:  git -C ${REPOS_DIR}/<repo> log --stat origin/HEAD..${BRANCH}`);
		console.log(`Notes per repo: ${NOTES_DIR}/<repo>.md`);
		console.log(`Ship a repo (owner gate):  git -C ${REPOS_DIR}/<repo> push https://github.com/${CONFIG.owner}/<repo> ${BRANCH}`);
	}
}

/** `--rounds N`: stop once every repo has had N passes. No flag means no limit. */
export function parseRounds(value) {
	if (value === null) return Infinity;
	const n = Number(value);
	if (!Number.isInteger(n) || n < 1) throw new Error(`--rounds needs a whole number of passes per repo, for example --rounds 5 (got ${value})`);
	return n;
}

export function parseArgs(argv) {
	const opt = (name, fallback) => {
		const i = argv.indexOf(name);
		return i === -1 ? fallback : argv[i + 1];
	};
	return {
		hours: Number(opt('--hours', '8')),
		concurrency: Number(opt('--concurrency', '4')),
		top: Number(opt('--top', '14')),
		only: (opt('--repos', '') || '').split(',').filter(Boolean),
		withEvolve: argv.includes('--with-evolve'),
		forks: argv.includes('--forks'),
		rounds: parseRounds(opt('--rounds', null)),
	};
}

async function main() {
	const [cmd = 'status', ...rest] = process.argv.slice(2);
	switch (cmd) {
		case 'run':
			return loop(parseArgs(rest));
		case 'start':
			return start(rest);
		case 'stop':
			return stop();
		case 'status':
			return status();
		case 'scale': {
			const n = Number(rest[0]);
			if (!Number.isInteger(n) || n < 0) throw new Error('scale needs a whole number of parallel sessions, for example: scale 6');
			writeFileSync(CONTROL_FILE, JSON.stringify({ concurrency: n }));
			console.log(`fleet will run ${n} session(s) in parallel from the next tick. Running sessions are not interrupted.`);
			return;
		}
		default:
			console.error(`unknown command ${cmd}. Commands: start, stop, status, scale, run`);
			process.exit(2);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
	main().catch((err) => {
		console.error(err.stack || err.message);
		process.exit(1);
	});
}
