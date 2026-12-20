#!/usr/bin/env node
// Render the multilingual Grok lip sync film from the recorded Grok takes.
//
//   node scripts/demos/grok-lipsync-languages/render.mjs [--out file.mp4] [--fps 30]
//        [--width 1080] [--height 1350] [--stills 2.0,9.5] [--limit seconds]
//        [--workers 4] [--avatar public/avatars/<file>.glb]
//
// Reads data/demos/grok-lipsync-languages/lines.json and the takes that
// fetch-takes.mjs saved next to it (audio plus xAI's character timestamps),
// lays the lines out on one timeline, films stage.html one frame at a time in
// headless Chromium, and muxes the frames with the takes' own audio. No network
// call leaves this machine: the stage is served from 127.0.0.1 and the voice
// is already recorded. --stills writes PNGs at those times instead of a film.

import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, existsSync, createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const DATA = join(ROOT, 'data/demos/grok-lipsync-languages');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};
const FPS = Number(flag('fps', 30));
const WIDTH = Number(flag('width', 1080));
const HEIGHT = Number(flag('height', 1350));
const OUT = resolve(ROOT, flag('out', 'public/x-media/grok-lipsync-languages/film.mp4'));
const STILLS = flag('stills', '') ? flag('stills', '').split(',').map(Number) : null;
const LIMIT = flag('limit', '') ? Number(flag('limit', '')) : null;
const WORKERS = Math.max(1, Number(flag('workers', 4)));
const AVATAR = flag('avatar', '');

// Timeline layout, in seconds.
const LEAD = 0.8; // idle before the first line
const GAP = 0.55; // between lines
const OUTRO_AFTER = 0.9; // after the last line, before the end card
const OUTRO_HOLD = 3.4; // the end card

function loadPlan() {
	const cfg = JSON.parse(readFileSync(join(DATA, 'lines.json'), 'utf8'));
	let t = LEAD;
	const segments = cfg.lines.map((line, index) => {
		const takePath = join(DATA, 'takes', `${line.id}.json`);
		if (!existsSync(takePath)) throw new Error(`missing take ${takePath}: run fetch-takes.mjs first`);
		const take = JSON.parse(readFileSync(takePath, 'utf8'));
		const ts = take.audio_timestamps;
		if (!ts?.graph_chars?.length) throw new Error(`take ${line.id} has no character timestamps`);
		const seg = {
			id: line.id,
			language: line.language,
			label: line.label,
			text: line.text,
			gloss: line.language.startsWith('en') ? '' : line.subtitle,
			chars: ts.graph_chars,
			times: ts.graph_times,
			duration: Number(take.duration),
			start: t,
			tail: GAP,
			dot: index < cfg.lines.length - 1,
			audio: take.audio,
			contentType: take.content_type,
		};
		t += seg.duration + GAP;
		return seg;
	});
	const last = segments.at(-1);
	const outroStart = last.start + last.duration + OUTRO_AFTER;
	const total = outroStart + OUTRO_HOLD;
	const languageCount = new Set(segments.map((s) => s.language.split('-')[0])).size;
	return { avatar: `/${AVATAR || cfg.avatar}`, voice: cfg.voice, width: WIDTH, height: HEIGHT, segments, outroStart, total, languageCount };
}

const TYPES = {
	'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm',
	'.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp',
};

