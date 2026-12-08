#!/usr/bin/env node
// Measure the multilingual talking avatar (docs/multilingual-avatar.md).
//
//   node scripts/measure-multilingual-avatar.mjs check [--out file.json] [--record file.json] [--langs es,fr]
//                                                      [--pace ms] [--resume previous.json]
//       Runs the translation quality gate (api/_lib/translation-check.js) on the
//       20 fixed lines in tests/fixtures/multilingual-lines.json for every
//       supported language, live on the NVIDIA NIM lane, and prints each
//       language's back-translation scores. Two controls are scored from the same
//       real outputs, with no extra model call, to show the threshold separates
//       a faithful line from a broken one:
//         wrong line   - a line scored against the back-translation of the NEXT
//                        line (a model that answered the wrong sentence),
//         dropped half - a line scored against the first half of its own
//                        back-translation (a model that lost a clause).
//       --record keeps every raw model exchange, the source of the recorded
//       replies tests/translation-check.test.js replays.
//
//   node scripts/measure-multilingual-avatar.mjs browser --url http://localhost:4878/demos/multilingual-avatar [--out file.json] [--langs en,ja]
//       Opens the demo page in headless Chromium and, for every supported
//       language, clicks its button and times the first audible sample, the
//       first face frame (amplitude lipsync from the first sample) and, when it
//       lands, the hand-over to the language's own Audio2Face-3D track (the
//       element's speak-language-audio and speak-language-face events). Each
//       language is clicked with a fresh line so no cached answer flatters it.
//
// Needs NVIDIA_API_KEY for `check` (read the production value with
// `node scripts/read-service-env.mjs '^NVIDIA_API_KEY$' --raw`); `browser` needs
// a dev server whose API has the same key.

import { readFileSync, writeFileSync } from 'node:fs';
import { config as dotenv } from 'dotenv';

dotenv({ path: new URL('../.env.local', import.meta.url), quiet: true });

const args = process.argv.slice(2);
const mode = args[0];
const flag = (name) => {
	const i = args.indexOf(`--${name}`);
	return i === -1 ? null : args[i + 1];
};

const { SPEAK_LANGUAGES, resolveSpeakLanguage } = await import('../api/_lib/speak-languages.js');
const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/multilingual-lines.json', import.meta.url), 'utf8'));
const LINES = fixture.lines;

const langFilter = flag('langs')
	? flag('langs')
			.split(',')
			.map((c) => resolveSpeakLanguage(c))
			.filter(Boolean)
	: null;

function median(xs) {
	const s = [...xs].sort((a, b) => a - b);
	if (!s.length) return null;
	const m = Math.floor(s.length / 2);
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function round(n, d = 1) {
	return n == null ? null : Number(n.toFixed(d));
}

async function pool(items, size, fn) {
	const out = new Array(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(size, items.length) }, async () => {
			while (next < items.length) {
				const i = next++;
				out[i] = await fn(items[i], i);
			}
		}),
	);
	return out;
}

