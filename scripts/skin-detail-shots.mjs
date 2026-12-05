#!/usr/bin/env node
// Close-up and full-body captures for the skin micro-detail feature
// (src/shared/realism/skin-detail.js, docs/realism/skin-detail.md).
//
// Loads /app?bench once, freezes the pose at animation time 0, then switches
// the realism variants in place (Viewer.setRealism) so every variant shares one
// pose. For each it puts the camera --dist metres from the eye line for a
// close-up and 3.2 m back for a full-body frame, renders through the real
// cinematic chain and saves PNGs. It prints how many pixels differ between the
// first two variants and how many of those fall on the background (must be 0).
//
// Usage: node scripts/skin-detail-shots.mjs [--base http://localhost:4890]
//        [--renderer webgl|webgpu] [--variants off,skinDetail] [--size 900x900]
//        [--dist 0.3] [--out docs/realism/img] [--name skin-detail] [--model /avatars/default.glb]

import { writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { launchBenchBrowser } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : dflt;
};
const base = opt('base', 'http://localhost:4890');
const renderer = opt('renderer', 'webgl');
const variants = opt('variants', 'off,skinDetail').split(',');
const [W, H] = opt('size', '900x900').split('x').map(Number);
const out = opt('out', 'docs/realism/img');
const name = opt('name', 'skin-detail');
const model = opt('model', '/avatars/default.glb');
const IGNORED = [/Outdated Optimize Dep/, /Failed to load resource: net::ERR_/, /GPU stall due to ReadPixels/];

async function shoot(browser, variantList) {
	const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text()))) return;
		errors.push(`console.${m.type()}: ${m.text()}`);
	});
	const rq = renderer === 'webgpu' ? '&renderer=webgpu' : '';
	await page.goto(`${base}/app?bench${rq}&realism=off#model=${model}`, {
		waitUntil: 'domcontentloaded',
		timeout: 240000,
	});
	await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout: 240000 });
	await page.waitForTimeout(4000);
	// Not __viewerBench.freeze(): its skeleton.pose() snaps a quantised rig to a
	// bind pose that is 2.7x the size it shows in, which would change the pore scale.
	await page.evaluate(() => {
		const v = window.VIEWER.app.viewer;
		// Same animation time in every variant, then no clip or per-frame hook advances it.
		for (const mixer of [v.mixer, v.animationManager?.mixer]) mixer?.setTime(0);
		v.content.updateMatrixWorld(true);
		if (v.mixer) v.mixer.update = () => {};
		if (v.animationManager) v.animationManager.update = () => {};
		v._afterAnimateHooks = [];
		if (v.controls) v.controls.autoRotate = false;
		v.content.updateMatrixWorld(true);
		v._cinematic.render(0);
		v.content.traverse((o) => o.isSkinnedMesh && o.skeleton.update());
	});

	const results = {};
	for (const variant of variantList) {
		await page.evaluate((input) => {
			window.VIEWER.app.viewer.setRealism(input);
		}, variant);
		await page.waitForTimeout(8000);
		const frames = {};
		for (const shot of ['closeup', 'full']) {
			const dataUrl = await page.evaluate(async ([which, dist]) => {
				const v = window.VIEWER.app.viewer;
				// Eye centres from the skinned eye meshes (bone positions of a quantised rig do
				// not match where the mesh renders).
				const Vec = v.activeCamera.position.constructor;
				const c = new Vec();
				const p = new Vec();
				let n = 0;
				v.content.traverse((o) => {
					if (!o.isMesh || !/^eye(left|right)$/i.test(o.name)) return;
					o.updateWorldMatrix(true, false);
					o.computeBoundingBox();
					const box = o.boundingBox.clone().applyMatrix4(o.matrixWorld);
					box.getCenter(p);
					c.add(p);
					n++;
				});
				if (n) c.multiplyScalar(1 / n);
				const cam = v.activeCamera;
				if (cam.parent && cam.parent !== v.scene) v.scene.add(cam);
				if (which === 'closeup') {
					c.y -= 0.03;
					cam.position.set(c.x, c.y, c.z + dist);
					cam.near = 0.02;
					cam.lookAt(c);
				} else {
					cam.position.set(c.x, c.y - 0.55, c.z + 3.2);
					cam.near = 0.05;
					cam.lookAt(c.x, c.y - 0.55, c.z);
				}
				if (v.controls) {
					v.controls.enabled = false;
					// OrbitControls.update() in the viewer loop would pull the camera back to its orbit.
					v.controls.update = () => {};
				}
				cam.updateProjectionMatrix();
				cam.updateMatrixWorld(true);
				v._cinematic.render(0);
				await new Promise((r) => requestAnimationFrame(r));
				v._cinematic.render(0);
				return v.renderer.domElement.toDataURL('image/png');
			}, [shot, Number(opt('dist', '0.3'))]);
			frames[shot] = Buffer.from(dataUrl.split(',')[1], 'base64');
		}

		results[variant] = frames;
	}
	const backend = await page.evaluate(() => window.VIEWER.app.viewer.backend);
	await ctx.close();
	return { results, errors, backend };
}

const browser = await launchBenchBrowser({ adapter: 'swiftshader' });
mkdirSync(out, { recursive: true });
const r = await shoot(browser, variants);
for (const v of variants) {
	for (const shot of Object.keys(r.results[v])) {
		writeFileSync(`${out}/${name}-${renderer}-${shot}-${v.replace(/[^a-z0-9]+/gi, '_')}.png`, r.results[v][shot]);
	}
}
console.log(`backend=${r.backend} errors=${r.errors.length}`);
for (const e of r.errors) console.log(`    ${e}`);
await browser.close();
const rows = variants.map((v) => ({ frames: r.results[v] }));

if (rows.length >= 2) {
	for (const shot of ['closeup', 'full']) {
		const a = PNG.sync.read(rows[0].frames[shot]);
		const b = PNG.sync.read(rows[1].frames[shot]);
		let changed = 0;
		let onBackground = 0;
		let maxD = 0;
		for (let i = 0; i < a.data.length; i += 4) {
			const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
			if (d > 0) changed++;
			if (d > maxD) maxD = d;
			if (d > 0 && a.data[i + 3] === 0) onBackground++;
		}
		const total = a.width * a.height;
		console.log(`${shot}: ${changed} of ${total} px differ (${((changed / total) * 100).toFixed(1)}%), ${onBackground} on transparent background, max channel-sum delta ${maxD}`);
	}
}
process.exit(r.errors.length ? 1 : 0);
