#!/usr/bin/env node
// Backlit skin shots for docs/realism/skin-sss.md. Loads /app?bench once, freezes
// the avatar, puts the rim light behind the head, dims the key, fill, ambient and
// image-based light, then renders the same pose with each ?realism= variant
// (viewer.setRealism) and saves a face crop per variant. One page and one pose,
// so any pixel that differs between the files is the realism feature itself.
//
// realism-bench.mjs --light back dims the punctual lights only; the studio's
// image-based light then still floods the face and hides thin-feature
// translucency. This script dims that too.
//
// Usage: node scripts/realism-backlit-shots.mjs [--base http://localhost:4888]
//        [--model /avatars/default.glb] [--variants off,sss] [--adapter hardware]
//        [--out docs/realism/img] [--name skin-sss-backlit] [--env 0.12]
//        [--size 1440x960] [--crop 0.36,0.32,0.28,0.37]
// Exits 1 if the page logged an error or warning.

import { writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { launchBenchBrowser } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : dflt;
};
const base = opt('base', 'http://localhost:4888');
const model = opt('model', '/avatars/default.glb');
const variants = opt('variants', 'off,sss').split(',');
const adapter = opt('adapter', 'swiftshader');
const outDir = opt('out', 'docs/realism/img');
const name = opt('name', 'skin-sss-backlit');
const env = Number(opt('env', '0.12'));
const [W, H] = opt('size', '1440x960').split('x').map(Number);
const [fx, fy, fw, fh] = opt('crop', '0.36,0.32,0.28,0.37').split(',').map(Number);

const IGNORED = [/Outdated Optimize Dep/, /Failed to load resource: net::ERR_/, /GPU stall due to ReadPixels/];

const browser = await launchBenchBrowser({ adapter });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
	if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text()))) return;
	errors.push(`console.${m.type()}: ${m.text()}`);
});
await page.goto(`${base}/app?bench#model=${model}`, { waitUntil: 'domcontentloaded', timeout: 240000 });
await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout: 240000 });
await page.waitForTimeout(3500);
await page.evaluate(() => window.__viewerBench.freeze());
const renderer = await page.evaluate(() => {
	const gl = window.VIEWER.app.viewer.renderer.getContext?.();
	const dbg = gl?.getExtension?.('WEBGL_debug_renderer_info');
	return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
console.log(`renderer="${renderer}" env=${env}`);

mkdirSync(outDir, { recursive: true });
for (const variant of variants) {
	const dataUrl = await page.evaluate(
		([value, envIntensity]) => {
			const v = window.VIEWER.app.viewer;
			v.setRealism(value);
			for (const l of v.lights) {
				if (l.name === 'main_light' || l.name === 'fill_light') l.intensity = 0.05;
				if (l.name === 'ambient_light') l.intensity = 0.1;
				if (l.name === 'rim_light') {
					l.intensity = 6;
					l.position.set(-1.2, 1.2, -2);
				}
			}
			v.scene.environmentIntensity = envIntensity;
			// The first render compiles whatever the switch added; read the second
			// in the same task, before the drawing buffer is presented and cleared.
			v._cinematic.render(0);
			v._cinematic.render(0);
			return { url: v.renderer.domElement.toDataURL('image/png'), sss: v._cinematic?.sssEnabled === true };
		},
		[variant, env],
	);
	const src = PNG.sync.read(Buffer.from(dataUrl.url.split(',')[1], 'base64'));
	const out = new PNG({ width: Math.round(fw * src.width), height: Math.round(fh * src.height) });
	PNG.bitblt(src, out, Math.round(fx * src.width), Math.round(fy * src.height), out.width, out.height, 0, 0);
	const file = `${outDir}/${name}-${variant.replace(/[^a-z0-9]+/gi, '_')}.png`;
	writeFileSync(file, PNG.sync.write(out));
	console.log(`${variant.padEnd(12)} sssPass=${dataUrl.sss} -> ${file}`);
}
await browser.close();
for (const e of errors) console.log(`    ${e}`);
process.exit(errors.length ? 1 : 0);
