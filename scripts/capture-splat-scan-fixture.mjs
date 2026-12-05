#!/usr/bin/env node
// capture-splat-scan-fixture: run the real /splat-avatar scan rig (Spark render,
// MediaPipe Pose, triangulation, fit, binding) on a cached scan in headless
// Chrome, and record what the browser-only stages measured as a JSON fixture
// under tests/fixtures/splat-scan/. The Node unit tests replay those
// measurements (per-view 2D landmarks with their cameras, the triangulated
// landmarks, the final canonical matrix) against the same scan, so the
// triangulation, pose check and skeleton fit are tested on real data without a
// GPU or the pose model.
//
// The fixture holds numbers measured from the scan, never the scan itself: the
// scan stays in the gitignored .cache (see scripts/fetch-splat-scans.mjs).
//
// Needs a dev server serving the repo (default http://localhost:4898, for
// example `npx vite --port 4898 --strictPort`). Rendering in software GL takes
// several minutes per scan.
//
// Usage:
//   node scripts/capture-splat-scan-fixture.mjs                     (sample4)
//   node scripts/capture-splat-scan-fixture.mjs .cache/splat-scans/sample4-sitting.ply sample4-sitting
//   node scripts/capture-splat-scan-fixture.mjs <scan> <fixture-name> --origin http://localhost:3000
//   --glb <path>    also write the rigged avatar GLB (for a manual look)

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { DEFAULT_SCAN, scanPath } from './fetch-splat-scans.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE_DIR = join(ROOT, 'tests', 'fixtures', 'splat-scan');

// Software GL in headless Chrome; loopback fetches from the page to the scan server are allowed.
export const CHROME_ARGS = [
	'--use-gl=angle',
	'--use-angle=swiftshader',
	'--enable-unsafe-swiftshader',
	'--ignore-gpu-blocklist',
	'--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests',
];

const round = (v, d = 5) => (typeof v === 'number' ? Number(v.toFixed(d)) : v);
const roundDeep = (v, d) => (Array.isArray(v) ? v.map((x) => roundDeep(x, d)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundDeep(x, d)])) : round(v, d));

function serveFile(path) {
	return new Promise((ok) => {
		const server = createServer((req, res) => {
			res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'application/octet-stream' });
			createReadStream(path).pipe(res);
		}).listen(0, '127.0.0.1', () => ok(server));
	});
}

/** Run prepareScan + rigScan on one scan file in the browser. */
export const INERT_VITE_CLIENT = [
	'const hot = { data: {}, accept() {}, acceptExports() {}, dispose() {}, prune() {}, invalidate() {}, decline() {}, on() {}, off() {}, send() {} };',
	'export const createHotContext = () => hot;',
	'export const updateStyle = (id, css) => { const s = document.createElement("style"); s.dataset.viteId = id; s.textContent = css; document.head.append(s); };',
	'export const removeStyle = (id) => document.querySelector(`style[data-vite-id="${id}"]`)?.remove();',
	'export const injectQuery = (url) => url;',
	'export class ErrorOverlay extends HTMLElement {}',
].join('\n');