async function runCheck() {
	const key = process.env.NVIDIA_API_KEY?.trim();
	if (!key) {
		console.error('[measure] NVIDIA_API_KEY missing');
		process.exit(1);
	}
	const { translateChecked, chrfScore, checkPasses, CHECK_THRESHOLD, COVERAGE_RANGE } = await import('../api/_lib/translation-check.js');
	const english = resolveSpeakLanguage('en');
	const targets = (langFilter || SPEAK_LANGUAGES).filter((l) => l.code !== 'en');
	const exchanges = [];
	const recordingFetch = async (url, init) => {
		const res = await fetch(url, init);
		const text = await res.text();
		const req = JSON.parse(init.body);
		exchanges.push({ model: req.model, prompt: req.messages[0].content, status: res.status, reply: text });
		return new Response(text, { status: res.status, headers: res.headers });
	};

	// The NIM key is shared with the site's chat and with other jobs, and the
	// account throttles bursts (429 in about 0.15 s), so lines go one at a time
	// with a pause between them. --resume <previous --out file> keeps every row
	// that passes the current gate and re-runs the rest (refused by the
	// provider, or failed by a gate that has since been recalibrated).
	const paceMs = Math.max(0, Number(flag('pace') ?? 2500));
	const previous = flag('resume') ? JSON.parse(readFileSync(flag('resume'), 'utf8')).results : {};
	const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const results = {};
	for (const lang of targets) {
		const t0 = Date.now();
		const kept = new Map((previous[lang.code]?.rows || []).filter((r) => r.ok && checkPasses(r)).map((r) => [r.line, r]));
		const rows = await pool(LINES, 1, async (line) => {
			if (kept.has(line)) return kept.get(line);
			const started = Date.now();
			try {
				const out = await translateChecked({ text: line, from: english, to: lang, key, fetchImpl: recordingFetch });
				return { line, ok: true, ms: Date.now() - started, text: out.text, ...out.check };
			} catch (e) {
				return { line, ok: false, ms: Date.now() - started, error: e.code || e.message, ...(e.check || {}) };
			} finally {
				await pause(paceMs);
			}
		});
		const scored = rows.filter((r) => typeof r.score === 'number');
		const control = (line, back) => {
			const score = chrfScore(line, back);
			return { score, passes: checkPasses({ score, coverage: back.length / Math.max(1, line.length) }) };
		};
		const wrongLine = scored.map((r, i) => control(r.line, scored[(i + 1) % scored.length].backTranslation));
		const droppedHalf = scored.map((r) => {
			const back = String(r.backTranslation);
			const words = back.split(/\s+/);
			return control(r.line, words.length > 2 ? words.slice(0, Math.ceil(words.length / 2)).join(' ') : back.slice(0, Math.ceil(back.length / 2)));
		});
		results[lang.code] = {
			native: lang.native,
			lines: rows.length,
			passed: rows.filter((r) => r.ok).length,
			retried: rows.filter((r) => r.attempts === 2).length,
			scoreMedian: round(median(scored.map((r) => r.score))),
			scoreMin: round(Math.min(...scored.map((r) => r.score))),
			wrongLineMax: round(Math.max(...wrongLine.map((c) => c.score))),
			wrongLinePassed: wrongLine.filter((c) => c.passes).length,
			droppedHalfMax: round(Math.max(...droppedHalf.map((c) => c.score))),
			droppedHalfPassed: droppedHalf.filter((c) => c.passes).length,
			msMedian: Math.round(median(rows.map((r) => r.ms))),
			wallMs: Date.now() - t0,
			rows,
		};
		const r = results[lang.code];
		console.log(
			`${lang.code.padEnd(3)} pass ${r.passed}/${r.lines} retried ${r.retried}  score median ${r.scoreMedian} min ${r.scoreMin}  controls passed (want 0): wrong line ${r.wrongLinePassed} (max chrF ${r.wrongLineMax}), dropped half ${r.droppedHalfPassed} (max chrF ${r.droppedHalfMax})  median ${r.msMedian} ms`,
		);
		for (const row of rows.filter((x) => !x.ok)) console.log(`    FAIL ${row.error} (${row.score ?? '-'}): ${row.line}`);
	}
	const out = { measuredAt: new Date().toISOString(), threshold: CHECK_THRESHOLD, coverage: COVERAGE_RANGE, lines: LINES.length, results };
	if (flag('out')) writeFileSync(flag('out'), JSON.stringify(out, null, '\t') + '\n');
	if (flag('record')) writeFileSync(flag('record'), JSON.stringify(exchanges, null, '\t') + '\n');
}

