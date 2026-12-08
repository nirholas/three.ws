#!/usr/bin/env node
// work-orders.mjs: run the open work-order queue (prompts/incomplete/) in parallel.
//
// evolve.mjs works that queue one order at a time, in its own worktree, and
// leaves the 900 band alone. This runner is for clearing the queue: it starts
// one headless Claude Code session (`claude -p`) per order, several at a time,
// in the owner's shared tree, which is where the orders were written to run
// (one order per agent, one dev port per order, explicit-path commits).
//
// Nothing leaves the machine. Each session runs under the evolve deny rules and
// the evolve push-URL rewrite, and is told that every owner gate is forbidden,
// not paused. An order whose remaining step is the owner's is moved to
// prompts/awaiting-owner/ by its session, exactly as prompts/README.md says.
//
//   node scripts/work-orders.mjs start [--concurrency 6] [--first 184,102] [--last 452]
//                                      [--only 110,111] [--skip 451] [--hours 8]
//   node scripts/work-orders.mjs status   what is running, what was retired, what is parked
//   node scripts/work-orders.mjs scale 8  change parallel sessions while it runs
//   node scripts/work-orders.mjs stop     stop the loop and every running session
//
// Docs: docs/ops/work-orders.md

import { execFileSync, spawn } from 'node:child_process';
import {
	appendFileSync,
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	readdirSync,
	rmSync,
	statfsSync,
	writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DENY_RULES, PUSH_BLOCK_ENV, interpretResult } from './evolve.mjs';
import { sessionScratch, wantedConcurrency } from './fleet-evolve.mjs';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');
const env = (name, fallback) => process.env[name] || fallback;

const CONFIG = {
	model: env('ORDERS_MODEL', 'opus'),
	effort: env('ORDERS_EFFORT', ''),
	minFreeGb: Number(env('ORDERS_MIN_FREE_GB', '5')),
	runTimeoutMin: Number(env('ORDERS_RUN_TIMEOUT_MIN', '300')),
	limitBackoffMin: Number(env('ORDERS_LIMIT_BACKOFF_MIN', '15')),
	maxAttempts: Number(env('ORDERS_MAX_ATTEMPTS', '2')),
	maxKills: Number(env('ORDERS_MAX_KILLS', '3')),
	staggerSec: Number(env('ORDERS_STAGGER_SEC', '45')),
};

