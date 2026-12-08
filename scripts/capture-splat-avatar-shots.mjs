#!/usr/bin/env node
// capture-splat-avatar-shots: play a splat avatar in the real <agent-3d> element
// with each canonical clip (the `clip` attribute) and capture what the browser
// draws, together with the arm pose at the moment of each capture: shoulder
// elevation (upper arm against straight down) and elbow flexion (0 = straight).
// Per clip it keeps the frame with the most arm motion, so the stills show the
// splats following a bent elbow and a raised shoulder, and writes every frame's
// numbers to <prefix>-shots.json.
//
// Needs a dev server serving the repo (default http://localhost:4897). With the
// default software adapter, headless Chromium renders Spark on SwiftShader, about
// a frame every 0.3 to 1 s on an idle machine and far slower on a loaded one;
// --adapter hardware drives a real GPU (host setup in scripts/lib/bench-browser.mjs).
// Captures are spaced in real time, so the clips play at their real speed.
//
// Usage:
//   node scripts/capture-splat-avatar-shots.mjs
//     (the stock avatar, .cache/splat-avatars/default.splat-avatar.glb, into docs/images/splat-avatars/)
//   node scripts/capture-splat-avatar-shots.mjs --src /.cache/splat-avatars/sample7.gvrm --out <dir>
//     (a public sample: write it outside the repo, renders of real people are never committed)
//   --clips idle,walk,wave   --frames 10   --interval 900   --base http://localhost:4897
//   --adapter swiftshader|hardware

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { launchBenchBrowser } from './lib/bench-browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BACKGROUND = '#ecebe8';
// Share of the frame (alpha > 240) a drawn avatar covers at the harness framing; the shadow alone stays under 1%.
const MIN_COVERAGE = 0.03;
const CONSENT = JSON.stringify({ analytics: 'denied', ts: '2026-12-05T00:00:00.000Z', v: 1 });

function parseArgs(argv) {
	const o = {
		base: 'http://localhost:4897',
		src: '/.cache/splat-avatars/default.splat-avatar.glb',
		out: join(ROOT, 'docs', 'images', 'splat-avatars'),
		clips: ['idle', 'walk', 'wave'],
		frames: 10,
		interval: 900,
		prefix: null,
		adapter: 'swiftshader',
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const v = () => argv[++i];
		if (a === '--base') o.base = v().replace(/\/+$/, '');
		else if (a === '--src') o.src = v();
		else if (a === '--out') o.out = resolve(v());
		else if (a === '--clips') o.clips = v().split(',').map((s) => s.trim()).filter(Boolean);
		else if (a === '--frames') o.frames = Number(v());
		else if (a === '--interval') o.interval = Number(v());
		else if (a === '--prefix') o.prefix = v();
		else if (a === '--adapter') o.adapter = v();
		else throw new Error(`unknown option ${a}`);
	}
	o.prefix ||= o.src.split('/').pop().replace(/\.(splat-avatar\.glb|glb|gvrm)$/, '');
	return o;
}

// Runs in the page: the posed rig's arm angles, in degrees, plus the runtime state.
function armPose() {
	const v = document.getElementById('a3d')?._viewer;
	const rt = v?._splatAvatar?.runtime;
	if (!rt) return null;
	const byName = new Map(rt.bones.map((b) => [b.name, b]));
	const at = (name) => {
		const b = byName.get(name);
		if (!b) return null;
		b.updateWorldMatrix(true, false);
		const e = b.matrixWorld.elements;
		return [e[12], e[13], e[14]];
	};
	const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	const ang = (a, b) => {
		const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b));
		return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
	};
	const side = (s) => {
		const sh = at(`${s}Arm`), el = at(`${s}ForeArm`), wr = at(`${s}Hand`);
		if (!sh || !el || !wr) return null;
		return { shoulder: ang(sub(el, sh), [0, -1, 0]), elbow: ang(sub(el, sh), sub(wr, el)) };
	};
	const leftUp = at('LeftUpLeg'), leftFoot = at('LeftFoot'), rightFoot = at('RightFoot');
	return {
		time: performance.now(),
		left: side('Left'),
		right: side('Right'),
		stride: leftFoot && rightFoot ? Math.hypot(leftFoot[0] - rightFoot[0], leftFoot[2] - rightFoot[2]) : null,
		hips: leftUp ? leftUp[1] : null,
		splats: rt.count,
		bones: rt.bones.length,
		sparkMounted: !!rt.mesh?.skinning,
		action: v.animationManager?.currentName || v.animationManager?.current?.name || null,
	};
}

// Runs in the page: draw the current pose and read the canvas back in the same
// task, while the drawing buffer is still valid. A compositor screenshot waits
// for a presented frame, which on a loaded software-GL machine can take minutes.
// Also returns the share of the frame the avatar covers: Spark sorts splats in a
// worker, so the first frames after load can hold nothing but the ground shadow.
function readCanvas() {
	const v = document.getElementById('a3d')._viewer;
	v.render(0);
	const canvas = v.renderer.domElement;
	const probe = document.createElement('canvas');
	probe.width = 160;
	probe.height = 160;
	const ctx = probe.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(canvas, 0, 0, 160, 160);
	const px = ctx.getImageData(0, 0, 160, 160).data;
	let solid = 0;
	for (let i = 3; i < px.length; i += 4) if (px[i] > 240) solid++;
	return { png: canvas.toDataURL('image/png'), coverage: solid / (160 * 160) };
}

