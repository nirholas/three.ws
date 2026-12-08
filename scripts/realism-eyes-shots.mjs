#!/usr/bin/env node
// Close-up eye renders for docs/realism/eyes.md: the same eyes at several camera
// azimuths, with eye shading off and on, so the iris parallax is visible as the
// iris sliding under the cornea. Reads the scene pass through
// window.__viewerBench.capture, so it works on the WebGL2 and the WebGPU backend.
//
// Usage: node scripts/realism-eyes-shots.mjs [--base http://localhost:4891]
//        [--model /avatars/default.glb] [--backend webgl|webgpu]
//        [--variants off,eyes] [--angles -40,0,40] [--blink 0] [--out docs/realism/img]
//        [--name eyes-default] [--size 640x400] [--adapter swiftshader|hardware]
//        [--sheet] write one PNG per variant with all angles side by side
//
// Prints per shot the console errors seen and the mean absolute pixel difference
// against the off variant at the same angle (the proof the effect shows).

import { writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { launchBenchBrowser } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : dflt;
};
const base = opt('base', 'http://localhost:4891');
const model = opt('model', '/avatars/default.glb');
const backend = opt('backend', 'webgl');
const variants = opt('variants', 'off,eyes').split(',');
const angles = opt('angles', '-40,0,40').split(',').map(Number);
const blink = Number(opt('blink', '0'));
const out = opt('out', 'docs/realism/img');
const name = opt('name', 'eyes');
const [W, H] = opt('size', '640x400').split('x').map(Number);
const adapter = opt('adapter', 'swiftshader');
const sheet = args.includes('--sheet');

const IGNORED = [/Outdated Optimize Dep/, /Failed to load resource: net::ERR_/, /GPU stall due to ReadPixels/];

function toPng(rgba, w, h) {
	const png = new PNG({ width: w, height: h });
	png.data = Buffer.from(rgba);
	return png;
}

function meanAbsDiff(a, b) {
	let sum = 0;
	for (let i = 0; i < a.length; i += 4) {
		sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
	}
	return sum / (a.length / 4) / 3;
}

