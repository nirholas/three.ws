#!/usr/bin/env node
// SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
// SPDX-License-Identifier: Apache-2.0

/**
 * Measure the face on a live blueprint session: audio-to-mouth offset per bot
 * utterance, frame rate, and the blueprint's own voice-to-voice latency.
 *
 *   node integrations/nvidia/nemotron-voice-agent/scripts/measure-sync.mjs \
 *     --page http://127.0.0.1:8765/ --server http://127.0.0.1:7860 \
 *     --dataset ./questions --profile laptop --min-utterances 30 --out laptop.json
 *
 * Chromium's fake microphone plays spoken questions (a directory of 16 kHz
 * mono WAVs; scripts/make-questions.py speaks scripts/questions.txt with
 * Magpie TTS) with silence between them, so the agent hears a real voice and
 * answers through Magpie TTS. On every animation frame the harness samples two
 * things in the page: the RMS of the bot's audio straight off the WebRTC track
 * (before the output-latency delay) and the mouth morph weights the avatar
 * actually applied. Each bot utterance is cut out of the audio level, and
 * web/sync-analysis.js finds the lag that best aligns mouth to audio; the
 * delay from the track to the listener's ear (output latency, plus any
 * --mouth-lead hold-back) is subtracted, so a positive offset means the mouth
 * trails the sound the listener hears. One display frame of scan-out is not
 * included.
 *
 * Profiles: laptop (1440x900, DPR 1) and phone (390x844, DPR 3, touch, CPU
 * throttled 4x through the DevTools protocol). --adapter swiftshader (the
 * default) renders WebGL in software, which measures code paths but not frame
 * rate on a loaded machine; --adapter hardware drives the host's GPU through
 * Vulkan (on a headless NVIDIA Linux host install libnvidia-gl-<driver>-server
 * first, and Playwright's full `chromium` channel is used). The report names
 * the WebGL renderer the page actually got.
 *
 * --clip <file.webm> --clip-seconds 45 also presses the page's Record button
 * and saves the clip it produces (avatar canvas plus both voices).
 *
 * Needs Playwright with Chromium (present in a three.ws checkout).
 */

import { readFileSync, writeFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { bestLag, fpsStats, percentile, resample, summarize, utteranceOffset } from '../web/sync-analysis.js';

const { values: args } = parseArgs({
	options: {
		page: { type: 'string', default: 'http://127.0.0.1:8765/' },
		server: { type: 'string', default: 'http://127.0.0.1:7860' },
		dataset: { type: 'string' },
		profile: { type: 'string', default: 'laptop' },
		'min-utterances': { type: 'string', default: '30' },
		'max-minutes': { type: 'string', default: '12' },
		gap: { type: 'string', default: '10' },
		out: { type: 'string' },
		clip: { type: 'string' },
		'clip-seconds': { type: 'string', default: '45' },
		'clip-after': { type: 'string', default: '8' },
		adapter: { type: 'string', default: 'swiftshader' },
		'mouth-lead': { type: 'string', default: '0' },
	},
});

if (!args.dataset) {
	console.error('measure-sync: --dataset <dir of 16 kHz mono WAV questions> is required');
	process.exit(2);
}

const PROFILES = {
	laptop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, cpuThrottle: 1 },
	phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, cpuThrottle: 4 },
};
const profile = PROFILES[args.profile];
if (!profile) {
	console.error(`measure-sync: --profile must be one of ${Object.keys(PROFILES).join(', ')}`);
	process.exit(2);
}

const minUtterances = Number(args['min-utterances']);
const maxMs = Number(args['max-minutes']) * 60_000;

// ---------------------------------------------------------------------------
// The fake microphone: every dataset question, each followed by silence.

function readPcm16(path) {
	const buf = readFileSync(path);
	let off = 12;
	let rate = 0;
	while (off + 8 <= buf.length) {
		const id = buf.toString('ascii', off, off + 4);
		const size = buf.readUInt32LE(off + 4);
		if (id === 'fmt ') {
			if (buf.readUInt16LE(off + 8) !== 1 || buf.readUInt16LE(off + 10) !== 1 || buf.readUInt16LE(off + 22) !== 16) {
				throw new Error(`${path}: expected mono 16-bit PCM`);
			}
			rate = buf.readUInt32LE(off + 12);
		} else if (id === 'data') {
			return { rate, pcm: buf.subarray(off + 8, off + 8 + size) };
		}
		off += 8 + size + (size & 1);
	}
	throw new Error(`${path}: no data chunk`);
}

