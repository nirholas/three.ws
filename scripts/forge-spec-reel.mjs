#!/usr/bin/env node
/**
 * forge-spec-reel.mjs: render Forge Reel's "Spec sheet" shot of any GLB to a
 * frame-exact H.264 MP4 (plus a hero PNG), for posts and pages.
 *
 * It is the same picture the Reel button on /forge records in the browser:
 * the camera track comes from REEL_PRESETS in src/forge-reel.js and every frame
 * is drawn by renderSpecFrame in src/shared/spec-sheet.js. The difference is
 * how frames are captured. The browser path uses MediaRecorder in real time;
 * this host has no GPU, so WebGL runs in SwiftShader at a few frames a second
 * and a real-time capture would stutter. Here each frame is rendered on demand,
 * read back as a PNG and handed to ffmpeg, so the file plays back at a smooth
 * 30 fps no matter how long a frame took.
 *
 * The GLB and the source image are fetched by Node and served to the page from
 * its own origin, so no CORS header on the host can taint the canvas.
 *
 * Usage:
 *   node scripts/forge-spec-reel.mjs --glb <url-or-path> --out docs/img/spec-reel/fighter.mp4 \
 *     [--source <image url-or-path>] [--source-kind reference|photo] [--engine "TRELLIS (self-host)"] \
 *     [--seconds 12] [--size 1920x1080] [--fps 30] [--preview]
 *
 *   --preview   write three PNGs (wire, sweep, surface) next to --out instead of a video
 *
 * Doc: docs/forge.md (Reel, "Spec sheet: the model and its real numbers")
 */

import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const arg = (name, def = null) => {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : def;
};
const flag = (name) => process.argv.includes(`--${name}`);

const glbArg = arg('glb');
if (!glbArg) {
	console.error('Usage: node scripts/forge-spec-reel.mjs --glb <url-or-path> --out <file.mp4> [--source <img>] [--engine <label>]');
	process.exit(2);
}
const out = resolve(arg('out', 'spec-reel.mp4'));
const sourceArg = arg('source');
const sourceKind = arg('source-kind', 'reference') === 'photo' ? 'photo' : 'reference';
const engine = arg('engine');
const fps = Number(arg('fps', 30)) || 30;
const seconds = Number(arg('seconds', 12)) || 12;
const [W, H] = String(arg('size', '1920x1080'))
	.split('x')
	.map((n) => Math.max(256, Number(n) || 0));
const preview = flag('preview');

async function readBytes(ref) {
	if (/^https?:\/\//i.test(ref)) {
		const res = await fetch(ref, { signal: AbortSignal.timeout(120_000) });
		if (!res.ok) throw new Error(`GET ${ref} answered ${res.status}`);
		return { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
	}
	const path = resolve(ref);
	if (!existsSync(path)) throw new Error(`${ref} does not exist`);
	return { bytes: readFileSync(path), type: '' };
}

const imageType = (ref, type) => {
	if (type.startsWith('image/')) return type.split(';')[0];
	const ext = extname(String(ref).split('?')[0]).toLowerCase();
	return { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[ext] || 'image/png';
};

const glb = await readBytes(glbArg);
const source = sourceArg ? await readBytes(sourceArg) : null;
console.log(`model ${(glb.bytes.length / 1048576).toFixed(1)} MB${source ? `, source image ${(source.bytes.length / 1024).toFixed(0)} KB` : ''}`);

const vite = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await vite.listen();
const origin = vite.resolvedUrls.local[0].replace(/\/$/, '');

const browser = await chromium.launch({
	args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let exitCode = 0;
try {
	const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
	page.on('pageerror', (err) => console.error(`page error: ${err.message}`));
	await page.route(`${origin}/__spec-reel/host.html`, (route) =>
		route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>spec reel</title><body></body>' }),
	);
	await page.route(`${origin}/__spec-reel/model.glb`, (route) =>
		route.fulfill({ contentType: 'model/gltf-binary', body: glb.bytes }),
	);
	if (source) {
		await page.route(`${origin}/__spec-reel/source`, (route) =>
			route.fulfill({ contentType: imageType(sourceArg, source.type), body: source.bytes }),
		);
	}
	await page.goto(`${origin}/__spec-reel/host.html`);

	const stats = await page.evaluate(
		async ({ W, H, engine, hasSource, sourceKind }) => {
			const { createModelStage } = await import('/src/shared/model-stage.js');
			const { REEL_PRESETS, SPEC_ACCENT } = await import('/src/forge-reel.js');
			const sheet = await import('/src/shared/spec-sheet.js');
			const stage = await createModelStage('/__spec-reel/model.glb', { width: W, height: H });
			let image = null;
			if (hasSource) {
				image = new Image();
				image.src = '/__spec-reel/source';
				await image.decode();
			}
			const canvas = document.createElement('canvas');
			canvas.width = W;
			canvas.height = H;
			const preset = REEL_PRESETS.find((p) => p.id === 'spec');
			const info = stage.inspect();
			const spec = {
				track: sheet.fitTrack(stage, preset.track),
				stats: info,
				engine: engine || null,
				source: image ? { image, kind: sourceKind } : null,
				accent: SPEC_ACCENT,
			};
			const ctx = canvas.getContext('2d');
			window.__frame = (t) => {
				sheet.renderSpecFrame(stage, ctx, t, spec);
				return canvas.toDataURL('image/png');
			};
			return {
				triangles: info.triangles,
				vertices: info.vertices,
				meshes: info.meshes,
				textures: info.textures.map((t) => ({ slot: t.slot, width: t.width, height: t.height })),
				lines: sheet.specLines({ stats: info, engine }),
				heroT: preset.heroT,
			};
		},
		{ W, H, engine, hasSource: Boolean(source), sourceKind },
	);
	console.log(stats.lines.join('\n'));

	mkdirSync(dirname(out), { recursive: true });
	const writeFrame = async (t, file) => {
		const url = await page.evaluate((x) => window.__frame(x), t);
		writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
	};

	const stem = join(dirname(out), basename(out, extname(out)));
	await writeFrame(stats.heroT, `${stem}-hero.png`);
	if (preview) {
		for (const [name, t] of [['wire', 0.1], ['sweep', 0.35], ['surface', 0.8]]) {
			await writeFrame(t, `${stem}-${name}.png`);
		}
		console.log(`preview frames written next to ${out}`);
	} else {
		const framesDir = join(dirname(out), `.${basename(out, extname(out))}-frames`);
		rmSync(framesDir, { recursive: true, force: true });
		mkdirSync(framesDir, { recursive: true });
		const frames = Math.max(2, Math.round(seconds * fps));
		const started = Date.now();
		for (let i = 0; i < frames; i++) {
			await writeFrame(i / frames, join(framesDir, `${String(i).padStart(5, '0')}.png`));
			if (i % 30 === 29 || i === frames - 1) {
				const per = (Date.now() - started) / (i + 1);
				console.log(`frame ${i + 1}/${frames}, ${(per / 1000).toFixed(2)} s per frame`);
			}
		}
		execFileSync(
			'ffmpeg',
			['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(framesDir, '%05d.png'),
				'-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', out],
			{ stdio: 'inherit' },
		);
		rmSync(framesDir, { recursive: true, force: true });
		console.log(`wrote ${out}`);
	}
	writeFileSync(`${stem}.json`, `${JSON.stringify({ glb: glbArg, source: sourceArg, engine, size: `${W}x${H}`, fps, seconds, ...stats }, null, '\t')}\n`);
} catch (err) {
	console.error(err?.stack || err);
	exitCode = 1;
} finally {
	await browser.close();
	await vite.close();
}
process.exit(exitCode);
