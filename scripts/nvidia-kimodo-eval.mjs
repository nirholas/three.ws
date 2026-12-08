#!/usr/bin/env node
// Measure NVIDIA Kimodo (workers/model-kimodo) against the motion engine that
// serves today (workers/model-text2motion, MDM), for work order 872.
//
//   node scripts/nvidia-kimodo-eval.mjs <mode> [flags]
//
// MODES
//   latency   Five forced cold starts and thirty warm requests on model-kimodo.
//             Before each cold sample a config-only
//             `gcloud run services update --update-env-vars KIMODO_EVAL_COLD=<stamp>`
//             makes a new revision, and the sample is kept only when the worker
//             reports it as its instance's first request (task.instance.request).
//   compare   The 40-prompt comparison (scripts/lib/kimodo-eval.mjs
//             COMPARISON_GROUPS) through both engines. Kimodo runs each prompt
//             with its fixed seed. The current engine takes no seed. Every clip
//             is converted exactly as the API serves it (libraryReadyClip),
//             gated by the API's own gate (gateBackupClip: api/_lib/motion-quality.js
//             plus the rest-basis check), rendered as a fixed-camera filmstrip on
//             the site's retargeter, and graded blind for prompt match and
//             naturalness by nvidia/nemotron-3.5-super-vl on the NVIDIA API key.
//             --engines current,kimodo   which side(s) to run (default both)
//             --current live|gcs         live: POST GCP_TEXT2MOTION_URL (latency
//                                        measured). gcs: the first clip the current
//                                        engine already made for the prompt, from
//                                        gs://three-ws-avatar-reconstructions/motion-clips/mdm/
//                                        (no latency). Default live when
//                                        GCP_TEXT2MOTION_URL is set, else gcs.
//   rigs      The browser check: three clips (walk, dance, sit by default, fresh
//             from Kimodo; or --clips a.json,b.json,c.json) played on two rigs
//             (public/avatars/cz.glb, public/avatars/xbot.glb) through the site's
//             retargeter in headless Chromium. Fails on any console error.
//   report    Rebuild the tables in the eval doc from the run files.
//
// Every mode except report is resumable: results land in
// data/evals/kimodo/runs/<mode or engine>-<date>.json as they finish, and a rerun
// skips what already succeeded (--redo to measure again). Filmstrips go to
// .cache/kimodo-eval/ (gitignored). Each run rebuilds the doc tables.
//
// ENVIRONMENT (each read from the live three-ws-api service with
// scripts/read-service-env.mjs when unset; never printed)
//   GCP_KIMODO_URL           model-kimodo base URL (else read from Cloud Run)
//   GCP_TEXT2MOTION_URL      current engine base URL (compare --current live)
//   GCP_RECONSTRUCTION_KEY   the shared worker bearer secret
//   NVIDIA_API_KEY           the blind judge
//
// FLAGS  --date YYYY-MM-DD  --cold 5  --warm 30  --redo  --limit N  --port 4872
//        --service model-kimodo --region europe-west4 --project aerial-vehicle-466722-p5

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateBackupClip } from '../api/_lib/motion-fallback.js';
import { libraryReadyClip } from '../api/_lib/motion-seed.js';
import { gateMotionClip } from '../api/_lib/motion-quality.js';
import { latencySummary, costPerRequest } from './lib/a2f-parity.mjs';
import {
	buildPromptSet,
	firstTake,
	JUDGE_SYSTEM,
	judgeQuestion,
	parseJudgeReply,
	summarize,
	comparisonTable,
	replaceBetweenMarkers,
} from './lib/kimodo-eval.mjs';
import { EUW4_PRICES } from './nvidia-a2f-selfhost-eval.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const RUNS = path.join(ROOT, 'data/evals/kimodo/runs');
const CACHE = path.join(ROOT, '.cache/kimodo-eval');
const DOC = path.join(ROOT, 'docs/nvidia/evals/kimodo-motion-2026-12-08.md');
const MDM_PREFIX = 'gs://three-ws-avatar-reconstructions/motion-clips/mdm/';
const JUDGE_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
// The deployed shape (workers/model-kimodo/cloudbuild.yaml), for the cost line.
const KIMODO_SHAPE = { vcpu: 8, memGib: 32 };
const RIGS = ['/avatars/cz.glb', '/avatars/xbot.glb'];
const RIG_PROMPTS = ['walk-forward-relaxed', 'dance-hip-hop', 'idle-sit-ground'];

