#!/usr/bin/env node
// Films the Raptor Grok built (scripts/grok-raptor-run.mjs) for the X post.
//
//   1. Cards: the prompt, and the closing credit.
//   2. Montage: Grok's own screenshots, round by round, each captioned with the
//      round number, so round 1 and the last round sit in the same video.
//   3. Cinematic: the final scene.js rendered frame by frame (exact timing at
//      any render speed) through the stage's raptorStage.frame() hook: orbit,
//      exploded view, reassembly, with the gimbal and plume running.
//   4. Exports: the engine as GLB (AR, viewers) and STL (printing).
//
// Usage: node scripts/grok-raptor-film.mjs [--fps 30] [--seconds 14] [--size 1080x1350]
// Needs ffmpeg and Playwright's Chromium. Spends nothing.
// Writes marketing/grok-raptor/film/{raptor-x.mp4, cinematic.mp4, montage.mp4, poster.png, raptor.glb, raptor.stl}.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const FPS = Number(arg('--fps', '30'));
const SECONDS = Number(arg('--seconds', '14'));
const [W, H] = arg('--size', '1080x1350').split('x').map(Number);
const PORT = Number(arg('--port', '5198'));
const stage = path.join(repo, 'marketing/grok-raptor/stage');
const run = path.join(repo, 'marketing/grok-raptor/run');
const film = path.join(repo, 'marketing/grok-raptor/film');
const work = path.join(film, '.frames');
const threeDir = [path.join(repo, 'node_modules/three'), path.join(repo, '../three.ws/node_modules/three')].find((d) => fs.existsSync(path.join(d, 'build/three.module.js')));

function ffmpeg(args) {
	const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
	if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}`);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
function serve() {
	const server = http.createServer((req, res) => {
		const u = new URL(req.url, `http://127.0.0.1:${PORT}/`);
		const three = u.pathname.startsWith('/three/');
		const base = three ? threeDir : stage;
		const file = path.join(base, three ? u.pathname.slice(7) : u.pathname === '/' ? 'index.html' : u.pathname.slice(1));
		if (!path.resolve(file).startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((r) => server.listen(PORT, '127.0.0.1', () => r(server)));
}

const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

// Camera and explode timeline for the cinematic, t in seconds.
function shotAt(t) {
	const azimuth = 0.6 + (t / SECONDS) * Math.PI * 1.15;
	const elevation = 0.18 + 0.12 * Math.sin((t / SECONDS) * Math.PI);
	let explode = 0;
	if (t > 4 && t <= 7) explode = ease((t - 4) / 3);
	else if (t > 7 && t <= 10) explode = 1;
	else if (t > 10 && t <= 12.5) explode = 1 - ease((t - 10) / 2.5);
	const distance = 1.55 + 0.35 * explode;
	return { azimuth, elevation, explode, distance };
}

const CARD_CSS = `html,body{margin:0;width:${W}px;height:${H}px;background:#05060a;color:#eef0f6;font-family:Inter,ui-sans-serif,system-ui,sans-serif;display:grid;place-items:center}
main{width:${W - 160}px}.k{font-size:30px;letter-spacing:.14em;text-transform:uppercase;color:#8a93a8;margin-bottom:28px}
.p{font-size:54px;line-height:1.22;font-weight:650}.s{margin-top:36px;font-size:30px;color:#9aa3b8;line-height:1.4}
.b{position:absolute;left:80px;bottom:72px;font-size:28px;color:#6b7386}`;

async function card(page, file, html) {
	await page.setContent(`<!doctype html><style>${CARD_CSS}</style>${html}`);
	await page.screenshot({ path: file });
}