function buildMicWav(dir, gapSec) {
	const files = readdirSync(dir).filter((f) => f.endsWith('.wav')).sort();
	if (!files.length) throw new Error(`${dir}: no .wav files`);
	const parts = [];
	let rate = 0;
	const silence = (sec) => Buffer.alloc(Math.round(rate * sec) * 2);
	for (const f of files) {
		const { rate: r, pcm } = readPcm16(join(dir, f));
		if (rate && r !== rate) throw new Error(`${f}: sample rate ${r} differs from ${rate}`);
		rate = r;
		if (!parts.length) parts.push(silence(6));
		parts.push(pcm, silence(gapSec));
	}
	const data = Buffer.concat(parts);
	const header = Buffer.alloc(44);
	header.write('RIFF', 0, 'ascii');
	header.writeUInt32LE(36 + data.length, 4);
	header.write('WAVEfmt ', 8, 'ascii');
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20);
	header.writeUInt16LE(1, 22);
	header.writeUInt32LE(rate, 24);
	header.writeUInt32LE(rate * 2, 28);
	header.writeUInt16LE(2, 32);
	header.writeUInt16LE(16, 34);
	header.write('data', 36, 'ascii');
	header.writeUInt32LE(data.length, 40);
	const path = join(mkdtempSync(join(tmpdir(), 'nva-face-mic-')), 'questions.wav');
	writeFileSync(path, Buffer.concat([header, data]));
	return { path, questions: files.length, seconds: data.length / 2 / rate };
}

// ---------------------------------------------------------------------------
// In-page sampler, installed once the avatar is animating so its frame
// callback runs after the avatar's own (the morphs read are this frame's).

function installSampler() {
	const tf = window.threewsFace;
	const m = (window.__nvaFace = { frames: [], latencies: [], botSpeaking: [], mode: null });
	let ref = null;
	let refSource = null;
	const buf = new Float32Array(256);
	const mouth = () => {
		const cur = tf.avatar._avatar?._morphCurrent || {};
		let s = 0;
		for (const k in cur) if (k.startsWith('viseme_') || k === 'jawOpen') s += cur[k];
		return s;
	};
	const tick = (t) => {
		const src = tf.voice.source;
		if (src && src !== refSource) {
			ref = tf.voice.ctx.createAnalyser();
			ref.fftSize = 256;
			ref.smoothingTimeConstant = 0;
			src.connect(ref);
			refSource = src;
		}
		let level = 0;
		if (ref && src) {
			ref.getFloatTimeDomainData(buf);
			let s = 0;
			for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
			level = Math.sqrt(s / buf.length);
		}
		m.frames.push([t, level, mouth(), tf.voice.heardDelaySec]);
		m.mode = tf.avatar._avatar?._lipsyncMode ?? null;
		requestAnimationFrame(tick);
	};
	requestAnimationFrame(tick);
	const hook = setInterval(() => {
		const c = tf.client;
		if (!c) return;
		clearInterval(hook);
		c.on('serverMessage', (d) => {
			if (d?.type === 'user-bot-latency' && Number.isFinite(d.latency)) m.latencies.push(d.latency);
		});
		c.on('botStartedSpeaking', () => m.botSpeaking.push(['start', performance.now()]));
		c.on('botStoppedSpeaking', () => m.botSpeaking.push(['stop', performance.now()]));
	}, 50);
}

// ---------------------------------------------------------------------------
// Cut bot utterances out of the audio level: speech above the threshold,
// closed by 600 ms of silence, padded 250 ms each side.

function utterances(frames, { threshold = 0.01, closeMs = 600, padMs = 250, minMs = 600 } = {}) {
	const out = [];
	let start = -1;
	let lastLoud = -1;
	for (let i = 0; i < frames.length; i++) {
		const [t, level] = frames[i];
		if (level > threshold) {
			if (start < 0) start = i;
			lastLoud = i;
		} else if (start >= 0 && t - frames[lastLoud][0] > closeMs) {
			out.push([start, lastLoud]);
			start = -1;
		}
	}
	if (start >= 0) out.push([start, lastLoud]);
	return out
		.filter(([a, b]) => frames[b][0] - frames[a][0] >= minMs)
		.map(([a, b]) => {
			const t0 = frames[a][0] - padMs;
			const t1 = frames[b][0] + padMs;
			return frames.filter(([t]) => t >= t0 && t <= t1);
		});
}

