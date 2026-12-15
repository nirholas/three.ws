#!/usr/bin/env node
/**
 * Forge clip: turn a 3D model into a looping turntable video for social posts.
 *
 *   node scripts/forge-clip.mjs --glb public/avatars/fox.glb
 *   node scripts/forge-clip.mjs --glb https://example.com/model.glb --format all --caption "Made with three.ws Forge"
 *   node scripts/forge-clip.mjs --job <forge job id>                 # a finished Forge job; needs no account
 *   THREEWS_API_KEY=... node scripts/forge-clip.mjs --prompt "a brass diving helmet"
 *   THREEWS_API_KEY=... node scripts/forge-clip.mjs --image-url https://example.com/photo.jpg
 *
 * Options: --format square|portrait|landscape|all (default square), --seconds 6,
 * --fps 30, --bg #0b0e14, --caption "<text>", --name <file stem>,
 * --out marketing/forge-clips/out, --frames-only (PNG frames, no ffmpeg).
 *
 * Each frame is rendered on its own in headless Chromium (three.js with
 * image-based lighting and a soft contact shadow), read back from the canvas
 * as a PNG and piped to ffmpeg, so the clip is deterministic and a full turn loops without a seam.
 * Docs: marketing/forge-clips/README.md.
 */
import { chromium } from 'playwright';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMATS, parseArgs, frameCount, frameAngle, ffmpegArgs, clipName, waitForJob, generate } from './lib/forge-clip.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THREE_DIR = path.join(ROOT, 'node_modules/three');
const BROWSER_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };

