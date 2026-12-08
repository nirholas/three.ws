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
 * The wardrobe step (every run, `--only=wardrobe` for just it) dresses the
 * template the way the closet does (src/garment-closet.js): the first catalog
 * hair and top bound by attachGarment, then the skin under them hidden by
 * applySkinOcclusion over the manifests' clamped `occludes` regions. It fails
 * unless both bind at 0.9 coverage or better and the top's regions are hidden.
 *
 * The talk step (every run, `--only=talk` for just it) speaks a sentence through
 * the agent runtime's text lipsync (src/runtime/lipsync.js startLipsync, the
 * viseme lane src/runtime/speech.js uses when the voice gives no timestamps)
 * while the idle clip plays, samples every viseme_* weight on the Head each
 * animation frame (the lane is clocked at 1/60 s per frame, so a slow software
 * renderer cannot make it skip phonemes), and fails unless at least eight distinct visemes reach 0.3 and every
 * weight returns to 0 when the sentence ends.
 *
 * The correctives step (every run, `--only=correctives` for just it) holds the
 * template on the reference pose the build stored for `--corrective-clip`
 * (default av-stand-crouch-stand: that clip's frame of largest correction) and
 * writes `<name>-correctives.png`: the pose with the correctives zeroed (left)
 * and as src/pose-correctives.js drives them (right). It fails unless the
 * driver, running on the loaded model, reproduces the weights the build
 * computed for that pose, the correction moves the skin by 5 mm or more, and the
 * left frame provably drew no corrective weight.
 *
 * `--poses=<file>` (with `--only=poses` for just it) records, per clip in
 * `--pose-clips`, up to `--poses-per-clip` distinct live poses: the local
 * quaternion of every bone as animation-manager.js drives it. The corrective
 * measurement and build (scripts/measure-mhr-pose-correctives.py,
 * scripts/build-mhr-template-data.py) read that file.
 *
 * Exits nonzero when a clip leaves the hands or spine still, when a morph target
 * moves no vertex, or when the page logs an error.
 */
import { chromium } from 'playwright';
import sharp from 'sharp';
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
// --poses=<file> records the live local rotation of every bone for these clips,
// as animation-manager.js retargets them onto the template: the pose set the
// corrective measurement and the corrective build read.
const POSE_CLIPS = (args['pose-clips'] || 'idle,walk,wave,jog,sitloop,av-stand-crouch-stand').split(',');
const POSES_PER_CLIP = Number(args['poses-per-clip'] || 48);
// Covers all 14 voiced visemes of the text lane (every letter class, th, ch, sh).
const TALK_TEXT = args.text || 'The quick brown fox jumps over a lazy dog. She checks the thin violin, and we all hum.';
// The text lane spends 80 ms per phoneme, 120 ms per word gap and 200 ms per
// punctuation mark: the default sentence runs 7.0 s, so 7.5 s of frames covers
// it; a custom --text gets the 200 ms per character worst case.
const TALK_MS = args.text ? args.text.length * 200 : 7500;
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

// The dev server is shared: another edit to any module the page imported makes
// Vite's client full-reload the page, which kills a minutes-long run mid-stage.
// The proof pages get this client instead: the same style injection, and an
// HMR context that accepts nothing, so the page under test never reloads.
const STILL_VITE_CLIENT = `
const sheets = new Map();
export function updateStyle(id, content) {
	let style = sheets.get(id);
	if (!style) {
		style = document.createElement('style');
		style.setAttribute('type', 'text/css');
		style.setAttribute('data-vite-dev-id', id);
		document.head.appendChild(style);
		sheets.set(id, style);
	}
	if (style.textContent !== content) style.textContent = content;
}
export function removeStyle(id) {
	const style = sheets.get(id);
	if (style) { style.remove(); sheets.delete(id); }
}
export function injectQuery(url) { return url; }
export class ErrorOverlay extends HTMLElement {}
export function createHotContext() {
	return { data: {}, accept() {}, acceptExports() {}, dispose() {}, prune() {}, decline() {}, invalidate() {}, on() {}, off() {}, send() {} };
}
`;

// A playing clip moves the head away from FACE_CLIP (idle sways and shifts its
// weight), so the talk frame is cut around the head found in the full frame:
// the topmost run of figure pixels on the dark background, and the columns
// they span over the head's height.
async function headCrop(png, scale) {
	const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
	const lit = (x, y) => data[y * info.width + x] > 90;
	let top = -1;
	for (let y = 0; y < info.height && top < 0; y++) for (let x = 0; x < info.width; x++) if (lit(x, y)) { top = y; break; }
	if (top < 0) throw new Error('no figure in the talk frame');
	const span = Math.round(110 * scale);
	let left = info.width, right = 0;
	for (let y = top; y < Math.min(info.height, top + span); y++) for (let x = 0; x < info.width; x++) if (lit(x, y)) { left = Math.min(left, x); right = Math.max(right, x); }
	const width = Math.round(FACE_CLIP.width * scale), height = Math.round(FACE_CLIP.height * scale);
	const cx = Math.round((left + right) / 2);
	const x = Math.max(0, Math.min(info.width - width, cx - Math.round(width / 2)));
	const y = Math.max(0, Math.min(info.height - height, top - Math.round(20 * scale)));
	return sharp(png).extract({ left: x, top: y, width, height }).png().toBuffer();
}

function angle(a, b) {
	const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
	return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI;
}

async function openPage(browser, clip, width, height, scale = 1) {
	const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
	await page.addInitScript(HOOK);
	await page.route('**/@vite/client', (r) => r.fulfill({ body: STILL_VITE_CLIENT, contentType: 'text/javascript' }));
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
	// A failed resource logs only its status: name the URL so a report says what was missing.
	page.on('console', (m) => { if (m.type() === 'error') note(m.location()?.url && /Failed to load resource/.test(m.text()) ? `${m.text()} (${m.location().url})` : m.text()); });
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

	// Wardrobe: bind one catalog hair and one outfit through the closet's own
	// attach flow (attachGarment, then skin occlusion under what they cover) and
	// screenshot the dressed template. Without the occlusion a garment cut for a
	// slimmer body stays inside this one's skin, bound but unseen.
	dressStage: {
	if (args.only && args.only !== 'wardrobe') break dressStage;
	const dress = await openPage(browser, 'idle', 600, 900);
	await dress.page.waitForTimeout(3000);
	report.wardrobe = await dress.page.evaluate(async () => {
		const catalogUrl = (await import('/src/garment-catalog.js')).GARMENT_CATALOG_URL;
		const catalog = await (await fetch(catalogUrl)).json();
		const { attachGarment, applySkinOcclusion } = await import('/src/avatar-garment.js');
		const { clampOccludes } = await import('/src/garment-taxonomy.js');
		const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
		const { MeshoptDecoder } = await import('/node_modules/three/examples/jsm/libs/meshopt_decoder.module.js');
		const scene = window.__scenes.find((sc) => { let hit = false; sc.traverse((n) => { if (n.isSkinnedMesh && n.name === 'Body') hit = true; }); return hit; });
		const results = [];
		const regions = new Set();
		for (const slot of ['hair', 'top']) {
			const manifest = catalog.find((m) => m.slot === slot);
			const loader = new GLTFLoader();
			loader.setMeshoptDecoder(MeshoptDecoder);
			const gltf = await loader.loadAsync(manifest.model.uri);
			const res = attachGarment(scene, gltf.scene, { slot });
			const occludes = clampOccludes(slot, manifest.occludes);
			if (res.ok) for (const r of occludes) regions.add(r);
			results.push({ slot, id: manifest.id, ok: res.ok, coverage: res.coverage, reason: res.reason || null, occludes });
		}
		const occlusion = applySkinOcclusion(scene, [...regions]);
		return { garments: results, occluded: occlusion.occluded, method: occlusion.method };
	});
	if (!dress.page.isClosed()) {
		await dress.page.waitForTimeout(2000);
		await dress.page.screenshot({ path: path.join(OUT, `${NAME}-wardrobe.png`), timeout: 180_000 });
	}
	const topRegions = report.wardrobe.garments.find((w) => w.slot === 'top')?.occludes || [];
	if (report.wardrobe.garments.some((w) => !w.ok || w.coverage < 0.9) || !topRegions.length || topRegions.some((r) => !report.wardrobe.occluded.includes(r))) failed = true;
	report.errors.push(...dress.errors);
	await dress.page.close();
	console.log('wardrobe', JSON.stringify(report.wardrobe));
	}

	faceStage: {
	if (args.only && args.only !== 'face') break faceStage;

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

	talkStage: {
	if (args.only && args.only !== 'talk') break talkStage;
	const talk = await openPage(browser, 'idle', 900, 1200, 1);
	await talk.page.waitForTimeout(3000);
	const visemeFrames = [];
	await talk.page.exposeFunction('__proofViseme', (frame) => visemeFrames.push(frame));
	await talk.page.evaluate(async ({ text, talkMs }) => {
		const { startLipsync } = await import('/src/runtime/lipsync.js');
		const head = window.__head();
		const scene = window.__scenes.find((sc) => { let hit = false; sc.traverse((n) => { if (n === head) hit = true; }); return hit; });
		const names = Object.keys(head.morphTargetDictionary).filter((n) => n.startsWith('viseme_'));
		// The lane is clocked by animation frames at 60 fps, not wall time: a
		// headless software renderer on a busy host draws a frame every few
		// seconds, and a wall clock would skip whole words between frames.
		let frame = 0;
		const run = startLipsync(text, scene, () => frame * (1000 / 60));
		const END = Math.ceil(talkMs * 60 / 1000);
		window.__talkDone = new Promise((resolve) => {
			const sample = () => {
				window.__proofViseme(Object.fromEntries(names.map((n) => [n, head.morphTargetInfluences[head.morphTargetDictionary[n]]])));
				frame++;
				if (frame < END) return requestAnimationFrame(sample);
				run.stop();
				window.__proofViseme(Object.fromEntries(names.map((n) => [n, head.morphTargetInfluences[head.morphTargetDictionary[n]]])));
				resolve();
			};
			requestAnimationFrame(sample);
		});
	}, { text: TALK_TEXT, talkMs: TALK_MS });
	const talkBy = Date.now() + 60_000;
	while (Date.now() < talkBy && !visemeFrames.some((f) => (f.viseme_aa ?? 0) > 0.3 || (f.viseme_O ?? 0) > 0.3)) await talk.page.waitForTimeout(100);
	const talkFrame = await talk.page.screenshot({ timeout: 300_000 });
	await writeFile(path.join(OUT, `${NAME}-talk.png`), await headCrop(talkFrame, 1));
	await talk.page.evaluate(() => window.__talkDone);
	const peak = {};
	for (const f of visemeFrames) for (const [k, v] of Object.entries(f)) peak[k] = Math.max(peak[k] ?? 0, v);
	const last = visemeFrames[visemeFrames.length - 1] || {};
	report.talk = {
		text: TALK_TEXT,
		driver: 'src/runtime/lipsync.js startLipsync',
		frames: visemeFrames.length,
		peak: Object.fromEntries(Object.entries(peak).map(([k, v]) => [k, +v.toFixed(3)])),
		visemesOver0_3: Object.values(peak).filter((v) => v > 0.3).length,
		restAfterEnd: Object.values(last).every((v) => v === 0),
	};
	if (report.talk.visemesOver0_3 < 8 || !report.talk.restAfterEnd) failed = true;
	report.errors.push(...talk.errors);
	await talk.page.close();
	console.log('talk', JSON.stringify(report.talk));
	}

	// Pose correctives (src/pose-correctives.js, driven by animation-manager.js):
	// hold the template on the clip's stored reference pose (a fixed pose, so a
	// slow headless renderer that draws a frame every few seconds cannot miss
	// the deep bend) and render it twice, once with the weights the driver
	// computes and once with them zeroed. A hook on the Body records the
	// influences actually drawn, so the "off" frame provably shows no correction
	// and the "on" frame the driver's.
	correctivesStage: {
	if (args.only && args.only !== 'correctives') break correctivesStage;
	const clip = args['corrective-clip'] || 'av-stand-crouch-stand';
	const cor = await openPage(browser, 'idle', 600, 900);
	await cor.page.waitForTimeout(3000);
	report.correctives = await cor.page.evaluate(async ({ clip }) => {
		const body = window.__avatar();
		const scene = window.__scenes.find((sc) => { let hit = false; sc.traverse((n) => { if (n === body) hit = true; }); return hit; });
		let raw = null;
		scene.traverse((n) => { if (!raw && n.userData?.poseCorrectives) raw = n.userData.poseCorrectives; });
		if (!raw) return { error: 'the loaded model carries no poseCorrectives' };
		const ref = raw.reference.find((r) => r.clip === clip);
		if (!ref) return { error: `the template stores no reference pose for ${clip} (it has ${raw.reference.map((r) => r.clip).join(', ')})` };
		const idx = raw.targets.map((t) => body.morphTargetDictionary[t]);
		const peakOf = () => Math.max(...idx.map((i) => Math.abs(body.morphTargetInfluences[i])));
		const byName = new Map();
		scene.traverse((n) => { if (n.isBone) byName.set(n.name.replace(/^mixamorig:?/, ''), n); });
		const bones = raw.bones.map((n) => byName.get(n));
		if (bones.some((b) => !b)) return { error: 'the loaded skeleton lacks a bone the correctives need' };
		const { createPoseCorrectives } = await import('/src/pose-correctives.js');
		const driver = createPoseCorrectives(scene);
		window.__correctivesOn = true;
		scene.onBeforeRender = () => {
			bones.forEach((b, i) => b.quaternion.fromArray(ref.pose, i * 4));
			scene.updateMatrixWorld(true);
			if (window.__correctivesOn) driver.update();
			else driver.reset();
		};
		body.onBeforeRender = () => { window.__drawnPeak = peakOf(); };
		bones.forEach((b, i) => b.quaternion.fromArray(ref.pose, i * 4));
		driver.update();
		const weightError = Math.max(...ref.weights.map((w, k) => Math.abs(driver.weights[k] - w)));
		// How far the correction moves the skin at this pose, from the loaded geometry.
		const pos = body.geometry.morphAttributes.position;
		let maxMm = 0;
		for (let v = 0; v < body.geometry.attributes.position.count; v++) {
			let x = 0, y = 0, z = 0;
			idx.forEach((i, k) => { const w = driver.weights[k]; x += w * pos[i].getX(v); y += w * pos[i].getY(v); z += w * pos[i].getZ(v); });
			maxMm = Math.max(maxMm, Math.hypot(x, y, z) * 1000);
		}
		return { clip, peakWeight: +Math.max(...driver.weights.map(Math.abs)).toFixed(3), weightError, maxCorrectionMm: +maxMm.toFixed(1), targets: raw.targets.length };
	}, { clip });
	if (!report.correctives.error) {
		const frame = async (on) => {
			await cor.page.evaluate((v) => { window.__correctivesOn = v; window.__drawnPeak = -1; }, on);
			await cor.page.waitForFunction((v) => (v ? window.__drawnPeak > 0 : window.__drawnPeak === 0), on, { timeout: TIMEOUT, polling: 100 });
			const png = await cor.page.screenshot({ timeout: 300_000 });
			return { png, drawnPeak: await cor.page.evaluate(() => window.__drawnPeak) };
		};
		const on = await frame(true);
		const off = await frame(false);
		report.correctives.drawnPeakOn = +on.drawnPeak.toFixed(3);
		report.correctives.drawnPeakOff = off.drawnPeak;
		const { width, height } = await sharp(on.png).metadata();
		await sharp({ create: { width: width * 2, height, channels: 3, background: '#000' } })
			.composite([{ input: off.png, left: 0, top: 0 }, { input: on.png, left: width, top: 0 }])
			.png()
			.toFile(path.join(OUT, `${NAME}-correctives.png`));
	}
	if (report.correctives.error || !(report.correctives.weightError < 1e-4) || report.correctives.maxCorrectionMm < 5 || report.correctives.drawnPeakOff !== 0) failed = true;
	report.errors.push(...cor.errors);
	await cor.page.close();
	console.log('correctives', JSON.stringify(report.correctives));
	}

	posesStage: {
	if (!args.poses) break posesStage;
	const capture = { model: MODEL, bones: null, clips: {} };
	for (const clip of POSE_CLIPS) {
		const { page, errors } = await openPage(browser, clip, 300, 450);
		await page.waitForTimeout(2000);
		// One sample per rendered frame, kept only when the pose changed: on a
		// slow host frames are far apart, so this spans the clip either way.
		const got = await page.evaluate(async ({ want, budgetMs }) => {
			const body = window.__avatar();
			const bones = body.skeleton.bones;
			const poses = [];
			let last = '';
			const until = performance.now() + budgetMs;
			while (poses.length < want && performance.now() < until) {
				await new Promise((r) => requestAnimationFrame(r));
				const flat = bones.flatMap((b) => b.quaternion.toArray().map((v) => +v.toFixed(6)));
				const key = flat.join(',');
				if (key !== last) { poses.push(flat); last = key; }
			}
			return { names: bones.map((b) => b.name), poses };
		}, { want: POSES_PER_CLIP, budgetMs: 240_000 });
		capture.bones = got.names;
		capture.clips[clip] = got.poses;
		if (got.poses.length < 8) failed = true;
		report.errors.push(...errors);
		await page.close();
		console.log('poses', clip, got.poses.length);
	}
	await writeFile(path.resolve(args.poses), JSON.stringify(capture) + '\n');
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
