#!/usr/bin/env node
// Frame-time harness for animated splat avatars (src/splat-avatar/). Opens the
// Playwright harness page with a splat avatar playing its idle clip and records,
// per run: load time, splats drawn (after the low-power cap), the median and p95
// interval between animation frames, and the median and p95 CPU cost of the
// per-frame bone update (SplatAvatarRuntime.update: read the posed rig, write one
// dual quaternion per joint, upload the bone texture).
//
// Usage: node scripts/splat-avatar-bench.mjs [--base http://localhost:4897]
//        [--model /.cache/splat-avatars/sample7-300000.splat-avatar.glb]
//        [--profiles desktop,lowpower] [--seconds 20] [--cpu 1]
//        [--adapter swiftshader|hardware] [--json out.json]
//
//   --profiles lowpower emulates the devices viewerLooksLowPower() matches (coarse
//              pointer, 4 cores), which is what turns the splat cap on.
//   --cpu      CDP CPU throttling rate (4 is a mid-range laptop on a fast desktop).
//
// Build the 300k fixture first: node scripts/build-splat-avatar-perf-fixture.mjs.
// Headless software adapters measure code paths, not GPU hardware: label the
// numbers with the adapter line this prints (see scripts/lib/bench-browser.mjs
// for driving a real GPU).

import { writeFileSync } from 'node:fs';
import { launchBenchBrowser, probeAdapters } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : dflt;
};
const base = opt('base', 'http://localhost:4897').replace(/\/+$/, '');
const model = opt('model', '/.cache/splat-avatars/sample7-300000.splat-avatar.glb');
const profiles = opt('profiles', 'desktop,lowpower').split(',');
const seconds = Number(opt('seconds', '20'));
const cpu = Number(opt('cpu', '1'));
const adapter = opt('adapter', 'swiftshader');
const jsonOut = opt('json', '');

const CONSENT = JSON.stringify({ analytics: 'denied', ts: '2026-12-05T00:00:00.000Z', v: 1 });

async function run(browser, profile) {
	const lowPower = profile === 'lowpower';
	const context = await browser.newContext({
		viewport: { width: 960, height: 640 },
		...(lowPower ? { hasTouch: true, isMobile: true } : {}),
	});
	await context.addInitScript(
		([consent, lp]) => {
			localStorage.setItem('threews:cookie-consent', consent);
			if (lp) Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 4 });
		},
		[CONSENT, lowPower],
	);
	const page = await context.newPage();
	const errors = [];
	page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
	page.on('pageerror', (e) => errors.push(e.message));
	if (cpu > 1) {
		const cdp = await context.newCDPSession(page);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
	}
	const t0 = Date.now();
	await page.goto(`${base}/agent-3d-splat-avatar-harness.html?src=${encodeURIComponent(model)}`, { waitUntil: 'domcontentloaded', timeout: 600_000 });
	await page.waitForFunction(() => document.getElementById('a3d')?._viewer?._splatAvatar, null, { timeout: 600_000 });
	const loadMs = Date.now() - t0;
	const stats = await page.evaluate(async (ms) => {
		const v = document.getElementById('a3d')._viewer;
		const rt = v._splatAvatar.runtime;
		// Let the first sorts and the idle fade-in settle before measuring.
		await new Promise((r) => setTimeout(r, 3000));
		const updates = [];
		const update = rt.update;
		rt.update = function timedUpdate() {
			const t = performance.now();
			update.call(this);
			updates.push(performance.now() - t);
		};
		const intervals = [];
		let last = performance.now();
		const hook = () => {
			const t = performance.now();
			intervals.push(t - last);
			last = t;
		};
		v._afterAnimateHooks.push(hook);
		await new Promise((r) => setTimeout(r, ms));
		v._afterAnimateHooks.splice(v._afterAnimateHooks.indexOf(hook), 1);
		rt.update = update;
		const q = (a, p) => {
			const s = [...a].sort((x, y) => x - y);
			return s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2) : null;
		};
		return {
			lowPower: !!v._lowPower,
			splats: rt.count,
			sourceSplats: rt.sourceCount,
			bones: rt.bones.length,
			frames: intervals.length,
			medianFrameMs: q(intervals, 0.5),
			p95FrameMs: q(intervals, 0.95),
			medianUpdateMs: q(updates, 0.5),
			p95UpdateMs: q(updates, 0.95),
		};
	}, seconds * 1000);
	await context.close();
	return { profile, cpu, loadMs, ...stats, errors };
}

const browser = await launchBenchBrowser({ adapter });
try {
	const adapters = await probeAdapters(browser, base);
	console.log(`adapter: ${adapter} (WebGL2: ${adapters.webgl2})`);
	const results = [];
	for (const profile of profiles) {
		const r = await run(browser, profile);
		results.push(r);
		console.log(JSON.stringify(r));
	}
	if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ adapter, webgl2: adapters.webgl2, model, seconds, results }, null, '\t') + '\n');
} finally {
	await browser.close();
}