function parseArgs(argv) {
	const o = {
		mode: argv[0],
		date: new Date().toISOString().slice(0, 10),
		cold: 5,
		warm: 30,
		redo: false,
		limit: Infinity,
		port: 4872,
		engines: ['current', 'kimodo'],
		current: null,
		clips: null,
		service: 'model-kimodo',
		region: 'europe-west4',
		project: 'aerial-vehicle-466722-p5',
	};
	for (let i = 1; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		if (a === '--date') o.date = next();
		else if (a === '--cold') o.cold = Number(next());
		else if (a === '--warm') o.warm = Number(next());
		else if (a === '--redo') o.redo = true;
		else if (a === '--limit') o.limit = Number(next());
		else if (a === '--port') o.port = Number(next());
		else if (a === '--engines') o.engines = next().split(',');
		else if (a === '--current') o.current = next();
		else if (a === '--clips') o.clips = next().split(',');
		else if (a === '--service') o.service = next();
		else if (a === '--region') o.region = next();
		else if (a === '--project') o.project = next();
		else throw new Error(`unknown argument: ${a}`);
	}
	if (!['latency', 'compare', 'rigs', 'report'].includes(o.mode)) {
		throw new Error('usage: node scripts/nvidia-kimodo-eval.mjs latency|compare|rigs|report [flags] (see the top of this file)');
	}
	return o;
}

const log = (...a) => console.log('[kimodo-eval]', ...a);

function env(name) {
	if (process.env[name]) return process.env[name];
	const v = execFileSync('node', [path.join(ROOT, 'scripts/read-service-env.mjs'), `^${name}$`, '--raw'], {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'inherit'],
	}).trim();
	if (v) process.env[name] = v;
	return v || null;
}

function kimodoUrl(opts) {
	const fromEnv = env('GCP_KIMODO_URL');
	if (fromEnv) return fromEnv.replace(/\/+$/, '');
	const url = execFileSync(
		'gcloud',
		['run', 'services', 'describe', opts.service, `--region=${opts.region}`, `--project=${opts.project}`, '--format=value(status.url)'],
		{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
	).trim();
	if (!url) throw new Error(`${opts.service} is not deployed in ${opts.region}; deploy it first (workers/model-kimodo/README.md)`);
	return url;
}

function readJson(file, fallback) {
	return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
}
function writeJson(file, value) {
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// Motion workers: POST /infer, poll /tasks/:id (the contract both share).

async function generate(baseUrl, key, body, { timeoutMs = 25 * 60_000 } = {}) {
	const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
	const t0 = performance.now();
	const sub = await fetch(`${baseUrl}/infer`, { method: 'POST', headers, body: JSON.stringify(body) });
	if (sub.status !== 202 && !sub.ok) throw new Error(`submit ${sub.status}: ${(await sub.text()).slice(0, 200)}`);
	const { task_id: taskId } = await sub.json();
	for (;;) {
		if (performance.now() - t0 > timeoutMs) throw new Error(`task ${taskId} still running after ${timeoutMs / 1000} s`);
		await new Promise((r) => setTimeout(r, 2000));
		const res = await fetch(`${baseUrl}/tasks/${encodeURIComponent(taskId)}`, { headers });
		if (!res.ok) throw new Error(`poll ${res.status}: ${(await res.text()).slice(0, 200)}`);
		const task = await res.json();
		if (task.status === 'failed') throw new Error(`worker failed: ${task.error || 'no error text'}`);
		if (task.status === 'done') return { task, wallMs: Math.round(performance.now() - t0) };
	}
}

async function fetchJson(url) {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`GET ${url} ${res.status}`);
	return res.json();
}

// ---------------------------------------------------------------------------
// The current engine's existing clips, indexed by the name the worker gave them.

async function currentEngineIndex() {
	const file = path.join(CACHE, 'mdm-index.json');
	const listing = JSON.parse(
		execFileSync('gcloud', ['storage', 'ls', '--json', MDM_PREFIX], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'inherit'] }),
	).filter((o) => o.type === 'cloud_object');
	const cached = new Map(readJson(file, []).map((o) => [o.url, o]));
	const out = [];
	const queue = listing.map((o) => ({
		url: o.url.replace(/#\d+$/, '').replace('gs://', 'https://storage.googleapis.com/'),
		created: o.metadata?.timeCreated || o.metadata?.creation_time || o.creation_time,
	}));
	const worker = async () => {
		for (let o = queue.shift(); o; o = queue.shift()) {
			const hit = cached.get(o.url);
			if (hit) {
				out.push(hit);
				continue;
			}
			// The clip name is the first key the worker writes: read only the head.
			const head = await (await fetch(o.url, { headers: { range: 'bytes=0-200' } })).text();
			const name = head.match(/"name":\s*"([^"]*)"/)?.[1];
			if (name) out.push({ ...o, name });
		}
	};
	await Promise.all(Array.from({ length: 8 }, worker));
	writeJson(file, out);
	return out;
}