const QUEUE_DIR = path.join(ROOT, 'prompts/incomplete');
const STATE_DIR = path.join(
	execFileSync('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim(),
	'work-orders',
);
const HELD_DIR = path.join(STATE_DIR, 'held');
const LOG_DIR = path.join(STATE_DIR, 'logs');
const PROMPT_DIR = path.join(STATE_DIR, 'prompts');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const CONTROL_FILE = path.join(STATE_DIR, 'control.json');
const RUNS_FILE = path.join(STATE_DIR, 'runs.jsonl');
const PID_FILE = path.join(STATE_DIR, 'daemon.pid');
const DAEMON_LOG = path.join(STATE_DIR, 'daemon.log');

/** The order number a queue filename starts with, or null when it is not an order. */
export function orderNumber(file) {
	const m = /^(\d{3})-.+\.md$/.exec(file);
	return m ? Number(m[1]) : null;
}

/**
 * The dev-server port an order's session uses: 4000 plus its number. The
 * forge-hardening orders already name this port in their own text, so the two
 * agree, and no two orders ever share one.
 */
export function orderPort(file) {
	return 4000 + orderNumber(file);
}

/**
 * The orders that may start now, in run order: the `first` numbers in the order
 * given, then everything else by filename, then the `last` numbers (an order
 * that assembles what its campaign's other orders produce). Leaves out anything
 * that is running, skipped, out of attempts, or outside `only` when that is set.
 */
export function pickOrders(files, { attempts = {}, running = new Set(), first = [], last = [], only = [], skip = [], maxAttempts = 2 } = {}) {
	const rank = (n) => {
		if (last.includes(n)) return first.length + 1;
		const i = first.indexOf(n);
		return i === -1 ? first.length : i;
	};
	return files
		.map((file) => ({ file, n: orderNumber(file) }))
		.filter((o) => o.n !== null)
		.filter((o) => !running.has(o.file) && !skip.includes(o.n))
		.filter((o) => only.length === 0 || only.includes(o.n))
		.filter((o) => (attempts[o.file] || 0) < maxAttempts)
		.sort((a, b) => rank(a.n) - rank(b.n) || a.n - b.n || a.file.localeCompare(b.file))
		.map((o) => o.file);
}

/** Where an order file is now: still open, waiting on the owner, archived, or gone. */
export function orderLocation(file, root = ROOT) {
	for (const where of ['incomplete', 'awaiting-owner', 'archive']) {
		if (existsSync(path.join(root, 'prompts', where, file))) return where;
	}
	return 'missing';
}

const UNATTENDED = (file) => `You are one session of the three.ws work-order runner: an unattended Claude Code session started by scripts/work-orders.mjs. No human is watching and nobody will ever answer a question, so never ask one and never stop to wait for approval. Finish the order.

Where you are: ${ROOT}, the owner's shared working tree, on branch main. Other sessions are working here at the same time, several of them on other work orders, and the tree already holds their uncommitted changes. That is normal. Rules for sharing it:
- Never revert, restore, stash, reset, clean or check out anything you did not change yourself. Never run \`git add -A\`, \`git add .\`, \`git stash\`, \`git reset --hard\`, \`git checkout -- .\` or \`git clean\`.
- Commit each finished unit promptly with one \`git commit --only -m "<message>" -- <your paths>\`, so a sibling's staging never rides along. Re-read a file immediately before each edit: it may have changed since you last saw it.
- When a file you must commit also carries another session's uncommitted hunks (data/changelog.json, data/pages.json, STRUCTURE.md, package.json, vercel.json and docs/nav.json are the usual ones), read those hunks. If they are complete and coherent, your commit message describes them too. If they are half finished, commit your other paths now and come back to that file later in the session.
- Before you start, look for a session already on this order: \`git status --short\` and \`git log --since=3.hours --oneline\` over the paths the order names. If another session is plainly mid-way through the same order, do not duplicate it: report \`blocked\` with what you saw.

How the CLAUDE.md stop-and-ask gates apply unattended: every gated action is forbidden, not paused, whatever the order's own text says about approval. Do not push, deploy, submit a Cloud Build, apply migrations to the production database, sign or send any transaction, spend, mint, pay an x402 endpoint, publish a package, or post to any external channel. Several of these are hard-denied and will fail; do not look for a way around a denial. Never install or look for the xAI key. When the order needs a gated action, finish every other part, record the exact command the owner runs in the campaign's OWNER-ACTIONS file under prompts/finish/_context/ (or production-100-OWNER-ACTIONS.md when the campaign has none), and retire the order to prompts/awaiting-owner/ as prompts/README.md describes. A new migration file is fine to write and test on the isolated database (scripts/lib/isolated-db.mjs); say that it is pending. Config-only \`gcloud run services update --update-env-vars\` changes remain pre-approved by CLAUDE.md. Do not raise any Cloud Run minimum-instance floor.

The coin commit gate: if a diff you produced references a crypto project other than $THREE on lines you wrote, do not commit that content, unless the order file itself carries a written owner approval for that exact content, in which case commit what it approves and nothing more. Otherwise save it with \`git diff -- <paths> > ${HELD_DIR}/${file.replace(/\.md$/, '')}.patch\`, undo only your own hunks in those paths, and name the patch in your report. Chain and token names that were already on the lines you touched are not this gate.

Forge: a lane that is measurably working is never switched, reordered, re-tuned or redeployed (docs/ops/forge-protected-lanes.md). Stay inside the live-generation budget the order states; an order that states none starts no generation.

This machine is heavily shared (8 CPUs, dozens of sessions), so be economical and patient:
- Run the test files your change touches (\`npx vitest run <files>\`) while you work, and the full \`npm test\` at most once, at the end. Give slow commands a generous timeout before you call them hung.
- Port 3000 belongs to the owner. Your dev server is \`npx vite --port ${orderPort(file)} --strictPort\`, one at a time; it can take two minutes to answer. Stop it, and every browser and background process you started, before you finish.
- Do not run \`npm ci\` or \`npm install\` at the repo root unless the order adds a dependency. Do not pull container images or model weights onto this disk. Long GPU or model runs go to Cloud Build, not local docker.

Third-party skills on this machine were written for interactive use. Where one says to ask the user or wait for approval, decide on the most reasonable reading yourself and continue.

End your final message with exactly one line in this form:
EVOLVE_RESULT: <done|partial|blocked> | <one sentence on what shipped or what remains>`;

export function sessionPrompt(file, attempt = 1, maxAttempts = CONFIG.maxAttempts, { resumed = false } = {}) {
	return `Run the work order prompts/incomplete/${file}. Read it completely, then execute it to 100%: its operating clause, its step 0 re-derivation of the current state, every task, and every line of its definition of done. The order was written days ago, so trust what you measure now over what it says was true then.

Do the work properly: real implementations against real APIs, bug fixes test-first, UI exercised in a real browser, docs and the changelog entry written. No shortcuts, no stubs, nothing left "for later".

When every line of the definition of done is verified, retire the order exactly as prompts/README.md describes: append to its campaign's PROGRESS log in prompts/finish/_context/, git mv the order file into prompts/archive/ (repointing inbound links), and commit that as its own closing commit.

If step 0 shows the order already shipped, verify that against the code and the live site, then retire it the same way.

If everything an agent can do is done and what remains is an owner action (a push, a deploy, a key, funding, a decision, a submission), retire it to prompts/awaiting-owner/ instead, with the owner's exact step recorded as your instructions say.

If work an agent could do genuinely cannot be finished in this session, leave the order in place with a dated "Runner status" paragraph directly under its title that says exactly what is done and what remains, so the next attempt starts there. This is attempt ${attempt} of ${maxAttempts}.${
		resumed
			? `

An earlier session on this order ended without finishing (it was stopped or killed before it could report). Uncommitted edits in the paths this order names, and a "Runner status" paragraph if there is one, are most likely that session's work, not another session's: read them, keep what is sound, and continue from there instead of reporting blocked or starting over.`
			: ''
	}`;
}

/**
 * The command line for one session. It carries no instruction text: the
 * prompt goes in on stdin and the runner's instructions in a file. On
 * 2026-12-08 an agent in another repo ran `pkill -f "vitest run"` and killed
 * every running session at once, because the instructions in each session's
 * argv mention `npx vitest run`. A pattern kill aimed at a test runner, a dev
 * server or anything else the instructions name must never match a session.
 */
export function sessionArgs(file, { systemPromptFile, model = CONFIG.model, effort = CONFIG.effort } = {}) {
	const args = [
		'-p',
		'--model', model,
		'--permission-mode', 'bypassPermissions',
		'--append-system-prompt-file', systemPromptFile,
		'--add-dir', HELD_DIR,
		'--output-format', 'stream-json',
		'--verbose',
		'--name', `order ${file.replace(/\.md$/, '').slice(0, 60)}`,
		'--disallowedTools', ...DENY_RULES,
	];
	if (effort) args.push('--effort', effort);
	return args;
}

/**
 * How an ended session changes its order's attempt count. A session killed by
 * a signal the runner did not send (another agent's pattern kill, an OOM kill)
 * is not the order's fault, so it does not spend an attempt, up to `maxKills`
 * of them; after that an order that dies every time parks like any other. A
 * usage-limit stop and an order that left the queue change nothing.
 */
export function attemptAfter({ verdict, where, attempt, attempts = 0, kills = 0, signal = null, timedOut = false, maxKills = CONFIG.maxKills }) {
	if (verdict.limited || where !== 'incomplete') return { attempts, kills, outcome: verdict.outcome };
	if (verdict.outcome === 'crashed' && signal && !timedOut) {
		if (kills + 1 < maxKills) return { attempts, kills: kills + 1, outcome: 'killed' };
		return { attempts: attempt, kills: kills + 1, outcome: 'crashed' };
	}
	return { attempts: attempt, kills, outcome: verdict.outcome };
}

// ---------------------------------------------------------------- helpers

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) {
	mkdirSync(STATE_DIR, { recursive: true });
	appendFileSync(DAEMON_LOG, `${new Date().toISOString()} ${msg}\n`);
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

function readRuns() {
	if (!existsSync(RUNS_FILE)) return [];
	return readFileSync(RUNS_FILE, 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l));
}

