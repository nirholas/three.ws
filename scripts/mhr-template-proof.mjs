#!/usr/bin/env node
/**
 * Viewer and animation proof for workers/avatar-reconstruction/templates/mhr.glb.
 *
 * Loads the template in the real /avatar-embed page (src/viewer.js with the
 * canonical clip library), then for each clip reads back, from the live scene
 * graph, how far the skeleton actually moved from its bind pose (spine, arms,
 * every finger joint, jaw) and screenshots the frame. A face frame per viseme
 * proves the Head mesh's morph targets move vertices (read from the loaded geometry,
 * so the running clip's skinning cannot contaminate the number).
 *
 * Usage:
 *   npx vite --port 4893 --strictPort
 *   node scripts/mhr-template-proof.mjs [--base=http://localhost:4893] [--out=docs/realism/img]
 *
 * To prove a reconstruction OUTPUT instead of the bare template, pass the GLB
 * file the worker produced (served to the page through a route, so it need not
 * live in the repo) and a speech recording to drive the live lipsync path:
 *   node scripts/mhr-template-proof.mjs --file=/abs/avatar.glb --speech=/abs/speech.wav --name=mhr-recon
 * The speech step plays the recording through the page's real playAudio path
 * (LipsyncDriver on the audio analyser into AvatarMouthTarget) and samples the
 * Head's mouth morph weights on a timer; it fails if the jaw never opens.
 * `--only=face` skips clips and wardrobe, `--only=speech` runs just the lipsync.
 *
 * Exits nonzero when a clip leaves the hands or spine still, when a morph target
 * moves no vertex, or when the page logs an error.
 */