// ---------------------------------------------------------------------------
// Rendering: the filmstrip harness on its own Vite server, headless Chromium.

async function startBrowser(port) {
	const harness = `http://127.0.0.1:${port}/scripts/motion-filmstrip-harness.html`;
	const up = async () => {
		try {
			return (await fetch(harness)).ok;
		} catch {
			return false;
		}
	};
	let server = null;
	if (!(await up())) {
		server = spawn('npx', ['vite', '--config', 'scripts/motion-filmstrip.vite.config.mjs', '--port', String(port), '--strictPort'], {
			cwd: ROOT,
			stdio: 'ignore',
			detached: true,
		});
		const deadline = Date.now() + 180_000;
		while (!(await up())) {
			if (Date.now() > deadline) throw new Error(`the filmstrip harness did not come up on port ${port}`);
			await new Promise((r) => setTimeout(r, 1000));
		}
	}
	const { chromium } = await import('playwright');
	const browser = await chromium.launch({
		args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
	});
	const pages = new Map();
	return {
		/** A harness page for one rig, with every console error and page error it logs. */
		async page(rig = RIGS[0]) {
			if (pages.has(rig)) return pages.get(rig);
			const page = await browser.newPage({ viewport: { width: 400, height: 500 } });
			const errors = [];
			page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
			page.on('console', (m) => {
				if (m.type() === 'error') errors.push(`console: ${m.text()}`);
			});
			// A cold Vite transforms three.js and the retargeter on first load, which
			// takes minutes on a busy machine; it is the server warming, not a hang.
			page.setDefaultTimeout(240_000);
			await page.goto(`${harness}?model=${encodeURIComponent(rig)}`, { waitUntil: 'domcontentloaded' });
			// Vite may reload the page once while it optimizes dependencies on first
			// load, so wait for the harness itself rather than for one DOM event.
			await page.waitForFunction(() => window.__film).catch((e) => {
				throw new Error(`the harness did not boot on ${rig}: ${errors.join('; ') || e.message}`);
			});
			const boot = await page.evaluate(() => window.__film.ready);
			const entry = { page, errors, boot };
			pages.set(rig, entry);
			return entry;
		},
		async close() {
			await browser.close();
			// The server is our own detached process group; end exactly that group.
			if (server) process.kill(-server.pid, 'SIGTERM');
		},
	};
}

async function filmstrip(browser, clip, name, { rig, file }) {
	const { page } = await browser.page(rig);
	const r = await page.evaluate(
		({ clip, name }) =>
			window.__film.renderFilmstrip(clip, name, { count: 6, views: ['front', 'side'], cellW: 160, follow: true, format: 'jpeg' }),
		{ clip, name },
	);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, Buffer.from(r.dataUrl.split(',')[1], 'base64'));
	return { dataUrl: r.dataUrl, coverage: r.coverage, duration: r.duration, file: path.relative(ROOT, file) };
}

// ---------------------------------------------------------------------------
// The blind judge: one filmstrip, one description, never the engine.