function freeGb() {
	const s = statfsSync(ROOT);
	return (s.bavail * s.bsize) / 1e9;
}

function queueFiles() {
	return existsSync(QUEUE_DIR) ? readdirSync(QUEUE_DIR).filter((f) => f.endsWith('.md')) : [];
}

function headCommit() {
	return execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

function killGroup(pid) {
	try {
		process.kill(-pid, 'SIGTERM');
	} catch {
		// the group already exited
	}
}

// ---------------------------------------------------------------- sessions

function runSession(file, attempt, { resumed = false } = {}) {
	mkdirSync(LOG_DIR, { recursive: true });
	mkdirSync(HELD_DIR, { recursive: true });
	mkdirSync(PROMPT_DIR, { recursive: true });
	const stamp = new Date().toISOString().replace(/[:.]/g, '-');
	const logFile = path.join(LOG_DIR, `${stamp}-${file.slice(0, 3)}.jsonl`);
	const systemPromptFile = path.join(PROMPT_DIR, `${file.replace(/\.md$/, '')}.system.md`);
	writeFileSync(systemPromptFile, UNATTENDED(file));

	const fd = openSync(logFile, 'a');
	const child = spawn('claude', sessionArgs(file, { systemPromptFile }), {
		cwd: ROOT,
		env: { ...process.env, ...PUSH_BLOCK_ENV, EVOLVE: '1', WORK_ORDER: file },
		stdio: ['pipe', 'pipe', fd],
		detached: true,
	});
	child.stdin.end(sessionPrompt(file, attempt, CONFIG.maxAttempts, { resumed }));
	let timedOut = false;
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
			log(`${file}: exceeded ${CONFIG.runTimeoutMin} min; stopping it`);
			timedOut = true;
			killGroup(child.pid);
		}, CONFIG.runTimeoutMin * 60_000);
		child.on('close', (code, signal) => {
			clearTimeout(timer);
			closeSync(fd);
			// A process that traps the signal and exits reports it as 128 plus its number.
			const killedBy = signal || (code > 128 && code < 160 ? `signal ${code - 128}` : null);
			resolve({ result, sessionId, logFile, signal: killedBy, timedOut });
		});
	});
	return { pid: child.pid, done };
}