async function runBrowser() {
	const url = flag('url');
	if (!url) {
		console.error('[measure] --url <demo page> is required');
		process.exit(1);
	}
	const { chromium } = await import('playwright');
	const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader'] });
	const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
	const consoleErrors = [];
	page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
	page.on('pageerror', (e) => consoleErrors.push(String(e)));
	// On a dev server in a shared tree, any file another process saves makes Vite
	// push a full reload over its HMR socket and the run dies mid-language. Answer
	// that socket here so the page stays put. Production pages open no such socket.
	const host = new URL(url).host;
	await page.routeWebSocket((u) => u.host === host && u.searchParams.has('token'), () => {});
	// The translation check score rides on the API answer, not on the events.
	const checks = new Map();
	page.on('response', async (res) => {
		if (res.request().method() !== 'POST' || !res.url().includes('/api/tts/speak-in-language')) return;
		const body = await res.json().catch(() => null);
		const code = body?.target?.code;
		if (code) checks.set(code, { score: body.check?.score ?? null, attempts: body.check?.attempts ?? null, translationModel: body.check?.translationModel || body.model || null });
	});
	await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180_000 });
	// The demo marks the avatar ready on agent:ready. Starting earlier times the
	// first language against the avatar's own download and shader compile.
	await page.waitForFunction(() => document.querySelector('agent-3d')?.hasAttribute('data-ready'), null, { timeout: 180_000 });
	await page.waitForSelector('[data-lang-button]', { timeout: 60_000 });
	const offered = await page.$$eval('[data-lang-button]', (els) => els.map((e) => e.dataset.langButton));
	const codes = langFilter ? offered.filter((c) => langFilter.some((l) => l.code === c)) : offered;
	const rows = [];
	for (const [i, code] of codes.entries()) {
		// A line no earlier run has spoken, so the measurement is a cold answer.
		const line = `${LINES[i % LINES.length]} (${Date.now().toString(36)})`;
		await page.fill('[data-line]', line);
		const timing = await page.evaluate(
			(c) =>
				new Promise((resolve) => {
					const el = document.querySelector('agent-3d');
					const started = performance.now();
					const result = { code: c };
					const done = () => {
						el.removeEventListener('speak-language-audio', onAudio);
						el.removeEventListener('speak-language-face', onFace);
						el.removeEventListener('speak-language-error', onError);
						el.removeEventListener('speak-language-end', onEnd);
						resolve(result);
					};
					const onAudio = (e) => {
						if (e.detail.language !== c || result.audioMs != null) return;
						result.audioMs = Math.round(performance.now() - started);
						result.server = e.detail.timings || null;
						result.cached = !!e.detail.cached;
					};
					const onFace = (e) => {
						if (e.detail.language !== c) return;
						const at = Math.round(performance.now() - started);
						if (result.faceMs == null) {
							result.faceMs = at;
							result.faceSource = e.detail.source;
						}
						if (e.detail.source === 'a2f') result.a2fMs = at;
					};
					const onEnd = (e) => {
						if (e.detail.language === c) done();
					};
					const onError = (e) => {
						result.error = e.detail.code;
						done();
					};
					el.addEventListener('speak-language-audio', onAudio);
					el.addEventListener('speak-language-face', onFace);
					el.addEventListener('speak-language-error', onError);
					el.addEventListener('speak-language-end', onEnd);
					document.querySelector(`[data-lang-button="${c}"]`).click();
					setTimeout(() => {
						result.error = result.error || 'timeout';
						done();
					}, 120_000);
				}),
			code,
		);
		Object.assign(timing, checks.get(code) || {});
		console.log(
			`${code.padEnd(3)} first audio ${timing.audioMs ?? '-'} ms  first face frame ${timing.faceMs ?? '-'} ms (${timing.faceSource || '-'})  A2F ${timing.a2fMs ?? '-'} ms  check ${timing.score ?? '-'}${timing.attempts > 1 ? ` after ${timing.attempts} attempts` : ''}${timing.error ? `  ERROR ${timing.error}` : ''}`,
		);
		rows.push(timing);
		await page.waitForFunction(() => !document.querySelector('agent-3d')?.speakingLanguage, null, { timeout: 60_000 }).catch(() => {});
	}
	await browser.close();
	const out = { measuredAt: new Date().toISOString(), url, rows, consoleErrors };
	if (consoleErrors.length) console.log(`console errors: ${consoleErrors.length}\n  ${consoleErrors.join('\n  ')}`);
	if (flag('out')) writeFileSync(flag('out'), JSON.stringify(out, null, '\t') + '\n');
}

if (mode === 'check') await runCheck();
else if (mode === 'browser') await runBrowser();
else {
	console.error('usage: node scripts/measure-multilingual-avatar.mjs check|browser [options]');
	process.exit(1);
}