async function judge(dataUrl, prompt) {
	const key = env('NVIDIA_API_KEY');
	if (!key) throw new Error('NVIDIA_API_KEY is not set and could not be read from three-ws-api');
	let lastErr = null;
	for (let attempt = 1; attempt <= 4; attempt++) {
		try {
			const res = await fetch(NIM_URL, {
				method: 'POST',
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
				signal: AbortSignal.timeout(180_000),
				body: JSON.stringify({
					model: JUDGE_MODEL,
					temperature: 0,
					max_tokens: 300,
					chat_template_kwargs: { enable_thinking: false },
					messages: [
						{ role: 'system', content: JUDGE_SYSTEM },
						{
							role: 'user',
							content: [
								{ type: 'text', text: judgeQuestion(prompt) },
								{ type: 'image_url', image_url: { url: dataUrl } },
							],
						},
					],
				}),
			});
			if (res.status === 429 || res.status >= 500) throw new Error(`judge ${res.status}`);
			if (!res.ok) throw new Error(`judge ${res.status}: ${(await res.text()).slice(0, 200)}`);
			const body = await res.json();
			return { ...parseJudgeReply(body.choices?.[0]?.message?.content), model: JUDGE_MODEL };
		} catch (err) {
			lastErr = err;
			// The NIM free tier answers 429 under load: back off and ask again.
			await new Promise((r) => setTimeout(r, 5000 * attempt));
		}
	}
	throw lastErr;
}

/** Gate, render and judge one raw worker clip; the record the run file keeps. */
async function score(browser, raw, p, engine) {
	const verdict = gateBackupClip(raw);
	let served = null;
	try {
		served = libraryReadyClip(raw);
	} catch {
		served = null;
	}
	// The gate's own pass/reasons decide; its metrics (foot slide and the rest)
	// are read from the clip a user would be served.
	const metrics = gateMotionClip(served || raw).metrics || null;
	const gate = { pass: verdict.pass, reasons: verdict.reasons, gateVersion: verdict.gateVersion, metrics };
	if (!served) return { gate, render: null, judge: null };
	const film = await filmstrip(browser, served, p.id, { rig: RIGS[0], file: path.join(CACHE, 'filmstrips', engine, `${p.id}.jpg`) });
	const verdictJudge = await judge(film.dataUrl, p.prompt);
	return { gate, render: { coverage: film.coverage, duration: film.duration, file: film.file }, judge: verdictJudge };
}

// ---------------------------------------------------------------------------
// Modes

async function runCompare(opts) {
	const set = buildPromptSet(readJson(path.join(ROOT, 'data/motion-prompts.json'))).slice(0, opts.limit);
	writeJson(path.join(ROOT, 'data/evals/kimodo/prompts.json'), set);
	const key = env('GCP_RECONSTRUCTION_KEY');
	const browser = await startBrowser(opts.port);
	try {
		for (const engine of opts.engines) {
			const currentMode = opts.current || (env('GCP_TEXT2MOTION_URL') ? 'live' : 'gcs');
			const file = path.join(RUNS, `${engine}-${opts.date}.json`);
			const run = readJson(file, { engine, date: opts.date, records: {} });
			let index = null;
			let base = null;
			if (engine === 'kimodo') {
				base = kimodoUrl(opts);
				run.source = 'live';
				run.workerHost = new URL(base).host;
			} else if (currentMode === 'live') {
				base = env('GCP_TEXT2MOTION_URL').replace(/\/+$/, '');
				run.source = 'live';
				run.workerHost = new URL(base).host;
			} else {
				index = await currentEngineIndex();
				run.source = 'gcs';
				run.workerHost = null;
			}
			if (!key && base) throw new Error('GCP_RECONSTRUCTION_KEY is not set and could not be read from three-ws-api');
			const page = await browser.page();
			const errorsBefore = page.errors.length;
			for (const p of set) {
				const prev = run.records[p.id];
				if (prev && !prev.error && !opts.redo) continue;
				const rec = { id: p.id, group: p.group, prompt: p.prompt, seed: engine === 'kimodo' ? p.seed : null };
				try {
					let raw;
					if (index) {
						const take = firstTake(index, p.prompt);
						if (!take) throw new Error('the current engine has no clip for this prompt in GCS');
						raw = await fetchJson(take.url);
						Object.assign(rec, { clipUrl: take.url, created: take.created, wallMs: null });
					} else {
						// The exact body api/_providers/gcp.js sends each mode.
						const body = { prompt: p.prompt, duration_seconds: p.duration_seconds, fps: 30 };
						if (engine === 'kimodo') body.seed = p.seed;
						const { task, wallMs } = await generate(base, key, body);
						raw = await fetchJson(task.result_url);
						Object.assign(rec, {
							clipUrl: task.result_url,
							wallMs,
							workerElapsedMs: task.elapsed_ms ?? null,
							inferenceMs: task.inference_ms ?? null,
							frames: task.frames ?? null,
						});
					}
					Object.assign(rec, await score(browser, raw, p, engine));
					log(`${engine} ${p.id}: gate ${rec.gate.pass ? 'pass' : rec.gate.reasons.join(',')}, match ${rec.judge?.match ?? 'n/a'}, natural ${rec.judge?.natural ?? 'n/a'}`);
				} catch (err) {
					rec.error = String(err?.message || err).slice(0, 300);
					log(`${engine} ${p.id}: ERROR ${rec.error}`);
				}
				run.records[p.id] = rec;
				writeJson(file, run);
			}
			run.consoleErrors = page.errors.slice(errorsBefore);
			writeJson(file, run);
		}
	} finally {
		await browser.close();
	}
}

