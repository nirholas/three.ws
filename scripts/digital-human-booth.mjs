#!/usr/bin/env node
// Booth tooling for the digital human (/audio2face): a kiosk soak, a 15 s
// teaser clip and a fallback drill run, all in a real Chromium against a real
// deployment (or the dev server, which proxies /api to production).
//
//   node scripts/digital-human-booth.mjs soak   --base http://localhost:3000 --minutes 30 --login
//   node scripts/digital-human-booth.mjs clip   --base https://three.ws --out docs/digital-human-booth/booth-15s.webm
//   node scripts/digital-human-booth.mjs drills --base http://localhost:3000
//
// soak    opens /audio2face?kiosk=1 with a fake microphone that plays the
//         recorded question (data/digital-human/question-16k.wav), presses the
//         big talk button every --turn-every seconds, and otherwise leaves the
//         kiosk alone so its attract loop and idle auto-reset run. It logs every
//         turn, reset, attract line and state snapshot with a timestamp, checks
//         the kiosk asset cache by reloading at the end, and fails on any
//         console error or warning, page error or failed request.
// clip    records the avatar canvas and its voice (no page chrome) while it
//         answers a typed question: --seconds long (default 15), WebM.
// drills  runs one turn per ?drill= stage and checks that the next lane took
//         over (docs/digital-human-booth.md lists what each should show),
//         writing a screenshot and the page state for each.
//
// Options:
//   --base <origin>          deployment (default http://localhost:3000)
//   --out <path>             soak/drills: a directory; clip: the .webm file
//   --login                  sign in with AUDIT_EMAIL / AUDIT_PASSWORD from .env (per-account limits)
//   --kiosk-key-file <f>     open the kiosk with this booth key (?key=)
//   --minutes <n>            soak length (default 30)
//   --turn-every <s>         soak: seconds between spoken turns (default 200)
//   --seconds <n>            clip length (default 15)
//   --question <text>        clip / drills: the typed question

import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freemem, loadavg } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'data/digital-human/question-16k.wav');
// The fixture is 5.4 s; hold a little longer so the whole question is captured.
const HOLD_MS = 5800;

function loadDotEnv(file) {
	const full = join(ROOT, file);
	if (!existsSync(full)) return;
	for (const line of readFileSync(full, 'utf8').split('\n')) {
		const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
		if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
	}
}