// ---------------------------------------------------------------- loop

async function loop({ concurrency, first, last, only, skip, hours }) {
	mkdirSync(STATE_DIR, { recursive: true });
	writeFileSync(PID_FILE, String(process.pid));
	const prior = readJson(STATE_FILE, {});
	const state = {
		startedAt: Date.now(),
		deadline: Number.isFinite(hours) ? Date.now() + hours * 3_600_000 : null,
		model: CONFIG.model,
		first,
		last,
		only,
		skip,
		attempts: prior.attempts || {},
		kills: prior.kills || {},
		running: {},
	};
	saveState(state);
	writeFileSync(CONTROL_FILE, JSON.stringify({ concurrency }));
	const pick = (running) => pickOrders(queueFiles(), { attempts: state.attempts, running, first, last, only, skip, maxAttempts: CONFIG.maxAttempts });
	log(`work orders started: ${pick(new Set()).length} runnable, ${concurrency} parallel, model ${CONFIG.model}${state.deadline ? `, until ${new Date(state.deadline).toISOString()}` : ', until the queue is empty'}`);

	const running = new Map();
	let limitedUntil = 0;
	let heldForDisk = false;
	let lastWant = concurrency;
	let lastStart = 0;

	const finish = (file, attempt, startedAt, before, { result, sessionId, logFile, signal, timedOut }) => {
		const verdict = interpretResult(result);
		const where = orderLocation(file);
		const scratch = sessionScratch(ROOT, sessionId);
		if (scratch) rmSync(scratch, { recursive: true, force: true });
		running.delete(file);
		delete state.running[file];
		if (verdict.limited) limitedUntil = Date.now() + CONFIG.limitBackoffMin * 60_000;
		const counted = attemptAfter({ verdict, where, attempt, attempts: state.attempts[file] || 0, kills: state.kills[file] || 0, signal, timedOut });
		state.attempts[file] = counted.attempts;
		state.kills[file] = counted.kills;
		if (!state.attempts[file]) delete state.attempts[file];
		if (!state.kills[file]) delete state.kills[file];
		saveState(state);
		const record = {
			at: new Date().toISOString(),
			order: file,
			attempt,
			outcome: counted.outcome,
			now: where,
			signal: signal || undefined,
			summary: verdict.summary,
			minutes: Math.round((Date.now() - startedAt) / 60_000),
			from: before,
			to: headCommit(),
			session: sessionId,
			log: logFile,
		};
		appendFileSync(RUNS_FILE, `${JSON.stringify(record)}\n`);
		const note = counted.outcome === 'killed' ? ` Killed from outside the runner (${signal}); the attempt is not counted.` : '';
		log(`${file}: ${counted.outcome}, now in ${where}, ${record.minutes} min. ${verdict.summary}${note}`);
	};

	while (true) {
		const now = Date.now();
		const open = !state.deadline || now < state.deadline;
		const next = pick(new Set(running.keys()));
		if (running.size === 0 && (!open || next.length === 0)) break;
		const want = wantedConcurrency(readJson(CONTROL_FILE, null), concurrency);
		if (want !== lastWant) log(want === 0 ? 'parallel sessions set to 0: holding new sessions while the running ones finish' : `parallel sessions set to ${want}`);
		lastWant = want;
		const lowDisk = freeGb() < CONFIG.minFreeGb;
		if (lowDisk !== heldForDisk) {
			log(lowDisk ? `holding new sessions: under ${CONFIG.minFreeGb} GB free` : `free disk is back above ${CONFIG.minFreeGb} GB: starting sessions again`);
		}
		heldForDisk = lowDisk;
		// One start per stagger window: a burst of sessions all reading the repo and
		// starting dev servers at once is what stalls a loaded machine.
		const staggered = now - lastStart >= CONFIG.staggerSec * 1000;
		if (open && now >= limitedUntil && running.size < want && !lowDisk && staggered && next.length) {
			const file = next[0];
			const attempt = (state.attempts[file] || 0) + 1;
			const startedAt = Date.now();
			const before = headCommit();
			const session = runSession(file, attempt, { resumed: Boolean(state.attempts[file] || state.kills[file]) });
			running.set(file, session.pid);
			state.running[file] = { pid: session.pid, startedAt, attempt };
			saveState(state);
			lastStart = startedAt;
			log(`${file}: started attempt ${attempt} (pid ${session.pid}, port ${orderPort(file)})`);
			session.done.then((r) => finish(file, attempt, startedAt, before, r));
		}
		await sleep(5000);
	}

	rmSync(PID_FILE, { force: true });
	log(state.deadline && Date.now() >= state.deadline ? 'work orders finished: deadline reached and every session has ended' : 'work orders finished: nothing runnable is left in the queue');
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
		console.log(`work orders are already running (pid ${daemonPid()}). \`status\` to see them, \`stop\` to end them.`);
		return;
	}
	mkdirSync(STATE_DIR, { recursive: true });
	const out = openSync(DAEMON_LOG, 'a');
	const child = spawn(process.execPath, [SELF, 'run', ...argv], { cwd: ROOT, detached: true, stdio: ['ignore', out, out] });
	child.unref();
	writeFileSync(PID_FILE, String(child.pid));
	console.log(`work orders started (pid ${child.pid}). Log: ${DAEMON_LOG}`);
}

