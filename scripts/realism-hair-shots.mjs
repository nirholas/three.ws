#!/usr/bin/env node
// Hair close-ups for docs/realism/hair.md: the same hair at several camera
// azimuths with hair shading off and on, so the highlight is seen sliding along
// the strands as the view turns. Reads the scene pass through
// window.__viewerBench.capture, so it works on the WebGL2 and the WebGPU backend.
//
// Usage: node scripts/realism-hair-shots.mjs [--base http://localhost:4892]
//        [--model /avatars/default.glb] [--backend webgl|webgpu]
//        [--variants off,hair] [--angles -50,0,50] [--tint #8b4a2b] [--out docs/realism/img]
//        [--name hair-default] [--size 480x400] [--adapter swiftshader|hardware]
//        [--sheet] write one PNG per variant with all angles side by side
//        [--low-power] emulate a low-power phone (coarse pointer, 4 cores): the
//        viewer then runs without MSAA, so hair must keep its alpha test
//        [--one-page] load the avatar once, freeze one pose, and switch variants
//        with viewer.setRealism(): every variant sees the same pose, so the
//        bottom-quarter difference is exact (on a fast GPU the idle pose
//        freezes at a slightly different moment in each fresh page)
//
// Prints per shot the console errors seen, the mean absolute pixel difference
// against the off variant over the whole frame, and over the bottom quarter
// (body and shirt, no hair), which must stay at zero: the proof the effect only
// touches the hair. Also prints, per variant, the hair materials' transparency
// state (alpha-to-coverage, alpha test, blend, depth write) and the MSAA sample count the viewer
// passed to the realism features.

import { writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { launchBenchBrowser } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : dflt;
};
const base = opt('base', 'http://localhost:4892');
const model = opt('model', '/avatars/default.glb');
const backend = opt('backend', 'webgl');
const variants = opt('variants', 'off,hair').split(',');
const angles = opt('angles', '-50,0,50').split(',').map(Number);
const tint = opt('tint', '');
const out = opt('out', 'docs/realism/img');
const name = opt('name', 'hair');
const [W, H] = opt('size', '480x400').split('x').map(Number);
const adapter = opt('adapter', 'swiftshader');
const sheet = args.includes('--sheet');
const lowPower = args.includes('--low-power');
const onePage = args.includes('--one-page');

const IGNORED = [
	/Outdated Optimize Dep/,
	/Failed to load resource: net::ERR_/,
	/GPU stall due to ReadPixels/,
];

function toPng(rgba, w, h) {
	const png = new PNG({ width: w, height: h });
	png.data = Buffer.from(rgba);
	return png;
}

function meanAbsDiff(a, b, rowFrom = 0, rowTo = H) {
	let sum = 0;
	const from = rowFrom * W * 4;
	const to = rowTo * W * 4;
	for (let i = from; i < to; i += 4) {
		sum +=
			Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
	}
	return sum / ((to - from) / 4) / 3;
}