function parseArgs(argv) {
	const mode = argv[0];
	if (!['soak', 'clip', 'drills'].includes(mode)) throw new Error('usage: digital-human-booth.mjs soak|clip|drills [options]');
	const o = {
		mode,
		base: 'http://localhost:3000',
		out: null,
		login: false,
		kioskKeyFile: null,
		minutes: 30,
		turnEvery: 200,
		seconds: 15,
		question: 'Hi! In one sentence, what can you do?',
	};
	for (let i = 1; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		if (a === '--base') o.base = next().replace(/\/$/, '');
		else if (a === '--out') o.out = resolve(next());
		else if (a === '--login') o.login = true;
		else if (a === '--kiosk-key-file') o.kioskKeyFile = next();
		else if (a === '--minutes') o.minutes = Number(next());
		else if (a === '--turn-every') o.turnEvery = Number(next());
		else if (a === '--seconds') o.seconds = Number(next());
		else if (a === '--question') o.question = next();
		else throw new Error(`unknown option ${a}`);
	}
	o.out ||= join(ROOT, mode === 'clip' ? 'docs/digital-human-booth/booth-15s.webm' : `docs/digital-human-booth/${mode}`);
	return o;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString();

// A screenshot is evidence, not a result. Software WebGL on a loaded host can
// outlast Playwright's 30 s default for one frame (on 2026-12-08 that threw
// away a finished 30-minute soak's summary), so give it longer, try twice, and
// report a picture that would not come instead of failing the run.
async function snap(page, dir, name, log = console.log) {
	for (let attempt = 1; attempt <= 2; attempt++) {
		try {
			await page.screenshot({ path: join(dir, name), timeout: 90_000, animations: 'disabled' });
			return name;
		} catch (err) {
			log(`screenshot ${name} attempt ${attempt} failed: ${String(err?.message || err).split('\n')[0]}`);
		}
	}
	return null;
}

function launch() {
	return chromium.launch({
		args: [
			'--use-gl=angle',
			'--use-angle=swiftshader',
			'--autoplay-policy=no-user-gesture-required',
			'--use-fake-device-for-media-stream',
			'--use-fake-ui-for-media-stream',
			`--use-file-for-fake-audio-capture=${FIXTURE}`,
		],
	});
}

async function newContext(browser, opts, extra = {}) {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...extra });
	await context.grantPermissions(['microphone'], { origin: opts.base });
	// A scripted browser declines analytics up front, as a visitor would with
	// Reject, so the cookie banner does not cover the drill screenshots
	// (kiosk pages never show it; src/shared/cookie-consent.js).
	await context.addInitScript(() => {
		try {
			if (!localStorage.getItem('threews:cookie-consent'))
				localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', ts: new Date().toISOString(), v: 1 }));
		} catch {
			/* storage blocked: the banner shows, nothing else changes */
		}
	});
	if (opts.login) {
		const email = process.env.AUDIT_EMAIL;
		const password = process.env.AUDIT_PASSWORD;
		if (!email || !password) throw new Error('--login needs AUDIT_EMAIL and AUDIT_PASSWORD in .env');
		const res = await context.request.post(`${opts.base}/api/auth/login`, {
			data: { email, password },
			headers: { origin: opts.base },
		});
		if (!res.ok()) throw new Error(`login failed: HTTP ${res.status()}`);
	}
	return context;
}

/** Collect everything the page says that a booth operator would care about. */
function watch(page, log) {
	const problems = [];
	page.on('console', (m) => {
		const text = m.text();
		if (m.type() === 'error' || m.type() === 'warning') {
			problems.push({ at: stamp(), kind: `console.${m.type()}`, text });
			log(`console.${m.type()} ${text}`);
		} else if (/^\[(kiosk|digital-human)\]/.test(text)) {
			log(text);
		}
	});
	page.on('pageerror', (e) => {
		problems.push({ at: stamp(), kind: 'pageerror', text: String(e) });
		log(`pageerror ${e}`);
	});
	page.on('requestfailed', (r) => {
		const why = r.failure()?.errorText || '';
		// A request the page itself cancelled (barge-in, reload) is not a fault.
		if (/ERR_ABORTED/.test(why)) return;
		problems.push({ at: stamp(), kind: 'requestfailed', text: `${r.url()} ${why}` });
		log(`requestfailed ${r.url()} ${why}`);
	});
	page.on('response', (r) => {
		if (r.status() >= 400) {
			problems.push({ at: stamp(), kind: 'http', text: `HTTP ${r.status()} ${r.url()}` });
			log(`http ${r.status()} ${r.url()}`);
		}
	});
	return problems;
}