async function runLatency(opts) {
	const base = kimodoUrl(opts);
	const key = env('GCP_RECONSTRUCTION_KEY');
	if (!key) throw new Error('GCP_RECONSTRUCTION_KEY is not set and could not be read from three-ws-api');
	const file = path.join(RUNS, `latency-${opts.date}.json`);
	const run = readJson(file, { date: opts.date, workerHost: new URL(base).host, cold: [], warm: [] });
	const body = { prompt: 'a person walks forward at a relaxed, even pace with natural arm swing', duration_seconds: 4, fps: 30, seed: 872 };
	while (run.cold.length < opts.cold) {
		const stamp = `${Date.now()}-${run.cold.length + 1}`;
		log(`cold ${run.cold.length + 1}/${opts.cold}: new revision (KIMODO_EVAL_COLD=${stamp})`);
		execFileSync(
			'gcloud',
			['run', 'services', 'update', opts.service, `--region=${opts.region}`, `--project=${opts.project}`, `--update-env-vars=KIMODO_EVAL_COLD=${stamp}`, '--quiet'],
			{ stdio: ['ignore', 'ignore', 'inherit'] },
		);
		const { task, wallMs } = await generate(base, key, body);
		if (task.instance?.request !== 1) {
			throw new Error(`cold sample landed on an instance that had served ${task.instance?.request} requests; rerun to try again`);
		}
		run.cold.push({
			wallMs,
			uptimeAtSubmitMs: task.instance.uptime_ms,
			modelLoadMs: task.instance.model_load_ms ?? null,
			loadWaitMs: task.load_wait_ms ?? null,
			inferenceMs: task.inference_ms ?? null,
		});
		writeJson(file, run);
		log(`  ${wallMs} ms (model load ${task.instance.model_load_ms} ms, waited ${task.load_wait_ms} ms)`);
	}
	if (run.warm.length < opts.warm) await generate(base, key, body); // the first request after the last bump may still be cold
	while (run.warm.length < opts.warm) {
		const { task, wallMs } = await generate(base, key, { ...body, seed: 872 + run.warm.length });
		run.warm.push({ wallMs, inferenceMs: task.inference_ms ?? null, instanceRequest: task.instance?.request ?? null });
		writeJson(file, run);
	}
	log(`warm p50 ${latencySummary(run.warm.map((w) => w.wallMs)).p50} ms over ${run.warm.length}`);
}

