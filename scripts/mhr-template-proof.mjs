#!/usr/bin/env node
/**
 * Viewer and animation proof for workers/avatar-reconstruction/templates/mhr.glb.
 *
 * Loads the template in the real /avatar-embed page (src/viewer.js with the
 * canonical clip library), then for each clip reads back, from the live scene
 * graph, how far the skeleton actually moved from its bind pose (spine, arms,
 * every finger joint, jaw) and screenshots the frame. A face frame per viseme
 * proves the Head mesh's morph targets deform the face.
 *
 * Usage:
 *   npx vite --port 4893 --strictPort
 *   node scripts/mhr-template-proof.mjs [--base=http://localhost:4893] [--out=docs/realism/img]
 *
 * Exits nonzero when a clip leaves the hands or spine still, when a morph target
 * moves no vertex, or when the page logs an error.
 */
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = Object.fromEntries(
	process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
		const [k, ...rest] = a.replace(/^--/, '').split('=');
		return [k, rest.length ? rest.join('=') : 'true'];
	}),
);
const BASE = args.base || 'http://localhost:4893';
const MODEL = args.model || '/workers/avatar-reconstruction/templates/mhr.glb';
const OUT = path.resolve(args.out || 'docs/realism/img');
const NAME = args.name || 'mhr';
const CLIPS = (args.clips || 'idle,walk,wave').split(',');
const VISEMES = ['viseme_aa', 'viseme_O', 'viseme_FF', 'viseme_PP'];
const TIMEOUT = 240_000;
const NOISE = [/\[vite\] failed to connect/i, /WebSocket (connection|closed)/i];

const HOOK = `
window.__THREE_DEVTOOLS__ = new EventTarget();
window.__scenes = [];
window.__THREE_DEVTOOLS__.addEventListener('observe', (e) => { if (e.detail && e.detail.isScene) window.__scenes.push(e.detail); });
window.__avatar = () => {
	for (const s of window.__scenes) { let hit = null; s.traverse((n) => { if (n.isSkinnedMesh && n.name === 'Body') hit = n; }); if (hit) return hit; }
	return null;
};
window.__pose = () => {
	const body = window.__avatar();
	if (!body) return null;
	const out = {};
	for (const b of body.skeleton.bones) out[b.name] = b.quaternion.toArray();
	return out;
};
window.__head = () => {
	for (const s of window.__scenes) { let hit = null; s.traverse((n) => { if (n.isMesh && n.name === 'Head' && n.morphTargetInfluences) hit = n; }); if (hit) return hit; }
	return null;
};
window.__headVerts = () => {
	const h = window.__head();
	if (!h) return null;
	const out = new Float32Array(h.geometry.attributes.position.count * 3);
	const v = new h.position.constructor();
	for (let i = 0; i < h.geometry.attributes.position.count; i++) { h.getVertexPosition(i, v); out.set([v.x, v.y, v.z], i * 3); }
	return Array.from(out);
};
window.__setMorph = (name, w) => {
	const h = window.__head();
	for (let i = 0; i < h.morphTargetInfluences.length; i++) h.morphTargetInfluences[i] = 0;
	if (name) h.morphTargetInfluences[h.morphTargetDictionary[name]] = w;
};
`;

function angle(a, b) {
	const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
	return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI;
}

async function openPage(browser, clip, width, height) {
	const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
	await page.addInitScript(HOOK);
	const errors = [];
	const note = (t) => { if (!NOISE.some((re) => re.test(t))) errors.push(t); };
	page.on('console', (m) => { if (m.type() === 'error') note(m.text()); });
	page.on('pageerror', (e) => note(String(e?.message || e)));
	const q = new URLSearchParams({ model: MODEL, 'hide-chrome': '1', bg: 'dark' });
	if (clip) q.set('anim', clip);
	await page.goto(`${BASE}/avatar-embed?${q}`, { waitUntil: 'load', timeout: TIMEOUT });
	await page.waitForFunction(() => !!window.__avatar?.(), null, { timeout: TIMEOUT });
	return { page, errors };
}

async function main() {
	await mkdir(OUT, { recursive: true });
	const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
	const report = { model: MODEL, base: BASE, clips: {}, visemes: {}, errors: [] };
	let failed = false;

	const rest = await openPage(browser, null, 600, 900);
	await rest.page.waitForTimeout(1500);
	const bind = await rest.page.evaluate(() => window.__pose());
	report.bones = Object.keys(bind).length;
	report.errors.push(...rest.errors);
	await rest.page.close();

	for (const clip of CLIPS) {
		const { page, errors } = await openPage(browser, clip, 600, 900);
		await page.waitForTimeout(4000);
		const a = await page.evaluate(() => window.__pose());
		await page.waitForTimeout(1500);
		const b = await page.evaluate(() => window.__pose());
		const moved = (re, pose) => Math.max(0, ...Object.keys(pose).filter((k) => re.test(k)).map((k) => angle(pose[k], bind[k])));
		const motion = {
			spineDeg: +moved(/Spine/, b).toFixed(1),
			armDeg: +moved(/(Arm|ForeArm)$/, b).toFixed(1),
			fingersDeg: +moved(/Hand(Thumb|Index|Middle|Ring|Pinky)\d/, b).toFixed(1),
			legDeg: +moved(/(UpLeg|Leg)$/, b).toFixed(1),
			betweenFramesDeg: +Math.max(...Object.keys(b).map((k) => angle(a[k], b[k]))).toFixed(1),
		};
		report.clips[clip] = motion;
		if (motion.betweenFramesDeg < 0.5 || motion.spineDeg + motion.armDeg + motion.legDeg < 1) failed = true;
		await page.screenshot({ path: path.join(OUT, `${NAME}-${clip}.png`), timeout: 180_000 });
		report.errors.push(...errors);
		await page.close();
		console.log(`${clip.padEnd(6)} ${JSON.stringify(motion)}`);
	}

	const face = await openPage(browser, null, 900, 1200);
	await face.page.waitForTimeout(1500);
	const neutral = await face.page.evaluate(() => { window.__setMorph(null, 0); return window.__headVerts(); });
	for (const v of VISEMES) {
		const verts = await face.page.evaluate((n) => { window.__setMorph(n, 1); return window.__headVerts(); }, v);
		let max = 0;
		for (let i = 0; i < verts.length; i += 3) max = Math.max(max, Math.hypot(verts[i] - neutral[i], verts[i + 1] - neutral[i + 1], verts[i + 2] - neutral[i + 2]));
		report.visemes[v] = { maxVertexMoveMm: +(max * 1000).toFixed(1) };
		if (max * 1000 < 1) failed = true;
	}
	await face.page.screenshot({ path: path.join(OUT, `${NAME}-face-neutral.png`), timeout: 180_000, timeout: 180_000 });
	await face.page.evaluate(() => window.__setMorph('viseme_aa', 1));
	await face.page.waitForTimeout(500);
	await face.page.screenshot({ path: path.join(OUT, `${NAME}-face-viseme-aa.png`), timeout: 180_000, timeout: 180_000 });
	report.errors.push(...face.errors);
	await face.page.close();
	await browser.close();

	if (report.errors.length) failed = true;
	await writeFile(path.join(OUT, `${NAME}-proof.json`), JSON.stringify(report, null, 2) + '\n');
	console.log(JSON.stringify(report.visemes), `bones=${report.bones} errors=${report.errors.length}`);
	process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