const round = (n) => (typeof n === 'number' ? Math.round(n * 10) / 10 : n);
const motion = (p) => Math.max(p.left?.elbow ?? 0, p.right?.elbow ?? 0) + Math.max(p.left?.shoulder ?? 0, p.right?.shoulder ?? 0) * 0.5 + (p.stride ?? 0) * 100;

export async function captureShots(opts) {
	await mkdir(opts.out, { recursive: true });
	const browser = await launchBenchBrowser({ adapter: opts.adapter });
	const step = (msg) => console.error(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
	const report = { src: opts.src, capturedAt: new Date().toISOString(), adapter: null, clips: {} };
	try {
		for (const clip of opts.clips) {
			const context = await browser.newContext({ viewport: { width: 640, height: 640 }, deviceScaleFactor: 1 });
			await context.addInitScript((c) => localStorage.setItem('threews:cookie-consent', c), CONSENT);
			// No hot reload: on a shared tree any other edit would reload the page mid-capture.
			// The dev client's socket is answered locally and never reaches Vite, so it stays open and silent.
			await context.routeWebSocket(/^wss?:\/\/[^/]+\/(\?token=.*)?$/, () => {});
			const page = await context.newPage();
			const errors = [];
			const warnings = [];
			page.on('console', (m) => {
				if (m.type() === 'error') errors.push(m.text());
				if (m.type() === 'warning') warnings.push(m.text());
			});
			page.on('pageerror', (e) => errors.push(e.message));
			const url = `${opts.base}/agent-3d-splat-avatar-harness.html?src=${encodeURIComponent(opts.src)}&clip=${encodeURIComponent(clip)}`;
			const t0 = Date.now();
			step(`${clip}: loading ${opts.src}`);
			// Generous: on a loaded shared machine the first navigation alone can take minutes.
			await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 300_000 });
			await page.waitForFunction(() => document.getElementById('a3d')?._viewer?._splatAvatar?.runtime, null, { timeout: 300_000 }).catch((err) => {
				throw new Error(`${clip}: the splat runtime never mounted (${err.message.split('\n')[0]}); page errors: ${errors.slice(0, 5).join(' | ') || 'none'}`);
			});
			const loadMs = Date.now() - t0;
			step(`${clip}: runtime up after ${Math.round(loadMs / 1000)} s, waiting for the splats to draw`);
			report.adapter ||= await page.evaluate(() => {
				const gl = document.createElement('canvas').getContext('webgl2');
				const ext = gl?.getExtension('WEBGL_debug_renderer_info');
				return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER) || 'no webgl2';
			});
			// Wait for the first frame with the splats drawn, not just the shadow.
			const drawnBy = Date.now() + 180_000;
			while ((await page.evaluate(readCanvas)).coverage < MIN_COVERAGE) {
				if (Date.now() > drawnBy) throw new Error(`${clip}: the splats never drew (${opts.src})`);
				await page.waitForTimeout(500);
			}
			step(`${clip}: first drawn frame after ${Math.round((Date.now() - t0) / 1000)} s`);
			const frames = [];
			for (let f = 0; f < opts.frames; f++) {
				await page.waitForTimeout(opts.interval);
				const pose = await page.evaluate(armPose);
				const shot = await page.evaluate(readCanvas);
				frames.push({ pose, coverage: shot.coverage, png: Buffer.from(shot.png.split(',')[1], 'base64') });
				step(`${clip}: frame ${f + 1}/${opts.frames}`);
			}
			const drawn = frames.filter((fr) => fr.coverage >= MIN_COVERAGE);
			if (!drawn.length) throw new Error(`${clip}: no captured frame shows the splats`);
			const best = drawn.reduce((a, b) => (motion(b.pose) > motion(a.pose) ? b : a));
			const file = join(opts.out, `${opts.prefix}-${clip}.webp`);
			// The canvas is transparent; flatten it onto a light neutral so dark clothing reads.
			await sharp(best.png).flatten({ background: BACKGROUND }).resize(640, 640, { fit: 'inside' }).webp({ quality: 82 }).toFile(file);
			report.clips[clip] = {
				file: relative(ROOT, file),
				loadMs,
				splats: best.pose.splats,
				bones: best.pose.bones,
				sparkMounted: best.pose.sparkMounted,
				chosenFrame: frames.indexOf(best),
				frames: frames.map(({ pose, coverage }) => ({
					t: round((pose.time - frames[0].pose.time) / 1000),
					leftShoulder: round(pose.left?.shoulder), leftElbow: round(pose.left?.elbow),
					rightShoulder: round(pose.right?.shoulder), rightElbow: round(pose.right?.elbow),
					stride: round((pose.stride ?? 0) * 100),
				})),
				consoleErrors: errors,
				consoleWarnings: warnings,
			};
			await context.close();
			console.log(`${clip}: ${relative(ROOT, file)} (frame ${frames.indexOf(best)} of ${frames.length}), ${errors.length} errors, ${warnings.length} warnings`);
		}
	} finally {
		await browser.close();
	}
	await writeFile(join(opts.out, `${opts.prefix}-shots.json`), `${JSON.stringify(report, null, '\t')}\n`);
	return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	captureShots(parseArgs(process.argv.slice(2))).catch((err) => {
		console.error(`capture-splat-avatar-shots: ${err.message}`);
		process.exit(1);
	});
}
