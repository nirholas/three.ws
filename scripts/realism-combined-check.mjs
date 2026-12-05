// Combined render check for the whole render-realism stack (docs/realism/).
// Loads each avatar in the real viewer with every realism feature on and then
// off, on WebGL2 and on WebGPU, and records for each run:
//   - the backend the viewer really got (WebGPU falls back to WebGL2 when the
//     adapter is missing, and the check reports that instead of hiding it),
//   - what the realism pass left on every classified material: WebGL2 patch ids
//     from the shared material-hooks registry, WebGPU node-material swaps,
//   - whether the screen-space scattering pass is live,
//   - console errors and warnings, and page errors,
//   - one cinematic frame, saved as a PNG for the gallery in docs/realism/README.md.
//
// Usage: node scripts/realism-combined-check.mjs [--base http://127.0.0.1:4899]
//        [--avatars default,parametric,mhr,splat] [--renderers webgl,webgpu]
//        [--shots docs/realism/img] [--json out.json] [--adapter swiftshader|hardware]
//        [--size 640x800] [--timeout 240000]
//
// Exits 1 when any run logs an error, or when a run's materials do not match
// its switches (a feature on with nothing applied, or anything left after off).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { launchBenchBrowser } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const AVATAR_MODELS = {
	default: '/avatars/default.glb',
	cz: '/avatars/cz.glb',
	parametric: '/avatars/parametric-base.glb',
	mhr: '/workers/avatar-reconstruction/templates/mhr.glb',
	// Gitignored sample from `npm run fetch:splat-avatars`; the realism passes
	// skip splat bodies, so this run proves they stay out of the way.
	splat: '/.cache/splat-avatars/sample7.splat-avatar.glb',
};
const base = opt('base', 'http://127.0.0.1:4899');
const avatars = opt('avatars', 'default,parametric,mhr').split(',');
const renderers = opt('renderers', 'webgl,webgpu').split(',');
const shotsDir = opt('shots', null);
const jsonOut = opt('json', null);
const adapter = opt('adapter', 'swiftshader');
const [W, H] = opt('size', '640x800').split('x').map(Number);
const ALL_ON = 'sss,skin-detail,eyes,hair';
const timeout = Number(opt('timeout', 240000));

const IGNORED = [
	/Failed to load resource: net::ERR_/,
	/GPU stall due to ReadPixels/,
	// Chromium's note when a software adapter is chosen for WebGPU.
	/WebGPU.*(software|fallback) adapter/i,
];

async function run(browser, avatar, renderer, variant) {
	const model = AVATAR_MODELS[avatar] || avatar;
	const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text()))) return;
		errors.push(`console.${m.type()}: ${m.text()}`);
	});
	const query = `bench&realism=${encodeURIComponent(variant)}${renderer === 'webgpu' ? '&renderer=webgpu' : ''}`;
	await page.goto(`${base}/app?${query}#model=${model}`, { waitUntil: 'domcontentloaded', timeout });
	await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout });
	// `loaded` flips when the proxy mesh is on stage; a splat avatar's Spark body
	// mounts after it (cold import plus splat decode), so wait for the mount too.
	await page.waitForFunction(
		() => {
			const v = window.VIEWER?.app?.viewer;
			return !v?.content?.userData?.splatAvatar || !!v._splatAvatar;
		},
		null,
		{ timeout },
	);
	// The eye twin on WebGPU swaps in after its own dynamic import; settle first.
	await page.waitForTimeout(4000);
	await page.evaluate(() => window.__viewerBench.freeze());

	const state = await page.evaluate(async () => {
		const { classifyAvatarNode } = await import('/src/shared/avatar-material-realism.js');
		const v = window.VIEWER.app.viewer;
		const PATCHES = Symbol.for('three.ws.realism.patches');
		const materials = [];
		v.content.traverse((node) => {
			if (!node.isMesh || !node.material) return;
			for (const m of Array.isArray(node.material) ? node.material : [node.material]) {
				const cls = classifyAvatarNode({ name: node.name, material: m });
				if (!cls) continue;
				const patches = m[PATCHES] ? [...m[PATCHES].patches.keys()] : [];
				const swaps = [];
				if (m.userData?.skinDetailNode) swaps.push('skin-detail');
				if (m.userData?.eyeShadingTSL) swaps.push('eye-shading');
				if (m.userData?.hairShadingNode) swaps.push('hair-shading');
				materials.push({ mesh: node.name, material: m.name, type: m.type, cls, applied: [...patches, ...swaps].sort() });
			}
		});
		return {
			backend: v.backend,
			splatAvatar: v.content.userData?.splatAvatar === true,
			splatMounted: !!v._splatAvatar,
			realism: { ...v._realism },
			sssPass: v._cinematic?.sssEnabled === true,
			materials,
		};
	});

	let shot = null;
	if (shotsDir) {
		mkdirSync(shotsDir, { recursive: true });
		shot = `${shotsDir}/combined-${avatar}-${renderer}-${variant === 'off' ? 'off' : 'on'}.png`;
		if (state.backend === 'webgpu') {
			// Headless software WebGPU cannot present to a canvas: read a target.
			const px = await page.evaluate(([w, h]) => window.__viewerBench.captureFrame(w, h), [W, H]);
			const png = new PNG({ width: W, height: H });
			png.data = Buffer.from(px);
			writeFileSync(shot, PNG.sync.write(png));
		} else {
			// The WebGL composer draws to the canvas; read it in the same task as
			// the render, before the presented frame clears the drawing buffer.
			const dataUrl = await page.evaluate(() => {
				const v = window.VIEWER.app.viewer;
				v._cinematic.render(0);
				return v.renderer.domElement.toDataURL('image/png');
			});
			writeFileSync(shot, Buffer.from(dataUrl.split(',')[1], 'base64'));
		}
		const { data } = PNG.sync.read(readFileSync(shot));
		let lit = 0;
		for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 30) lit++;
		state.litFraction = lit / (data.length / 4);
	}
	await ctx.close();
	return { avatar, renderer, variant, ...state, errors, shot };
}