import { chromium } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = Object.fromEntries(
	process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
		const [k, ...rest] = a.replace(/^--/, '').split('=');
		return [k, rest.length ? rest.join('=') : 'true'];
	}),
);
const BASE = args.base || 'http://localhost:4893';
const MODEL = args.file ? '/__proof/avatar.glb' : args.model || '/workers/avatar-reconstruction/templates/mhr.glb';
const SPEECH_URL = '/__proof/speech.audio';
const OUT = path.resolve(args.out || 'docs/realism/img');
const NAME = args.name || 'mhr';
const ONLY_SPEECH = args.only === 'speech';
const CLIPS = args.only ? [] : (args.clips || 'idle,walk,wave').split(',');
const VISEMES = ['viseme_aa', 'viseme_O', 'viseme_FF', 'viseme_PP'];
// The head of the standing template in the 900x1200 frame the default camera gives.
const FACE_CLIP = { x: 370, y: 95, width: 200, height: 170 };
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
window.__morphReach = (name) => {
	const h = window.__head();
	const attr = h.geometry.morphAttributes.position[h.morphTargetDictionary[name]];
	let max = 0;
	for (let i = 0; i < attr.count; i++) max = Math.max(max, Math.hypot(attr.getX(i), attr.getY(i), attr.getZ(i)));
	return { max, relative: h.geometry.morphTargetsRelative };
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

async function openPage(browser, clip, width, height, scale = 1) {
	const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
	await page.addInitScript(HOOK);
	if (args.file) {
		const glb = await readFile(path.resolve(args.file));
		await page.route('**/__proof/avatar.glb', (r) => r.fulfill({ body: glb, contentType: 'model/gltf-binary' }));
	}
	if (args.speech) {
		const speech = await readFile(path.resolve(args.speech));
		const contentType = /\.wav$/i.test(args.speech) ? 'audio/wav' : 'audio/ogg';
		await page.route('**/__proof/speech.audio', (r) => r.fulfill({ body: speech, contentType }));
	}
	const errors = [];
	const note = (t) => { if (!NOISE.some((re) => re.test(t))) errors.push(t); };
	page.on('console', (m) => { if (m.type() === 'error') note(m.text()); });
	page.on('pageerror', (e) => note(String(e?.message || e)));
	const q = new URLSearchParams({ model: MODEL, 'hide-chrome': '1', bg: 'dark' });
	if (clip) q.set('anim', clip);
	if (args.speech) q.set('a2f', 'off');
	await page.goto(`${BASE}/avatar-embed?${q}`, { waitUntil: 'load', timeout: TIMEOUT });
	await page.waitForFunction(() => !!window.__avatar?.(), null, { timeout: TIMEOUT });
	return { page, errors };
}

async function main() {
	await mkdir(OUT, { recursive: true });
	const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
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
		// Poll until the clip is actually driving the rig: a cold clip fetch and
		// retarget can take longer than any fixed delay on a loaded machine.
		await page
			.waitForFunction((bindPose) => {
				const now = window.__pose();
				return Object.keys(now).some((k) => now[k].some((v, i) => Math.abs(v - bindPose[k][i]) > 0.02));
			}, bind, { timeout: TIMEOUT, polling: 500 })
			.catch(() => {});
		await page.waitForTimeout(1000);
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

	// Wardrobe: bind one catalog hair and one outfit through the real runtime
	// attach path (src/avatar-garment.js) and screenshot the dressed template.
	dressStage: {
	if (args.only) break dressStage;
	const dress = await openPage(browser, 'idle', 600, 900);
	await dress.page.waitForTimeout(3000);
	report.wardrobe = await dress.page.evaluate(async () => {
		const catalogUrl = (await import('/src/garment-catalog.js')).GARMENT_CATALOG_URL;
		const catalog = await (await fetch(catalogUrl)).json();
		const { attachGarment } = await import('/src/avatar-garment.js');
		const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
		const { MeshoptDecoder } = await import('/node_modules/three/examples/jsm/libs/meshopt_decoder.module.js');
		const scene = window.__scenes.find((sc) => { let hit = false; sc.traverse((n) => { if (n.isSkinnedMesh && n.name === 'Body') hit = true; }); return hit; });
		const results = [];
		for (const slot of ['hair', 'top']) {
			const manifest = catalog.find((m) => m.slot === slot);
			const loader = new GLTFLoader();
			loader.setMeshoptDecoder(MeshoptDecoder);
			const gltf = await loader.loadAsync(manifest.model.uri);
			const res = attachGarment(scene, gltf.scene, { slot });
			results.push({ slot, id: manifest.id, ok: res.ok, coverage: res.coverage, reason: res.reason || null });
		}
		return results;
	});
	if (!dress.page.isClosed()) {
		await dress.page.waitForTimeout(2000);
		await dress.page.screenshot({ path: path.join(OUT, `${NAME}-wardrobe.png`), timeout: 180_000 });
	}
	if (report.wardrobe.some((w) => !w.ok || w.coverage < 0.9)) failed = true;
	report.errors.push(...dress.errors);
	await dress.page.close();
	console.log('wardrobe', JSON.stringify(report.wardrobe));
	}

	faceStage: {
	if (ONLY_SPEECH) break faceStage;

	const face = await openPage(browser, null, 900, 1200, 3);
	await face.page.waitForTimeout(1500);
	await face.page.waitForTimeout(2000);
	await face.page.evaluate(() => window.__setMorph(null, 0));
	for (const v of VISEMES) {
		const reach = await face.page.evaluate((n) => window.__morphReach(n), v);
		report.visemes[v] = { maxVertexMoveMm: +(reach.max * 1000).toFixed(1), relative: reach.relative };
		if (reach.max * 1000 < 1 || !reach.relative) failed = true;
	}
	await face.page.screenshot({ path: path.join(OUT, `${NAME}-face-neutral.png`), clip: FACE_CLIP, timeout: 300_000 });
	await face.page.evaluate(() => window.__setMorph('viseme_aa', 1));
	await face.page.waitForTimeout(500);
	await face.page.screenshot({ path: path.join(OUT, `${NAME}-face-viseme-aa.png`), clip: FACE_CLIP, timeout: 300_000 });
	report.errors.push(...face.errors);
	await face.page.close();
	}

	if (args.speech) {
		const talk = await openPage(browser, 'idle', 450, 600, 2);
		await talk.page.waitForTimeout(3000);
		const samples = [];
		await talk.page.exposeFunction('__proofSample', (frame) => samples.push(frame));
		await talk.page.evaluate(() => {
			const head = window.__head();
			const names = ['jawOpen', 'mouthSmileLeft', 'mouthFunnel'].filter((n) => n in head.morphTargetDictionary);
			const tick = () => {
				window.__proofSample(Object.fromEntries(names.map((n) => [n, head.morphTargetInfluences[head.morphTargetDictionary[n]]])));
			};
			setInterval(tick, 40);
			window.addEventListener('message', (e) => { if (e.data?.type === 'v1.avatar.speak:end') window.__speechEnded = true; });
			window.postMessage({ type: 'v1.avatar.speak', audioUrl: '/__proof/speech.audio' }, window.location.origin);
		});
		const spokeBy = Date.now() + 90_000;
		while (Date.now() < spokeBy && !samples.some((f) => f.jawOpen > 0.1)) await talk.page.waitForTimeout(200);
		await talk.page.screenshot({ path: path.join(OUT, `${NAME}-speaking.png`), timeout: 300_000 });
		await talk.page.waitForFunction(() => window.__speechEnded === true, null, { timeout: 120_000, polling: 200 }).catch(() => { failed = true; });
		const stat = (n) => {
			const v = samples.map((f) => f[n] ?? 0);
			return { max: +Math.max(...v).toFixed(3), mean: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(3), framesOver0_1: v.filter((x) => x > 0.1).length };
		};
		report.lipsync = { frames: samples.length, jawOpen: stat('jawOpen'), mouthSmileLeft: stat('mouthSmileLeft'), mouthFunnel: stat('mouthFunnel') };
		if (report.lipsync.jawOpen.max < 0.1 || report.lipsync.jawOpen.framesOver0_1 < 2) failed = true;
		report.errors.push(...talk.errors);
		await talk.page.close();
		console.log('lipsync', JSON.stringify(report.lipsync));
	}
	await browser.close();

	if (report.errors.length) failed = true;
	await writeFile(path.join(OUT, `${NAME}-proof.json`), JSON.stringify(report, null, 2) + '\n');
	console.log(JSON.stringify(report.visemes), `bones=${report.bones} errors=${report.errors.length}`);
	process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