async function openDemo(page, opts, query = {}) {
	const q = new URLSearchParams(query);
	if (opts.kioskKeyFile) q.set('key', readFileSync(opts.kioskKeyFile, 'utf8').trim());
	await page.goto(`${opts.base}/audio2face${q.size ? `?${q}` : ''}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
	await page.waitForFunction(() => window.__digitalHuman?.state().avatarReady, null, { timeout: 180_000 });
}

// null while the page is between documents (a reload or a navigation).
const dhState = (page) => page.evaluate(() => window.__digitalHuman?.state() ?? null).catch(() => null);

/** Press and hold the big talk button while the fake mic plays the question. */
async function holdToTalk(page) {
	const box = await page.locator('#ptt').boundingBox();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await wait(HOLD_MS);
	await page.mouse.up();
}

/** Wait for the turn that was just started to finish speaking. */
async function settleTurn(page, timeout = 120_000) {
	await page
		.waitForFunction(() => window.__digitalHuman.state().turnRunning, null, { timeout: 4000, polling: 100 })
		.catch(() => {});
	await page.waitForFunction(
		() => {
			const s = window.__digitalHuman.state();
			return !s.turnRunning && !s.speaking;
		},
		null,
		{ timeout, polling: 250 },
	);
}

// Evidence files are committed beside the runbook, and the repo bans the
// em-dash and en-dash outright. Model replies use them freely, so a stored
// transcript carries a plain hyphen in their place; nothing else changes.
function evidenceJson(value) {
	return `${JSON.stringify(value, null, '\t').replace(/[\u2013\u2014]/g, '-')}\n`;
}

function summarizeTurn(t) {
	if (!t) return null;
	return { timings: t.timings, lanes: [...new Set(t.lanes || [])], degraded: t.degraded || null, failedStage: t.failedStage || null };
}

// ── soak ────────────────────────────────────────────────────────────────────
async function soak(opts) {
	mkdirSync(opts.out, { recursive: true });
	const logFile = join(opts.out, 'soak.log');
	writeFileSync(logFile, '');
	const log = (line) => {
		const row = `${stamp()} ${line}`.replace(/[\u2013\u2014]/g, '-');
		appendFileSync(logFile, `${row}\n`);
		console.log(row);
	};
	const browser = await launch();
	const context = await newContext(browser, opts);
	const problems = [];
	const started = Date.now();
	const end = started + opts.minutes * 60_000;
	const turns = [];
	const heap = [];
	let resets = 0;
	let attracts = 0;
	let navigations = 0;
	let crashes = 0;
	let loaded = false;
	let crashed = false;
	let page = null;
	// One kiosk tab, with every listener the soak needs. A crashed tab is
	// replaced by a fresh one, the way a kiosk browser reloads it.
	const attach = async () => {
		page = await context.newPage();
		const p = page;
		const live = watch(p, log);
		p.on('console', (m) => {
			if (m.text().startsWith('[kiosk] auto-reset')) resets++;
			if (m.text().startsWith('[kiosk] attract:')) attracts++;
		});
		// A kiosk must never leave its page on its own. Count any navigation after
		// the first load as a problem, then bring the kiosk back and carry on.
		p.on('framenavigated', (f) => {
			if (p !== page || f !== p.mainFrame() || !loaded) return;
			navigations++;
			problems.push({ at: stamp(), kind: 'navigation', text: f.url() });
			log(`navigation ${f.url()}`);
		});
		p.on('crash', () => {
			if (p !== page) return;
			crashes++;
			crashed = true;
			const free = Math.round(freemem() / 2 ** 20);
			problems.push({ at: stamp(), kind: 'crash', text: `renderer crashed (host free memory ${free} MiB)` });
			log(`renderer crashed (host free memory ${free} MiB, load ${loadavg()[0].toFixed(0)})`);
		});
		return live;
	};
	let live = await attach();
	const collect = () => {
		problems.push(...live.splice(0));
	};
	const boot = async () => {
		loaded = false;
		await openDemo(page, opts, { kiosk: '1' });
		await page.click('#kiosk-start');
		loaded = true;
	};
	const recover = async () => {
		if (crashed) {
			crashed = false;
			await page.close().catch(() => {});
			live = await attach();
			await boot();
			log('kiosk reopened in a fresh tab after the crash');
			return;
		}
		await page.waitForFunction(() => window.__digitalHuman?.state().avatarReady, null, { timeout: 180_000 });
		if (await page.locator('#kiosk-start').isVisible()) await page.click('#kiosk-start');
		log('kiosk back after navigation');
	};

	log(`soak start: ${opts.base}/audio2face?kiosk=1, ${opts.minutes} min, a spoken turn every ${opts.turnEvery} s${opts.login ? ', signed in' : ''}`);
	await boot();
	log('start gate tapped; kiosk running');
	let nextTurn = Date.now() + 20_000;
	let nextSnapshot = Date.now() + 60_000;

	while (Date.now() < end) {
		collect();
		if (crashed || !(await dhState(page))) await recover();
		if (Date.now() >= nextTurn) {
			const s = await dhState(page);
			if (s && !s.turnRunning) {
				log(`turn ${turns.length + 1}: holding the talk button`);
				try {
					await holdToTalk(page);
					await settleTurn(page);
				} catch (err) {
					if (crashed) continue;
					log(`turn ${turns.length + 1}: not settled (${String(err.message).split('\n')[0]})`);
				}
				const after = (await dhState(page)) || {};
				const t = summarizeTurn(after.lastTurn);
				turns.push({ at: stamp(), ...t, lanesState: after.lanes || null });
				log(`turn ${turns.length}: ${JSON.stringify(t)}`);
				nextTurn = Date.now() + opts.turnEvery * 1000;
			}
		}
		const s = Date.now() >= nextSnapshot ? await dhState(page) : null;
		if (s) {
			const mb = await page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize || 0) / 2 ** 20)).catch(() => null);
			heap.push({ at: stamp(), mb });
			log(
				`snapshot: ${Math.round((Date.now() - started) / 60_000)} min, turnRunning ${s.turnRunning}, speaking ${s.speaking}, ` +
					`lanes ${Object.entries(s.lanes).map(([k, v]) => `${k}=${v.state}`).join(' ')}, asset cache ${s.assetCache}, ` +
					`JS heap ${mb} MiB, host free ${Math.round(freemem() / 2 ** 20)} MiB`,
			);
			nextSnapshot = Date.now() + 60_000;
		}
		await wait(1000);
	}

	// The asset cache: a reload must be served the avatar by the kiosk worker.
	loaded = false;
	const fromWorker = [];
	page.on('response', (r) => {
		if (/\.(glb|vrm)(\?|$)/.test(r.url()) && r.fromServiceWorker()) fromWorker.push(r.url());
	});
	await openDemo(page, opts, { kiosk: '1' });
	const controller = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL || null);
	const cacheState = (await dhState(page)).assetCache;
	log(`reload: controller ${controller}, avatar from worker ${fromWorker.length ? fromWorker.map((u) => new URL(u).pathname).join(',') : 'none'}, asset cache ${cacheState}`);
	const screenshot = await snap(page, opts.out, 'soak-end.png', log);
	collect();
	await browser.close().catch(() => {});

	const okTurns = turns.filter((t) => !t.failedStage && t.degraded !== 'llm' && t.timings?.ttsFirstAudio != null);
	const summary = {
		base: opts.base,
		startedAt: new Date(started).toISOString(),
		minutes: opts.minutes,
		turns: turns.length,
		turnsSpoken: okTurns.length,
		autoResets: resets,
		navigations,
		rendererCrashes: crashes,
		attractLines: attracts,
		jsHeapMiB: { first: heap[0]?.mb ?? null, last: heap.at(-1)?.mb ?? null, max: Math.max(...heap.map((h) => h.mb || 0)) },
		serviceWorker: { controller, avatarFromWorker: fromWorker.length > 0, assetCache: cacheState },
		screenshot,
		consoleErrors: problems.filter((p) => p.kind === 'console.error' || p.kind === 'pageerror').length,
		consoleWarnings: problems.filter((p) => p.kind === 'console.warning').length,
		failedRequests: problems.filter((p) => p.kind === 'requestfailed' || p.kind === 'http').length,
		problems,
		turnLog: turns,
	};
	writeFileSync(join(opts.out, 'summary.json'), evidenceJson(summary));
	log(
		`soak end: ${turns.length} turns (${okTurns.length} spoken), ${resets} auto-resets, ${attracts} attract lines, ` +
			`${summary.consoleErrors} console errors, ${summary.consoleWarnings} warnings, ${summary.failedRequests} failed requests`,
	);
	return problems.length === 0 && resets > 0 && summary.serviceWorker.avatarFromWorker;
}

// ── clip ────────────────────────────────────────────────────────────────────
// Below this the teaser visibly stutters; the page renders every animation frame.
const CLIP_MIN_FPS = 24;

async function clip(opts) {
	mkdirSync(dirname(opts.out), { recursive: true });
	const browser = await launch();
	const context = await newContext(browser, opts, { viewport: { width: 1280, height: 720 } });
	const page = await context.newPage();
	const lines = [];
	const problems = watch(page, (l) => lines.push(l));
	await openDemo(page, opts, { kiosk: '1' });
	await page.click('#kiosk-start');
	await wait(2500);
	// A teaser is only worth posting at a real frame rate. Software GL on a
	// busy host draws the full avatar at under one frame a second, and the
	// recorder then encodes nothing at all, so measure before recording.
	const fps = await page.evaluate(
		() =>
			new Promise((resolve) => {
				let frames = 0;
				const t0 = performance.now();
				const count = () => {
					frames++;
					if (performance.now() - t0 < 3000) requestAnimationFrame(count);
					else resolve(Math.round((frames * 1000) / (performance.now() - t0)));
				};
				requestAnimationFrame(count);
			}),
	);
	const b64 = await page.evaluate(
		async ({ seconds, question }) => {
			const dh = window.__digitalHuman;
			const recording = dh.recordClip({ seconds });
			await new Promise((r) => setTimeout(r, 700));
			dh.converse({ text: question, t0: performance.now() });
			const blob = await recording;
			const bytes = new Uint8Array(await blob.arrayBuffer());
			let s = '';
			for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
			return btoa(s);
		},
		{ seconds: opts.seconds, question: opts.question },
	);
	const st = await dhState(page);
	await browser.close();
	const bytes = Buffer.byteLength(b64, 'base64');
	if (fps < CLIP_MIN_FPS)
		problems.push({ at: stamp(), kind: 'clip', text: `the page drew ${fps} frames a second (needs ${CLIP_MIN_FPS}); record on a machine with a GPU, e.g. the booth device` });
	if (bytes > 0) writeFileSync(opts.out, Buffer.from(b64, 'base64'));
	else problems.push({ at: stamp(), kind: 'clip', text: 'the recorder captured no video frames, so no clip was written' });
	const meta = {
		file: relative(ROOT, opts.out),
		recordedAt: stamp(),
		base: opts.base,
		seconds: opts.seconds,
		fps,
		bytes,
		question: opts.question,
		turn: summarizeTurn(st.lastTurn),
		mouthSource: st.lastTurn ? st.lanes.face : null,
		problems,
	};
	writeFileSync(opts.out.replace(/\.webm$/, '.json'), evidenceJson(meta));
	console.log(`clip: ${meta.file} (${Math.round(bytes / 1024)} KB at ${fps} fps), turn ${JSON.stringify(meta.turn)}, ${problems.length} problems`);
	for (const p of problems) console.log(`  ${p.kind}: ${p.text}`);
	return problems.length === 0 && !!st.lastTurn;
}

// ── drills ──────────────────────────────────────────────────────────────────
// What each rehearsal must show once its stage fails on purpose.
const DRILLS = [
	{ id: 'asr', drill: 'asr', spoken: true, expect: (s) => ['fallback', 'down'].includes(s.lanes.ears.state), shows: 'ears pill switches to browser recognition (or type instead); the turn asks the visitor to try again' },
	{ id: 'model', drill: 'model', expect: (s, m) => s.lanes.brain.state === 'fallback' && !!s.lastTurn?.reply && m.spoke, shows: 'brain pill turns amber; the default model chain answers and the avatar speaks' },
	{ id: 'llm', drill: 'model,llm', expect: (s, m) => s.lanes.brain.state === 'down' && m.spoke, shows: 'brain pill turns red; the avatar speaks an honest apology' },
	{ id: 'stream', drill: 'stream', expect: (s, m) => (s.lastTurn?.lanes || []).includes('clip') && m.spoke, shows: 'voice falls to the clip lane (/api/tts/speak) with amplitude lipsync' },
	{ id: 'clip', drill: 'stream,clip', expect: (s) => (s.lastTurn?.lanes || []).some((l) => l === 'browser' || l === 'text'), shows: 'voice falls to browser speech with visemes, or captions when the browser has no voice' },
	{ id: 'a2f', drill: 'a2f', expect: (s, m) => m.spoke && !m.mouths.includes('a2f'), shows: 'Magpie voice plays; the face pill turns amber and the mouth follows the audio' },
];

async function drills(opts) {
	mkdirSync(opts.out, { recursive: true });
	const browser = await launch();
	const results = [];
	for (const d of DRILLS) {
		const context = await newContext(browser, opts);
		const page = await context.newPage();
		const lines = [];
		const problems = watch(page, (l) => lines.push(`${stamp()} ${l}`));
		await openDemo(page, opts, { drill: d.drill, hud: '1' });
		const banner = await page.textContent('#drill-banner');
		if (d.spoken) await holdToTalk(page);
		// Start the turn without returning its promise: converse() resolves only
		// once the avatar has stopped speaking, so awaiting it here made the
		// sampler below start after the speech it is meant to watch.
		else
			await page.evaluate((q) => {
				window.__digitalHuman.converse({ text: q, t0: performance.now() });
			}, opts.question);
		// Sample the mouth source while the turn runs.
		const mouths = new Set();
		let spoke = false;
		const t0 = Date.now();
		await wait(300);
		while (Date.now() - t0 < 120_000) {
			const s = await dhState(page);
			if (!s) {
				await wait(150);
				continue;
			}
			if (s.speaking) {
				spoke = true;
				mouths.add(s.mouth);
			}
			if (!s.turnRunning && !s.speaking && Date.now() - t0 > 1500) break;
			await wait(150);
		}
		const st = await dhState(page);
		const screenshot = await snap(page, opts.out, `drill-${d.id}.png`, (l) => lines.push(`${stamp()} ${l}`));
		const errorText = (await page.locator('#dh-error').textContent().catch(() => '')) || '';
		const m = { spoke, mouths: [...mouths] };
		const ok = d.expect(st, m) && !problems.some((p) => p.kind === 'pageerror' || p.kind === 'console.error');
		const row = {
			id: d.id,
			url: `/audio2face?drill=${d.drill}`,
			ok,
			screenshot,
			shows: d.shows,
			banner,
			lanes: st.lanes,
			turn: summarizeTurn(st.lastTurn),
			errors: st.lastTurn?.errors || [],
			reply: st.lastTurn?.reply || null,
			spoke,
			mouths: m.mouths,
			errorPanel: errorText.trim() || null,
			problems,
			log: lines,
		};
		results.push(row);
		console.log(`${ok ? 'PASS' : 'FAIL'} drill ${d.id}: ${Object.entries(st.lanes).map(([k, v]) => `${k}=${v.state}(${v.detail})`).join(' ')} | lanes ${row.turn?.lanes?.join(',') || '-'} | mouth ${m.mouths.join(',') || '-'}`);
		await context.close();
	}
	await browser.close();
	writeFileSync(join(opts.out, 'drills.json'), evidenceJson({ base: opts.base, at: stamp(), results }));
	return results.every((r) => r.ok);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	loadDotEnv('.env.local');
	loadDotEnv('.env');
	const opts = parseArgs(process.argv.slice(2));
	const ok = await { soak, clip, drills }[opts.mode](opts);
	process.exit(ok ? 0 : 1);
}