const HELP = readFileSync(fileURLToPath(import.meta.url), 'utf8')
	.split('*/')[0]
	.replace(/^#!.*\n\/\*\*\n?/, '')
	.replace(/^ \* ?/gm, '');

function ffmpegBin() {
	const bundled = path.join(ROOT, 'node_modules/ffmpeg-static/ffmpeg');
	return existsSync(bundled) ? bundled : 'ffmpeg';
}

async function loadGlb(source, opts) {
	let url;
	if (source.kind === 'glb') {
		if (!/^https?:\/\//i.test(source.value)) {
			const file = path.resolve(source.value);
			if (!existsSync(file)) throw new Error(`No file at ${file}.`);
			return readFileSync(file);
		}
		url = source.value;
	} else if (source.kind === 'job') {
		url = await waitForJob(source.value, { origin: opts.origin, onStatus: (s) => console.log(`  job: ${s}`) });
	} else {
		url = await generate(source, { origin: opts.origin, apiKey: process.env.THREEWS_API_KEY, onStatus: (s) => console.log(`  job: ${s}`) });
	}
	console.log(`  model: ${url}`);
	const res = await fetch(url);
	if (!res.ok) throw new Error(`Downloading the model answered ${res.status}.`);
	return Buffer.from(await res.arrayBuffer());
}

function page({ width, height, bg, caption }) {
	return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:${bg}}
canvas{display:block}
</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script></head>
<body><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const W = ${width}, H = ${height};
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor('${bg}');
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(3, 6, 4);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.radius = 6;
scene.add(key);
const camera = new THREE.PerspectiveCamera(32, W / H, 0.01, 100);
const pivot = new THREE.Group();
scene.add(pivot);
const draco = new DRACOLoader().setDecoderPath('/three/examples/jsm/libs/draco/gltf/');
const loader = new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
window.__ready = loader.loadAsync('/model.glb').then((gltf) => {
	const model = gltf.scene;
	model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
	const box = new THREE.Box3().setFromObject(model);
	const size = box.getSize(new THREE.Vector3());
	const center = box.getCenter(new THREE.Vector3());
	const s = 2 / Math.max(size.x, size.y, size.z);
	model.scale.setScalar(s);
	model.position.set(-center.x * s, -box.min.y * s, -center.z * s);
	pivot.add(model);
	const h = size.y * s;
	const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShadowMaterial({ opacity: 0.35 }));
	ground.rotation.x = -Math.PI / 2;
	ground.receiveShadow = true;
	scene.add(ground);
	// Fit the height, and the widest the model gets while it spins (its
	// footprint diagonal), whichever needs the camera farther away.
	const tanV = Math.tan((camera.fov * Math.PI) / 360);
	const spinWidth = Math.hypot(size.x, size.z) * s;
	const dist = Math.max(h / 2 / tanV, spinWidth / 2 / (tanV * (W / H))) * 1.3;
	camera.position.set(0, h * 0.5 + dist * 0.18, dist);
	camera.lookAt(0, h * 0.45, 0);
	key.target.position.set(0, h * 0.4, 0);
	scene.add(key.target);
	return true;
});
// One frame as PNG bytes (base64): the WebGL render composited with the
// caption on a 2D canvas. Reading the canvas directly avoids waiting on the
// browser's compositor, which software WebGL makes very slow at 1080p.
const CAPTION = ${JSON.stringify(caption || '').replace(/</g, '\\u003c')};
const out = document.createElement('canvas');
out.width = W;
out.height = H;
const g = out.getContext('2d');
window.__frame = async (angle) => {
	pivot.rotation.y = angle;
	renderer.render(scene, camera);
	g.drawImage(renderer.domElement, 0, 0);
	if (CAPTION) {
		g.font = '600 ' + Math.round(Math.min(W, H) * 0.035) + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
		g.textAlign = 'center';
		g.textBaseline = 'alphabetic';
		g.shadowColor = 'rgba(0,0,0,0.6)';
		g.shadowBlur = 12;
		g.fillStyle = 'rgba(255,255,255,0.92)';
		g.fillText(CAPTION, W / 2, H - Math.round(H * 0.06));
		g.shadowBlur = 0;
	}
	const blob = await new Promise((r) => out.toBlob(r, 'image/png'));
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	return btoa(bin);
};
</script></body></html>`;
}

function serve(glb, html) {
	const server = http.createServer((req, res) => {
		const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		if (rel === '/') {
			res.writeHead(200, { 'content-type': 'text/html' });
			return res.end(html);
		}
		if (rel === '/model.glb') {
			res.writeHead(200, { 'content-type': 'model/gltf-binary' });
			return res.end(glb);
		}
		if (rel.startsWith('/three/')) {
			const file = path.join(THREE_DIR, rel.slice('/three/'.length));
			if (file.startsWith(THREE_DIR + path.sep) && existsSync(file) && statSync(file).isFile()) {
				res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
				return res.end(readFileSync(file));
			}
		}
		res.writeHead(404);
		res.end();
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function renderFormat(browser, glb, opts, format, stem) {
	const { width, height } = FORMATS[format];
	const server = await serve(glb, page({ width, height, bg: opts.bg, caption: opts.caption }));
	const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
	const tab = await ctx.newPage();
	const errors = [];
	tab.on('pageerror', (e) => errors.push(e.message));
	try {
		await tab.goto(`http://127.0.0.1:${server.address().port}/`);
		await tab.evaluate(() => window.__ready).catch((e) => {
			throw new Error(`The model did not load: ${errors[0] || e.message}`);
		});
		const n = frameCount(opts.seconds, opts.fps);
		const base = path.join(opts.out, `${stem}-${format}`);
		let ff = null;
		let ffDone = null;
		if (opts.framesOnly) mkdirSync(base, { recursive: true });
		else {
			ff = spawn(ffmpegBin(), ffmpegArgs({ fps: opts.fps, out: `${base}.mp4` }), { stdio: ['pipe', 'inherit', 'inherit'] });
			ffDone = new Promise((resolve, reject) => {
				ff.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? 'ffmpeg was not found. Run `npm rebuild ffmpeg-static` or install ffmpeg, or use --frames-only.' : e.message)));
				ff.on('close', (c) => (c === 0 ? resolve() : reject(new Error(`ffmpeg exited ${c}`))));
			});
		}
		for (let i = 0; i < n; i++) {
			const png = Buffer.from(await tab.evaluate((a) => window.__frame(a), frameAngle(i, n)), 'base64');
			if (opts.framesOnly) writeFileSync(path.join(base, `${String(i).padStart(4, '0')}.png`), png);
			else if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
			if (i % Math.max(1, Math.round(n / 10)) === 0) process.stdout.write(`\r  ${format}: frame ${i + 1}/${n}`);
		}
		process.stdout.write(`\r  ${format}: ${n} frames rendered      \n`);
		if (ff) {
			ff.stdin.end();
			await ffDone;
			return `${base}.mp4`;
		}
		return base;
	} finally {
		await ctx.close();
		server.close();
	}
}

async function main() {
	let opts;
	try {
		opts = parseArgs(process.argv.slice(2));
	} catch (e) {
		console.error(e.message);
		process.exit(2);
	}
	if (opts.help) {
		console.log(HELP);
		return;
	}
	if (!existsSync(path.join(THREE_DIR, 'build/three.module.js'))) throw new Error('three is not installed. Run npm ci first.');
	opts.out = path.resolve(opts.out);
	mkdirSync(opts.out, { recursive: true });
	const stem = clipName(opts.source, opts.name);
	console.log(`forge-clip: ${opts.source.kind} ${opts.source.value}`);
	const glb = await loadGlb(opts.source, opts);
	const browser = await chromium.launch({ args: BROWSER_ARGS });
	try {
		for (const format of opts.formats) console.log(`  wrote ${path.relative(process.cwd(), await renderFormat(browser, glb, opts, format, stem))}`);
	} finally {
		await browser.close();
	}
}

main().catch((e) => {
	console.error(`forge-clip: ${e.message}`);
	process.exit(1);
});