async function runRigs(opts) {
	const file = path.join(RUNS, `rigs-${opts.date}.json`);
	let sources;
	if (opts.clips) {
		sources = opts.clips.map((c) => ({ id: path.basename(c).replace(/\.json$/, ''), origin: /^https?:/.test(c) ? c : path.basename(c), load: () => (/^https?:/.test(c) ? fetchJson(c) : readJson(path.resolve(c))) }));
	} else {
		const base = kimodoUrl(opts);
		const key = env('GCP_RECONSTRUCTION_KEY');
		const set = buildPromptSet(readJson(path.join(ROOT, 'data/motion-prompts.json')));
		sources = RIG_PROMPTS.map((id) => {
			const p = set.find((q) => q.id === id);
			return {
				id,
				prompt: p.prompt,
				load: async () => {
					const { task } = await generate(base, key, { prompt: p.prompt, duration_seconds: p.duration_seconds, fps: 30, seed: p.seed });
					sources.find((s) => s.id === id).origin = task.result_url;
					return fetchJson(task.result_url);
				},
			};
		});
	}
	const browser = await startBrowser(opts.port);
	const run = { date: opts.date, source: opts.clips ? 'supplied clips' : 'fresh from Kimodo', rigs: {}, clips: [] };
	try {
		for (const s of sources) {
			const raw = await s.load();
			const served = libraryReadyClip(raw);
			const entry = { id: s.id, origin: s.origin, gate: gateBackupClip(raw).pass, plays: {} };
			for (const rig of RIGS) {
				const pg = await browser.page(rig);
				run.rigs[rig] = { bones: pg.boot.bones, canonical: pg.boot.canonical, height: Number(pg.boot.height.toFixed(3)) };
				const before = pg.errors.length;
				const film = await filmstrip(browser, served, s.id, { rig, file: path.join(CACHE, 'rigs', `${s.id}-${path.basename(rig, '.glb')}.jpg`) });
				const errors = pg.errors.slice(before);
				const graded = s.prompt ? await judge(film.dataUrl, s.prompt) : null;
				entry.plays[rig] = { coverage: Number(film.coverage.toFixed(3)), duration: Number(film.duration.toFixed(3)), errors, file: film.file, judge: graded };
				log(`${s.id} on ${rig}: coverage ${(film.coverage * 100).toFixed(0)}%, ${errors.length} console errors`);
			}
			run.clips.push(entry);
		}
	} finally {
		await browser.close();
	}
	run.pass = run.clips.length >= 3 && run.clips.every((c) => RIGS.every((r) => c.plays[r] && c.plays[r].errors.length === 0 && c.plays[r].coverage >= 0.9));
	writeJson(file, run);
	log(`rig check ${run.pass ? 'PASSED' : 'FAILED'}: ${run.clips.length} clips on ${RIGS.length} rigs`);
	if (!run.pass) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// The eval doc's tables, rebuilt from whatever run files exist.

function latest(prefix) {
	if (!existsSync(RUNS)) return null;
	const files = execFileSync('ls', [RUNS], { encoding: 'utf8' })
		.split('\n')
		.filter((f) => f.startsWith(`${prefix}-`) && f.endsWith('.json'))
		.sort();
	return files.length ? readJson(path.join(RUNS, files[files.length - 1])) : null;
}

export function renderLatency(run) {
	if (!run || !run.cold.length) return 'Not measured yet: model-kimodo is not deployed. Run `node scripts/nvidia-kimodo-eval.mjs latency` after the deploy.';
	const cold = latencySummary(run.cold.map((c) => c.wallMs));
	const warm = latencySummary(run.warm.map((w) => w.wallMs));
	const inf = latencySummary(run.warm.map((w) => w.inferenceMs));
	const shape = { ...EUW4_PRICES, ...KIMODO_SHAPE };
	const s = (ms) => (ms === null ? 'n/a' : (ms / 1000).toFixed(1));
	const lines = [
		`Measured ${run.date} on \`${run.workerHost}\` (europe-west4, nvidia-l4, ${KIMODO_SHAPE.vcpu} vCPU, ${KIMODO_SHAPE.memGib} GiB), a 4-second walk at 30 fps.`,
		'',
		'| Case | n | p50 s | p95 s | max s |',
		'|---|---|---|---|---|',
		`| Cold start (first request of a new instance) | ${cold.n} | ${s(cold.p50)} | ${s(cold.p95)} | ${s(cold.max)} |`,
		`| Warm, submit to clip | ${warm.n} | ${s(warm.p50)} | ${s(warm.p95)} | ${s(warm.max)} |`,
		`| Warm, generation only | ${inf.n} | ${s(inf.p50)} | ${s(inf.p95)} | ${s(inf.max)} |`,
		'',
		'| Cold sample | Wall s | Instance age at submit s | Model load s | Waited for model s | Generation s |',
		'|---|---|---|---|---|---|',
		...run.cold.map((c, i) => `| ${i + 1} | ${s(c.wallMs)} | ${s(c.uptimeAtSubmitMs)} | ${s(c.modelLoadMs)} | ${s(c.loadWaitMs)} | ${s(c.inferenceMs)} |`),
		'',
		`Cost per warm request at the p50 (europe-west4 list prices, instance billing): $${costPerRequest((warm.p50 ?? 0) / 1000, shape).usd.toFixed(5)}. A burst also pays the idle tail once: $${costPerRequest(900, shape).usd.toFixed(3)} for the 15 minutes an instance stays up after its last request.`,
	];
	return lines.join('\n');
}

export function renderCompare(runs) {
	const present = runs.filter(Boolean);
	if (!present.length) return 'Not run yet.';
	const byEngine = {};
	const notes = [];
	for (const r of present) {
		const label = r.engine === 'kimodo' ? 'Kimodo' : r.source === 'gcs' ? 'current (MDM, existing clips)' : 'current (MDM)';
		byEngine[label] = summarize(Object.values(r.records));
		const errs = Object.values(r.records).filter((x) => x.error);
		notes.push(
			`- ${label}: ${Object.keys(r.records).length} prompts, run ${r.date}, ${r.source === 'gcs' ? 'first clip the engine made for each prompt, read from GCS (no latency)' : `live on \`${r.workerHost}\``}` +
				(errs.length ? `; ${errs.length} failed (${[...new Set(errs.map((e) => e.error))].slice(0, 3).join('; ')})` : '') +
				(r.consoleErrors?.length ? `; ${r.consoleErrors.length} browser console errors` : '; no browser console errors'),
		);
	}
	return [comparisonTable(byEngine), '', ...notes].join('\n');
}

export function renderRigs(run) {
	if (!run) return 'Not run yet.';
	const lines = [`Run ${run.date}, ${run.source || 'fresh from Kimodo'}: ${run.pass ? 'every clip played on both rigs with no console errors' : 'FAILED, see the rows'}.`, '', '| Clip | Source | Gate | Rig | Coverage | Console errors | Prompt match |', '|---|---|---|---|---|---|---|'];
	for (const c of run.clips) {
		for (const [rig, p] of Object.entries(c.plays)) {
			lines.push(`| ${c.id} | ${String(c.origin || '').replace(/^.*\//, '')} | ${c.gate ? 'pass' : 'fail'} | ${rig.replace('/avatars/', '')} (${run.rigs[rig]?.bones} bones) | ${Math.round(p.coverage * 100)}% | ${p.errors.length} | ${p.judge ? p.judge.match : 'n/a'} |`);
		}
	}
	return lines.join('\n');
}

function rebuildDoc() {
	if (!existsSync(DOC)) return;
	let doc = readFileSync(DOC, 'utf8');
	doc = replaceBetweenMarkers(doc, 'kimodo-latency', renderLatency(latest('latency')));
	doc = replaceBetweenMarkers(doc, 'kimodo-compare', renderCompare([latest('current'), latest('kimodo')]));
	doc = replaceBetweenMarkers(doc, 'kimodo-rigs', renderRigs(latest('rigs')));
	writeFileSync(DOC, doc);
	log(`rebuilt the tables in ${path.relative(ROOT, DOC)}`);
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.mode === 'latency') await runLatency(opts);
	if (opts.mode === 'compare') await runCompare(opts);
	if (opts.mode === 'rigs') await runRigs(opts);
	rebuildDoc();
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().catch((e) => {
		console.error(`[kimodo-eval] FAILED: ${e?.message || e}`);
		process.exit(1);
	});
}