function analyse(frames) {
	const results = [];
	for (const seg of utterances(frames)) {
		// From the track to the listener's ear: the play delay plus output latency.
		const heardDelayMs = percentile(seg.map((f) => f[3]), 50) * 1000;
		const series = { t: seg.map((f) => f[0]), level: seg.map((f) => f[1]), mouth: seg.map((f) => f[2]) };
		const r = utteranceOffset(series, { outputLatencyMs: heardDelayMs });
		const entry = {
			startMs: Math.round(seg[0][0]),
			durationMs: Math.round(seg.at(-1)[0] - seg[0][0]),
			heardDelayMs: Math.round(heardDelayMs * 10) / 10,
			mouthMax: Math.round(Math.max(...series.mouth) * 1000) / 1000,
		};
		if (r) Object.assign(entry, { offsetMs: r.offsetMs, lagMs: r.lagMs, r: r.r, frames: r.frames });
		else {
			// Say why: a mouth that never opened, or one that moved out of step.
			const best = series.t.length >= 20
				? bestLag(resample(series.t, series.level, 2).values, resample(series.t, series.mouth, 2).values, 2)
				: { lagMs: Number.NaN, r: Number.NaN };
			Object.assign(entry, { rejected: true, bestLagMs: best.lagMs, r: best.r, frames: series.t.length });
		}
		results.push(entry);
	}
	return results;
}

// ---------------------------------------------------------------------------

const mic = buildMicWav(args.dataset, Number(args.gap));
console.log(`fake microphone: ${mic.questions} questions, ${mic.seconds.toFixed(0)} s, ${mic.path}`);

const ADAPTER_ARGS = {
	swiftshader: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
	hardware: ['--enable-features=Vulkan', '--use-angle=vulkan', '--use-vulkan=native', '--disable-vulkan-surface'],
};
if (!ADAPTER_ARGS[args.adapter]) {
	console.error('measure-sync: --adapter must be swiftshader or hardware');
	process.exit(2);
}
const browser = await chromium.launch({
	args: [
		'--use-fake-ui-for-media-stream',
		'--use-fake-device-for-media-stream',
		`--use-file-for-fake-audio-capture=${mic.path}`,
		'--autoplay-policy=no-user-gesture-required',
		'--ignore-gpu-blocklist',
		...ADAPTER_ARGS[args.adapter],
	],
	...(args.adapter === 'hardware' ? { channel: 'chromium' } : {}),
});
const context = await browser.newContext({
	viewport: profile.viewport,
	deviceScaleFactor: profile.deviceScaleFactor,
	isMobile: profile.isMobile,
	hasTouch: profile.hasTouch,
	permissions: ['microphone'],
});
const page = await context.newPage();
const consoleIssues = [];
page.on('console', (msg) => {
	if (msg.type() === 'error' || msg.type() === 'warning') consoleIssues.push(`${msg.type()}: ${msg.text()}`);
});
page.on('pageerror', (err) => consoleIssues.push(`pageerror: ${err.message}`));
const failedRequests = [];
page.on('requestfailed', (req) => failedRequests.push(`${req.method()} ${req.url()} ${req.failure()?.errorText}`));

if (profile.cpuThrottle > 1) {
	const cdp = await context.newCDPSession(page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuThrottle });
}