async function captureScan(scanFile, { origin = 'http://localhost:4898', log = console.log } = {}) {
	const server = await serveFile(scanFile);
	const scanUrl = `http://127.0.0.1:${server.address().port}/${basename(scanFile)}`;
	const browser = await chromium.launch({ args: CHROME_ARGS });
	try {
		const page = await browser.newPage();
		page.on('pageerror', (e) => log(`[page error] ${e.message}`));
		// A bare page on the dev origin, so the module graph resolves through Vite.
		// Vite's HMR client is replaced by an inert one: a capture takes minutes,
		// and any file saved meanwhile (in a shared worktree, often by someone
		// else) would otherwise reload the page and throw the run away.
		await page.route('**/@vite/client', (r) => r.fulfill({ body: INERT_VITE_CLIENT, contentType: 'text/javascript' }));
		await page.route('**/__splat-scan-capture.html', (r) => r.fulfill({ body: '<!doctype html><html><body></body></html>', contentType: 'text/html' }));
		await page.goto(`${origin}/__splat-scan-capture.html`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
		await page.exposeFunction('__captureLog', (line) => log(line));
		return await page.evaluate(async (url) => {
			const mod = await import('/src/splat-avatar/rig-from-scan.js');
			const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
			const t0 = performance.now();
			const steps = [];
			const onStep = (step, info) => {
				if (!info || info.done === info.total) {
					steps.push({ step, ms: Math.round(performance.now() - t0) });
					window.__captureLog(`[capture] ${step} ${Math.round(performance.now() - t0)} ms`);
				}
			};
			let state = null;
			try {
				state = await mod.prepareScan({ name: url.split('/').pop(), bytes }, { onStep });
				const prepared = { count: state.scan.count, frameMethod: state.frame.method, frameHeight: state.frame.height, scale: state.scale, kept: state.crop.kept, removed: state.crop.removed, matrix: mod.canonicalMatrix(state) };
				const r = await mod.rigScan(state, { onStep });
				const glb = Array.from(new Uint8Array(r.glb));
				return { ok: true, steps, prepared, quality: r.quality, splatCount: r.splatCount, pose: r.pose, height: r.height, landmarks: r.landmarks, matrix: r.matrix, detections: r.detections, glb };
			} catch (err) {
				return { ok: false, steps, prepared: state && { count: state.scan.count, kept: state.crop?.kept, matrix: mod.canonicalMatrix(state) }, error: { code: err.code || null, message: err.message, detail: err.detail || null, data: err.data ? { ...err.data, quality: err.data.quality } : null } };
			}
		}, scanUrl);
	} finally {
		await browser.close();
		server.close();
	}
}

async function main(argv) {
	const flags = new Map();
	const rest = [];
	for (let i = 0; i < argv.length; i++) {
		if (argv[i].startsWith('--')) flags.set(argv[i].slice(2), argv[++i]);
		else rest.push(argv[i]);
	}
	const scanFile = resolve(rest[0] || scanPath(DEFAULT_SCAN));
	const name = rest[1] || basename(scanFile).replace(/\.[^.]+$/, '');
	const origin = flags.get('origin') || 'http://localhost:4898';
	const sha256 = createHash('sha256').update(await readFile(scanFile)).digest('hex');
	console.log(`[capture] ${scanFile} (${sha256.slice(0, 12)}) via ${origin}`);
	const r = await captureScan(scanFile, { origin });
	const detections = r.ok ? r.detections : r.error?.data?.detections;
	const fixture = {
		scan: basename(scanFile),
		sha256,
		capturedAt: new Date().toISOString(),
		tool: 'scripts/capture-splat-scan-fixture.mjs',
		outcome: r.ok ? { ok: true, pose: r.pose, splatCount: r.splatCount, height: round(r.height) } : { ok: false, code: r.error.code, detail: r.error.detail },
		prepared: r.prepared && roundDeep(r.prepared, 6),
		quality: r.ok ? roundDeep(r.quality, 5) : r.error?.data?.quality ? roundDeep(r.error.data.quality, 5) : null,
		matrix: r.ok ? roundDeep(r.matrix, 7) : null,
		landmarks: r.ok ? roundDeep(r.landmarks, 6) : null,
		detections: detections ? roundDeep(detections, 6) : null,
		steps: r.steps,
	};
	await mkdir(FIXTURE_DIR, { recursive: true });
	const out = join(FIXTURE_DIR, `${name}.json`);
	await writeFile(out, `${JSON.stringify(fixture)}\n`);
	console.log(`[capture] ${r.ok ? `rigged: ${r.pose}-pose, ${r.splatCount} splats, overall quality ${round(r.quality.overall, 3)}` : `rejected: ${r.error.code}: ${r.error.message}`}`);
	console.log(`[capture] wrote ${out}`);
	if (r.ok && flags.get('glb')) {
		await writeFile(resolve(flags.get('glb')), Buffer.from(r.glb));
		console.log(`[capture] wrote ${flags.get('glb')}`);
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main(process.argv.slice(2)).catch((err) => {
		console.error(`[capture] ${err.stack || err.message}`);
		process.exit(1);
	});
}