const browser = await launchBenchBrowser({ adapter });
const shots = {};
const errors = [];
for (const variant of variants) {
	const ctx = await browser.newContext({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 1 });
	const page = await ctx.newPage();
		page.on('pageerror', (e) => errors.push(`${variant} pageerror: ${e.message}`));
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text()))) return;
		errors.push(`${variant} console.${m.type()}: ${m.text()}`);
	});
	const renderer = backend === 'webgpu' ? '&renderer=webgpu' : '';
	await page.goto(`${base}/app?bench&realism=${encodeURIComponent(variant)}${renderer}#model=${model}`, {
		waitUntil: 'domcontentloaded',
		timeout: 240000,
	});
	await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout: 240000 });
	await page.waitForTimeout(4000);
	await page.evaluate(() => window.__viewerBench.freeze());
	const info = await page.evaluate(() => ({ backend: window.__viewerBench.backend }));
	shots[variant] = [];
	for (const angle of angles) {
		const px = await page.evaluate(
			async ([w, h, deg, blinkWeight]) => {
				const viewer = window.VIEWER.app.viewer;
				// A gesture or clip that started after the first freeze (the agent's
				// load-start gesture lands seconds after load) would pose this angle
				// differently from the same angle of the other variant.
				window.__viewerBench.freeze();
				let eyes = null;
				viewer.content.traverse((o) => {
					// Skinned bounding spheres come from the bind pose and cull the avatar
					// once the camera is close; a close-up must always draw.
					if (o.isSkinnedMesh) o.frustumCulled = false;
					if (o.isMesh && /eye/i.test(`${o.name} ${o.material?.name || ''}`) && !/lash|brow/i.test(o.name)) {
						eyes = eyes || [];
						eyes.push(o);
					}
					if (o.isMesh && o.morphTargetDictionary) {
						// freeze() stops the motion but keeps the morph weights it caught:
						// look-at gaze (eyeLook*), squint and idle expression differ from
						// page to page, so every variant starts from the neutral face.
						o.morphTargetInfluences.fill(0);
						for (const k of ['eyeBlinkLeft', 'eyeBlinkRight']) {
							const i = o.morphTargetDictionary[k];
							if (i !== undefined) o.morphTargetInfluences[i] = blinkWeight;
						}
					}
				});
				const V3 = viewer.activeCamera.position.constructor;
				const centre = new V3();
				const tmp = new V3();
				// A skinned eye sits where its bones put it, not where its bind-pose
				// geometry says: SkinnedMesh.computeBoundingBox applies the skeleton.
				const boxOf = (e) => {
					if (e.isSkinnedMesh) {
						e.skeleton.update();
						e.computeBoundingBox();
						return e.boundingBox;
					}
					e.geometry.computeBoundingBox();
					return e.geometry.boundingBox;
				};
				for (const e of eyes) {
					boxOf(e).getCenter(tmp).applyMatrix4(e.matrixWorld);
					centre.add(tmp);
				}
				centre.multiplyScalar(1 / eyes.length);
				// Frame in world units: the viewer fits every model into a unit box, so
				// absolute distances differ per template. Use the world width of one eye.
				const bb = boxOf(eyes[0]);
				let lo = Infinity;
				let hi = -Infinity;
				let yLo = Infinity;
				let yHi = -Infinity;
				for (const x of [bb.min.x, bb.max.x]) {
					for (const y of [bb.min.y, bb.max.y]) {
						for (const z of [bb.min.z, bb.max.z]) {
							const w = tmp.set(x, y, z).applyMatrix4(eyes[0].matrixWorld);
							lo = Math.min(lo, w.x);
							hi = Math.max(hi, w.x);
							yLo = Math.min(yLo, w.y);
							yHi = Math.max(yHi, w.y);
						}
					}
				}
				const eyeWidth = hi - lo;
				// The parametric and MHR templates keep both eyeballs in one mesh
				// (wider than tall); frame that pair as tightly as two eye meshes.
				const pairMesh = eyes.length === 1 && eyeWidth > 1.8 * (yHi - yLo);
				const span = eyes.length > 1 ? eyeWidth * 4.2 : pairMesh ? eyeWidth * 1.6 : eyeWidth * 2.2;
				const dist = (span / 2 / 1.6) / Math.tan((10 * Math.PI) / 180);
				const cam = viewer.activeCamera;
				const a = (deg * Math.PI) / 180;
				cam.near = dist / 50;
				cam.fov = 20;
				cam.position.set(centre.x + Math.sin(a) * dist, centre.y, centre.z + Math.cos(a) * dist);
				// The live render loop keeps running OrbitControls, which re-aims the
				// camera at its own target; aim the controls, not just the camera.
				if (viewer.controls) {
					viewer.controls.target.copy(centre);
					viewer.controls.minDistance = 0;
					viewer.controls.enableDamping = false;
					viewer.controls.update();
				}
				cam.lookAt(centre);
				cam.updateProjectionMatrix();
				cam.updateMatrixWorld(true);
				return window.__viewerBench.capture(w, h);
			},
			[W, H, angle, blink],
		);
		shots[variant].push(Uint8Array.from(px));
	}
	console.log(`${variant}: backend=${info.backend}`);
	await ctx.close();
}
await browser.close();

mkdirSync(out, { recursive: true });
for (const variant of variants) {
	if (sheet) {
		const png = new PNG({ width: W * angles.length, height: H });
		shots[variant].forEach((px, i) => PNG.bitblt(toPng(px, W, H), png, 0, 0, W, H, i * W, 0));
		writeFileSync(`${out}/${name}-${variant}.png`, PNG.sync.write(png));
	} else {
		shots[variant].forEach((px, i) => {
			writeFileSync(`${out}/${name}-${variant}-${angles[i]}.png`, PNG.sync.write(toPng(px, W, H)));
		});
	}
}
if (shots.off) {
	for (const variant of variants.filter((v) => v !== 'off')) {
		angles.forEach((angle, i) => {
			console.log(`${variant} vs off at ${angle} deg: mean abs diff ${meanAbsDiff(shots[variant][i], shots.off[i]).toFixed(3)} / 255`);
		});
	}
}
console.log(`console errors or warnings: ${errors.length}`);
for (const e of errors) console.log(`  ${e}`);