async function main() {
	if (!threeDir) throw new Error('three.js not found in node_modules');
	const transcript = JSON.parse(fs.readFileSync(path.join(run, 'transcript.json'), 'utf8'));
	fs.rmSync(work, { recursive: true, force: true });
	fs.mkdirSync(path.join(work, 'cine'), { recursive: true });
	fs.mkdirSync(path.join(work, 'montage'), { recursive: true });

	const server = await serve();
	const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
	try {
		const page = await browser.newPage({ viewport: { width: W, height: H } });

		// 1. Cards.
		const rounds = fs.readdirSync(path.join(run, 'rounds')).filter((f) => /^\d+\.(png|jpeg|webp)$/.test(f)).sort();
		await card(page, path.join(work, 'intro.png'), `<main><div class="k">One prompt to Grok</div><div class="p">"Build a SpaceX Raptor 3 rocket engine in three.js. Look at your own renders and fix what's wrong."</div><div class="s">No 3D software. No human edits. Grok checked its own work with three.ws tools.</div></main>`);
		await card(page, path.join(work, 'outro.png'), `<main><div class="k">Built by Grok in ${Math.max(1, Math.round(rounds.length / 2))} rounds</div><div class="p">Spin it, explode it, see it on your desk in AR, print it.</div><div class="s">three.ws 3D Toolkit: open source MCP tools that give Grok eyes for 3D.</div></main><div class="b">three.ws</div>`);

		// 2. Montage: each screenshot Grok took, letterboxed into the frame with its round label.
		const heroShots = rounds.filter((_, i) => i % 2 === 0);
		for (const [i, f] of heroShots.entries()) {
			const img = fs.readFileSync(path.join(run, 'rounds', f)).toString('base64');
			const mime = f.endsWith('png') ? 'image/png' : f.endsWith('webp') ? 'image/webp' : 'image/jpeg';
			const last = i === heroShots.length - 1;
			await card(page, path.join(work, 'montage', `${String(i).padStart(3, '0')}.png`), `<div style="position:absolute;inset:0;display:grid;place-items:center"><img src="data:${mime};base64,${img}" style="width:${W}px;height:auto"></div><div style="position:absolute;left:64px;top:64px;font-size:44px;font-weight:700">Round ${i + 1}${last ? ' (final)' : ''}</div><div style="position:absolute;left:64px;top:122px;font-size:26px;color:#9aa3b8">what Grok saw through screenshot_scene</div>`);
		}

		// 3. Cinematic, frame by frame.
		await page.goto(`http://127.0.0.1:${PORT}/?record=1`, { waitUntil: 'load' });
		await page.waitForFunction(() => window.raptorStage, null, { timeout: 120_000 });
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		const cdp = await page.context().newCDPSession(page);
		const total = Math.round(SECONDS * FPS);
		for (let f = 0; f < total; f++) {
			const t = f / FPS;
			await page.evaluate(([tt, s]) => window.raptorStage.frame(tt, s), [t + 1, shotAt(t)]);
			const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
			fs.writeFileSync(path.join(work, 'cine', `${String(f).padStart(4, '0')}.png`), Buffer.from(data, 'base64'));
			if (f % 30 === 0) process.stderr.write(`cinematic frame ${f}/${total}\n`);
		}
		if (errors.length) throw new Error(`page errors while filming: ${errors.join('; ')}`);
		fs.copyFileSync(path.join(work, 'cine', `${String(Math.round(2.5 * FPS)).padStart(4, '0')}.png`), path.join(film, 'poster.png'));

		// 4. Exports.
		const glb = await page.evaluate(async () => Array.from(new Uint8Array(await window.raptorStage.exportGLB())));
		fs.writeFileSync(path.join(film, 'raptor.glb'), Buffer.from(glb));
		const stl = await page.evaluate(() => {
			const v = window.raptorStage.exportSTL();
			return Array.from(new Uint8Array(v.buffer ?? v));
		});
		fs.writeFileSync(path.join(film, 'raptor.stl'), Buffer.from(stl));
	} finally {
		await browser.close();
		server.close();
	}

	// Encode: cinematic, montage (0.9 s a round), cards (2.5 s), then join.
	const enc = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'slow', '-crf', '18', '-r', String(FPS)];
	ffmpeg(['-framerate', String(FPS), '-i', path.join(work, 'cine/%04d.png'), ...enc, path.join(film, 'cinematic.mp4')]);
	ffmpeg(['-framerate', String(1 / 0.9), '-i', path.join(work, 'montage/%03d.png'), '-vf', `fps=${FPS}`, ...enc, path.join(film, 'montage.mp4')]);
	for (const c of ['intro', 'outro']) ffmpeg(['-loop', '1', '-t', '2.5', '-i', path.join(work, `${c}.png`), '-vf', `fps=${FPS}`, ...enc, path.join(work, `${c}.mp4`)]);
	const list = path.join(work, 'list.txt');
	fs.writeFileSync(list, ['intro.mp4', '../montage.mp4', '../cinematic.mp4', 'outro.mp4'].map((f) => `file '${path.join(work, f)}'`).join('\n'));
	ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, ...enc, '-movflags', '+faststart', path.join(film, 'raptor-x.mp4')]);
	fs.rmSync(work, { recursive: true, force: true });
	process.stderr.write(`wrote ${path.relative(repo, film)}/raptor-x.mp4 (+ cinematic.mp4, montage.mp4, poster.png, raptor.glb, raptor.stl); run cost $${transcript.usage.costUsd}\n`);
}

await main();