function serve() {
	const server = createServer((req, res) => {
		const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		const file = resolve(ROOT, `.${path}`);
		if (!(file === ROOT || file.startsWith(ROOT + sep)) || !existsSync(file) || !statSync(file).isFile()) {
			res.writeHead(404).end();
			return;
		}
		res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
		createReadStream(file).pipe(res);
	});
	return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

function audioTrack(plan, work) {
	const inputs = [];
	const filters = [];
	plan.segments.forEach((seg, i) => {
		const file = join(work, `take-${seg.id}.mp3`);
		writeFileSync(file, Buffer.from(seg.audio, 'base64'));
		inputs.push('-i', file);
		const ms = Math.round(seg.start * 1000);
		filters.push(`[${i}:a]aresample=48000,adelay=${ms}|${ms}[a${i}]`);
	});
	const mix = `${plan.segments.map((_, i) => `[a${i}]`).join('')}amix=inputs=${plan.segments.length}:normalize=0,apad=whole_dur=${plan.total.toFixed(3)},loudnorm=I=-16:TP=-1.5:LRA=11[out]`;
	const wav = join(work, 'voice.wav');
	const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', [...filters, mix].join(';'), '-map', '[out]', '-ac', '2', '-ar', '48000', '-t', plan.total.toFixed(3), wav]);
	if (r.status !== 0) throw new Error(`ffmpeg audio failed: ${r.stderr}`);
	return wav;
}

// One stage = one browser process, so each worker gets its own SwiftShader.
async function openStage(base, stagePlan, problems) {
	const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--font-render-hinting=none'] });
	const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
	// The first frame compiles every skinning and PMREM shader in software.
	page.setDefaultTimeout(300_000);
	page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`); });
	page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
	await page.goto(`${base}/scripts/demos/grok-lipsync-languages/stage.html`, { waitUntil: 'load' });
	await page.waitForFunction(() => typeof window.setupStage === 'function');
	const info = await page.evaluate((p) => window.setupStage(p), stagePlan);
	await page.evaluate(() => document.fonts.ready.then(() => true));
	return { browser, page, info };
}

async function main() {
	const plan = loadPlan();
	const total = LIMIT ? Math.min(LIMIT, plan.total) : plan.total;
	const server = await serve();
	const base = `http://127.0.0.1:${server.address().port}`;
	const problems = [];
	const stagePlan = { ...plan, segments: plan.segments.map(({ audio, contentType, ...s }) => s) };
	const stages = await Promise.all(Array.from({ length: STILLS ? 1 : WORKERS }, () => openStage(base, stagePlan, problems)));
	const { info } = stages[0];
	const inexact = info.exact.filter((s) => !s.exact);
	if (inexact.length) throw new Error(`these takes fell back to estimated timing: ${inexact.map((s) => s.id).join(', ')}`);
	console.log(`plan: ${plan.segments.length} lines, ${plan.languageCount} languages, ${plan.total.toFixed(2)} s, avatar ${plan.avatar}; mouth keys per line ${info.exact.map((s) => `${s.id}=${s.keys}`).join(' ')}`);
	if (info.morphs) console.log('mouth target:', JSON.stringify(info.morphs));

	mkdirSync(dirname(OUT), { recursive: true });
	if (STILLS) {
		const { page } = stages[0];
		for (const t of STILLS) {
			await page.evaluate((x) => window.renderAt(x), t);
			const file = OUT.replace(/\.mp4$/, '') + `-still-${t.toFixed(2)}.png`;
			await page.screenshot({ path: file });
			console.log('still', file);
		}
	} else {
		const work = mkdtempSync(join(tmpdir(), 'grok-lipsync-'));
		const wav = audioTrack(plan, work);
		const frames = Math.round(total * FPS);
		const per = Math.ceil(frames / stages.length);
		const started = Date.now();
		let done = 0;
		await Promise.all(stages.map(async ({ page }, w) => {
			for (let f = w * per; f < Math.min(frames, (w + 1) * per); f++) {
				await page.evaluate((x) => window.renderAt(x), f / FPS);
				await page.screenshot({ type: 'png', path: join(work, `frame-${String(f).padStart(5, '0')}.png`) });
				done++;
				if (done % FPS === 0) process.stdout.write(`\rframe ${done}/${frames}  ${((Date.now() - started) / 1000).toFixed(0)} s`);
			}
		}));
		const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(work, 'frame-%05d.png'), '-i', wav,
			'-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart',
			'-c:a', 'aac', '-b:a', '192k', '-shortest', OUT]);
		rmSync(work, { recursive: true, force: true });
		if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
		console.log(`\nwrote ${OUT} (${(statSync(OUT).size / 1e6).toFixed(1)} MB, ${frames} frames, ${((Date.now() - started) / 60000).toFixed(1)} min)`);
	}
	await Promise.all(stages.map(({ browser }) => browser.close()));
	server.close();
	if (problems.length) {
		console.error(`console problems on the stage:\n${[...new Set(problems)].join('\n')}`);
		process.exitCode = 1;
	}
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