// What each class must carry for the switches the viewer resolved.
const OWNERS = { skin: ['skinDetail'], eye: ['eyes'], hair: ['hair'] };
function mismatches(r) {
	const out = [];
	// The realism registry skips splat avatars whole: their body is Spark splats
	// and the proxy mesh only casts shadows and takes picks. Any feature on the
	// proxy is a leak, and a body that never mounted is a failed load.
	if (r.splatAvatar) {
		if (!r.splatMounted) out.push('splat body never mounted (proxy mesh on screen)');
		for (const m of r.materials) if (m.applied.length) out.push(`${m.mesh}: ${m.applied.join('+')} applied to a splat proxy`);
		return out;
	}
	for (const m of r.materials) {
		const keys = OWNERS[m.cls] || [];
		const anyOn = keys.some((k) => r.realism[k]);
		const hair = m.cls === 'hair' && /brow|lash/i.test(`${m.mesh} ${m.material}`);
		if (!anyOn && m.applied.length) out.push(`${m.mesh}: ${m.applied.join('+')} left on with ${m.cls} switches off`);
		if (anyOn && !hair && m.cls !== 'teeth' && !m.applied.length) out.push(`${m.mesh}: nothing applied with ${m.cls} on`);
	}
	return out;
}

const browser = await launchBenchBrowser({ adapter });
const results = [];
let failed = false;
try {
	for (const avatar of avatars) {
		for (const renderer of renderers) {
			for (const variant of [ALL_ON, 'off']) {
				let r;
				try {
					r = await run(browser, avatar, renderer, variant);
				} catch (err) {
					// A page that never loads (or a lost device) fails this run only.
					const reason = `run failed: ${err.message.split('\n')[0]}`;
					r = { avatar, renderer, variant, backend: 'none', realism: {}, sssPass: false, materials: [], errors: [reason], shot: null };
				}
				r.mismatches = mismatches(r);
				results.push(r);
				if (r.shot && !(r.litFraction > 0.02)) r.mismatches.push(`blank frame (${((r.litFraction || 0) * 100).toFixed(1)}% lit)`);
				const fell = r.backend === 'none' ? ' (DID NOT LOAD)' : renderer === 'webgpu' && r.backend !== 'webgpu' ? ' (FELL BACK TO WEBGL)' : '';
				console.log(
					`${avatar.padEnd(10)} ${renderer.padEnd(6)} ${(variant === 'off' ? 'off' : 'all-on').padEnd(6)} backend=${r.backend}${fell} sssPass=${r.sssPass} errors=${r.errors.length}${r.shot ? ` lit=${(r.litFraction * 100).toFixed(1)}%` : ''}`,
				);
				for (const m of r.materials) console.log(`    ${m.cls.padEnd(5)} ${m.mesh} [${m.type}] ${m.applied.join('+') || '-'}`);
				for (const e of r.errors) console.log(`    ${e}`);
				for (const e of r.mismatches) console.log(`    MISMATCH ${e}`);
				if (r.errors.length || r.mismatches.length) failed = true;
			}
		}
	}
} finally {
	await browser.close();
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