const browser = await launchBenchBrowser({ adapter });
const shots = {};
const errors = [];
// One pass per page: each variant in its own page, or all of them in one.
const passes = onePage ? [variants] : variants.map((v) => [v]);
for (const pass of passes) {
	const variant = pass[0];
	const ctx = await browser.newContext({
		viewport: { width: 960, height: 640 },
		deviceScaleFactor: 1,
		...(lowPower ? { hasTouch: true, isMobile: true } : {}),
	});
	if (lowPower) {
		// viewerLooksLowPower(): coarse pointer plus 4 cores or fewer.
		await ctx.addInitScript(() =>
			Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 4 }),
		);
	}
	const page = await ctx.newPage();
	page.on('pageerror', (e) => errors.push(`${pass.join('+')} pageerror: ${e.message}`));
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text())))
			return;
		errors.push(`${pass.join('+')} console.${m.type()}: ${m.text()}`);
	});
	const renderer = backend === 'webgpu' ? '&renderer=webgpu' : '';
	await page.goto(
		`${base}/app?bench&realism=${encodeURIComponent(variant)}${renderer}#model=${model}`,
		{
			waitUntil: 'domcontentloaded',
			timeout: 240000,
		},
	);
	await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout: 240000 });
	await page.waitForTimeout(4000);
	await page.evaluate(() => window.__viewerBench.freeze());
	for (const variant of pass) {
		if (variant !== pass[0])
			await page.evaluate((v) => window.VIEWER.app.viewer.setRealism(v), variant);
		const info = await page.evaluate(() => {
			const viewer = window.VIEWER.app.viewer;
			const hair = [];
			viewer.content.traverse((o) => {
				if (
					!o.isMesh ||
					!/hair/i.test(`${o.name} ${o.material?.name || ''}`) ||
					/lash|brow/i.test(o.name)
				)
					return;
				for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
					hair.push(
						`${m.name || o.name} a2c=${m.alphaToCoverage} alphaTest=${m.alphaTest} transparent=${m.transparent} depthWrite=${m.depthWrite}`,
					);
				}
			});
			return {
				backend: window.__viewerBench.backend,
				lowPower: !!viewer._lowPower,
				msaa: viewer._msaaSamples?.(),
				hair,
			};
		});
		shots[variant] = [];
		for (const angle of angles) {
			const px = await page.evaluate(
				async ([w, h, deg, tintHex]) => {
					const viewer = window.VIEWER.app.viewer;
					const hair = [];
					viewer.content.traverse((o) => {
						// Skinned bounding spheres come from the bind pose and cull the avatar
						// once the camera is close; a close-up must always draw.
						if (o.isSkinnedMesh) o.frustumCulled = false;
						if (
							o.isMesh &&
							/hair/i.test(`${o.name} ${o.material?.name || ''}`) &&
							!/lash|brow/i.test(o.name)
						) {
							hair.push(o);
							if (tintHex) {
								for (const m of Array.isArray(o.material)
									? o.material
									: [o.material])
									m.color.set(tintHex);
							}
						}
					});
					const V3 = viewer.activeCamera.position.constructor;
					const box = new V3();
					const lo = new V3(Infinity, Infinity, Infinity);
					const hi = new V3(-Infinity, -Infinity, -Infinity);
					for (const mesh of hair) {
						if (mesh.isSkinnedMesh) {
							mesh.skeleton.update();
							mesh.computeBoundingBox();
						} else {
							mesh.geometry.computeBoundingBox();
						}
						const bb = mesh.isSkinnedMesh
							? mesh.boundingBox
							: mesh.geometry.boundingBox;
						for (const x of [bb.min.x, bb.max.x]) {
							for (const y of [bb.min.y, bb.max.y]) {
								for (const z of [bb.min.z, bb.max.z]) {
									box.set(x, y, z).applyMatrix4(mesh.matrixWorld);
									lo.min(box);
									hi.max(box);
								}
							}
						}
					}
					const centre = lo.clone().add(hi).multiplyScalar(0.5);
					const size = hi.clone().sub(lo);
					// Frame the head: the hair box height, with the body below it in shot.
					const span = Math.max(size.y, size.x) * 1.5;
					const fov = 24;
					const dist = span / 2 / Math.tan((fov / 2) * (Math.PI / 180));
					const cam = viewer.activeCamera;
					const a = (deg * Math.PI) / 180;
					cam.near = dist / 50;
					cam.fov = fov;
					cam.position.set(
						centre.x + Math.sin(a) * dist,
						centre.y - size.y * 0.05,
						centre.z + Math.cos(a) * dist,
					);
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
				[W, H, angle, tint],
			);
			shots[variant].push(Uint8Array.from(px));
		}
		console.log(
			`${variant}: backend=${info.backend} lowPower=${info.lowPower} msaa=${info.msaa} ${info.hair.join('; ')}`,
		);
	}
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
			writeFileSync(
				`${out}/${name}-${variant}-${angles[i]}.png`,
				PNG.sync.write(toPng(px, W, H)),
			);
		});
	}
}
if (shots.off) {
	for (const variant of variants.filter((v) => v !== 'off')) {
		angles.forEach((angle, i) => {
			console.log(
				`${variant} vs off at ${angle} deg: mean abs diff ${meanAbsDiff(shots[variant][i], shots.off[i]).toFixed(3)} / 255, bottom quarter ${meanAbsDiff(shots[variant][i], shots.off[i], Math.floor(H * 0.75), H).toFixed(3)}`,
			);
		});
	}
}
console.log(`console errors or warnings: ${errors.length}`);
for (const e of errors) console.log(`  ${e}`);