const url = new URL(args.page);
url.searchParams.set('server', args.server);
if (Number(args['mouth-lead']) > 0) url.searchParams.set('mouthLead', args['mouth-lead']);
const t0 = Date.now();
await page.goto(url.href, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#stage-skeleton.done', { state: 'attached', timeout: 180_000 });
const avatarLoadMs = Date.now() - t0;
const stageError = await page.locator('#stage-error').isVisible();
if (stageError) throw new Error(`avatar failed: ${await page.locator('#stage-error-text').textContent()}`);
const renderer = await page.evaluate(() => {
	const gl = document.createElement('canvas').getContext('webgl2');
	if (!gl) return 'no WebGL2';
	const ext = gl.getExtension('WEBGL_debug_renderer_info');
	return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
});
console.log(`avatar ready in ${avatarLoadMs} ms (${args.profile}, ${renderer})`);

// Idle frame rate before the call, for the cost of the scene alone.
await page.evaluate(installSampler);
await page.waitForTimeout(5000);
const idleFrames = await page.evaluate(() => window.__nvaFace.frames.map((f) => f[0]));

await page.click('#connect');
await page.waitForSelector('#connect[data-live="true"]', { timeout: 60_000 });
const connectedAt = Date.now();
console.log('connected');

let clipSaved = null;
if (args.clip) {
	await page.waitForTimeout(Number(args['clip-after']) * 1000);
	await page.evaluate(() => {
		window.__nvaClip = new Promise((resolve) =>
			window.addEventListener('threews-face:clip', (e) => resolve(e.detail.blob), { once: true }),
		);
	});
	await page.click('#record');
	await page.waitForTimeout(Number(args['clip-seconds']) * 1000);
	await page.click('#record');
	const size = await page.evaluate(async () => {
		const blob = await window.__nvaClip;
		window.__nvaClipBytes = new Uint8Array(await blob.arrayBuffer());
		return window.__nvaClipBytes.length;
	});
	const chunks = [];
	const step = 2 * 1024 * 1024;
	for (let off = 0; off < size; off += step) {
		const b64 = await page.evaluate(
			([o, n]) => {
				const part = window.__nvaClipBytes.subarray(o, o + n);
				let s = '';
				for (let i = 0; i < part.length; i += 0x8000) s += String.fromCharCode(...part.subarray(i, i + 0x8000));
				return btoa(s);
			},
			[off, step],
		);
		chunks.push(Buffer.from(b64, 'base64'));
	}
	writeFileSync(args.clip, Buffer.concat(chunks));
	clipSaved = { path: args.clip, bytes: size, seconds: Number(args['clip-seconds']) };
	console.log(`clip saved: ${args.clip} (${(size / 1e6).toFixed(1)} MB)`);
}

let results = [];
for (;;) {
	await page.waitForTimeout(15_000);
	const frames = await page.evaluate(() => window.__nvaFace.frames);
	results = analyse(frames);
	const good = results.filter((r) => !r.rejected).length;
	const elapsed = Date.now() - connectedAt;
	console.log(`${Math.round(elapsed / 1000)} s: ${good} measured utterances (${results.length - good} rejected)`);
	if (good >= minUtterances || elapsed > maxMs) break;
	if (!(await page.locator('#connect[data-live="true"]').count())) {
		console.log('the session ended');
		break;
	}
}

const state = await page.evaluate(() => ({
	frames: window.__nvaFace.frames,
	latencies: window.__nvaFace.latencies,
	botSpeaking: window.__nvaFace.botSpeaking,
	mode: window.__nvaFace.mode,
	log: [...document.querySelectorAll('#log li')].map((li) => [li.dataset.who, li.lastChild.textContent]),
}));
await page.click('#connect');
await page.waitForSelector('#connect[data-live="false"]', { timeout: 30_000 });
await browser.close();

const measured = results.filter((r) => !r.rejected);
const callFrames = state.frames.filter(([t]) => t > (state.frames.find(([, l]) => l > 0)?.[0] ?? 0)).map((f) => f[0]);
const report = {
	measuredAt: new Date().toISOString(),
	profile: args.profile,
	profileSettings: profile,
	adapter: args.adapter,
	renderer,
	lipsyncMode: state.mode,
	avatarLoadMs,
	offset: summarize(measured.map((r) => r.offsetMs)),
	correlation: summarize(measured.map((r) => r.r)),
	mouthLeadMs: Number(args['mouth-lead']),
	heardDelayMs: summarize(measured.map((r) => r.heardDelayMs)),
	rejectedUtterances: results.length - measured.length,
	fpsIdle: fpsStats(idleFrames),
	fpsInCall: fpsStats(callFrames),
	voiceToVoiceSeconds: state.latencies.length
		? { n: state.latencies.length, median: percentile(state.latencies, 50), p95: percentile(state.latencies, 95) }
		: null,
	botTurns: state.botSpeaking.filter(([k]) => k === 'start').length,
	transcript: state.log,
	clip: clipSaved,
	consoleIssues,
	failedRequests,
	utterances: results,
};
if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
console.log(
	JSON.stringify(
		{
			profile: report.profile,
			mouthLeadMs: report.mouthLeadMs,
			lipsyncMode: report.lipsyncMode,
			offset: report.offset,
			fpsIdle: report.fpsIdle,
			fpsInCall: report.fpsInCall,
			voiceToVoiceSeconds: report.voiceToVoiceSeconds,
			consoleIssues: consoleIssues.length,
			failedRequests: failedRequests.length,
		},
		null,
		2,
	),
);