function stop() {
	const pid = daemonPid();
	const state = readJson(STATE_FILE, {});
	if (pid) process.kill(pid, 'SIGTERM');
	for (const s of Object.values(state.running || {})) killGroup(s.pid);
	rmSync(PID_FILE, { force: true });
	console.log(pid ? 'work orders stopped, running sessions ended. Commits already made stay on main; uncommitted edits stay in the tree.' : 'work orders were not running.');
}

function status() {
	const state = readJson(STATE_FILE, null);
	if (!state) {
		console.log('work orders have never run. Start them with: npm run orders:start');
		return;
	}
	const pid = daemonPid();
	const files = queueFiles();
	const runningNow = pid ? state.running || {} : {};
	const runnable = pickOrders(files, { attempts: state.attempts, running: new Set(Object.keys(runningNow)), first: state.first, last: state.last, only: state.only, skip: state.skip, maxAttempts: CONFIG.maxAttempts });
	const parked = files.filter((f) => (state.attempts?.[f] || 0) >= CONFIG.maxAttempts);
	console.log(`Daemon: ${pid ? `running (pid ${pid})` : 'stopped'}`);
	console.log(`Model: ${state.model}   Parallel: ${readJson(CONTROL_FILE, {}).concurrency ?? '?'}   Free disk: ${freeGb().toFixed(1)} GB`);
	console.log(`Open orders: ${files.filter((f) => orderNumber(f) !== null).length}   Waiting to run: ${runnable.length}   Parked after ${CONFIG.maxAttempts} attempts: ${parked.length}`);
	if (state.deadline) console.log(`Window: ends ${new Date(state.deadline).toISOString()}`);
	const live = Object.entries(runningNow);
	if (live.length) {
		console.log('\nRunning:');
		for (const [file, s] of live) console.log(`  ${file}  attempt ${s.attempt}, ${Math.round((Date.now() - s.startedAt) / 60_000)} min`);
	}
	const runs = readRuns();
	if (runs.length) {
		const count = (where) => new Set(runs.filter((r) => r.now === where).map((r) => r.order)).size;
		console.log(`\nSessions so far: ${runs.length}. Orders retired to archive: ${count('archive')}, to awaiting-owner: ${count('awaiting-owner')}.`);
		console.log('Recent sessions:');
		for (const r of runs.slice(-15)) console.log(`  ${r.at.slice(11, 16)} ${r.order.slice(0, 3)} ${r.outcome} -> ${r.now}, ${r.minutes} min. ${r.summary}`);
	}
	if (parked.length) {
		console.log('\nParked (still in prompts/incomplete/, read the "Runner status" paragraph in each):');
		for (const f of parked) console.log(`  ${f}`);
	}
	if (existsSync(HELD_DIR) && readdirSync(HELD_DIR).length) console.log(`\nHeld for the coin commit gate: ${HELD_DIR}`);
	console.log('\nShip what landed (owner gate): git push threews main');
}

const numbers = (value) =>
	String(value || '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => {
			const n = Number(s);
			if (!Number.isInteger(n) || n < 0 || n > 999) throw new Error(`order numbers are three digits, for example 184 (got ${s})`);
			return n;
		});

export function parseArgs(argv) {
	const opt = (name, fallback) => {
		const i = argv.indexOf(name);
		return i === -1 ? fallback : argv[i + 1];
	};
	const concurrency = Number(opt('--concurrency', '4'));
	if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error(`--concurrency needs a whole number of parallel sessions, for example --concurrency 6 (got ${opt('--concurrency')})`);
	const rawHours = opt('--hours', null);
	const hours = rawHours === null ? Infinity : Number(rawHours);
	if (!(hours > 0)) throw new Error(`--hours needs a positive number, for example --hours 8 (got ${rawHours})`);
	return {
		concurrency,
		hours,
		first: numbers(opt('--first', '')),
		last: numbers(opt('--last', '')),
		only: numbers(opt('--only', '')),
		skip: numbers(opt('--skip', '')),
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
			console.log(`work orders will run ${n} session(s) in parallel from the next tick. Running sessions are not interrupted.`);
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
