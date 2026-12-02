import { test, expect } from '@playwright/test';
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fetchReferenceAssets, APPLE, SIMREADY } from '../../scripts/usd-fetch-reference-assets.mjs';

// Work order 201: the OpenUSD viewer at /usd. A real Chromium drives the real viewer, which
// runs the real OpenUSD WebAssembly engine. The expected scale and up axis come from the
// reference OpenUSD (pxr, Python) run over the same files, recorded in
// tests/fixtures/usd/reference-bounds.json by scripts/usd-reference-bounds.py.

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, '..', 'fixtures', 'usd');
const REFERENCE = JSON.parse(readFileSync(join(FIXTURES, 'reference-bounds.json'), 'utf8'));
const WORKER_OUTPUTS = ['glasses-round', 'hat-baseball', 'hat-beanie', 'hat-cowboy', 'laurel-meetup'];
// Set USD_E2E_SLOW=4 on a busy machine: every wait below scales with it.
const SLOW = Number(process.env.USD_E2E_SLOW || 1);
const CACHE = process.env.USD_REFERENCE_CACHE || join(tmpdir(), 'threews-usd-reference-assets');
// Chromium's own performance note from the software GL used in CI, not from our code.
const BENIGN = [/GL Driver Message \(OpenGL, Performance/, /GPU stall due to ReadPixels/];

// A dropped folder has no server behind it: the engine asks the network for sibling textures and
// external material files it cannot read from the stage, and the browser logs each as a 404. The
// stage still opens. Folder cases pass { missingSiblings: true } to tolerate exactly that message.
const MISSING_SIBLING = /Failed to load resource: the server responded with a status of 404/;

function watch(page, { missingSiblings = false } = {}) {
	const problems = [];
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type())) return;
		if (BENIGN.some((re) => re.test(m.text()))) return;
		if (missingSiblings && MISSING_SIBLING.test(m.text())) return;
		problems.push(`${m.type()}: ${m.text()}`);
	});
	page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
	return problems;
}

async function opened(page) {
	await page.waitForSelector('#usd-side:not([hidden]), #usd-failed:not([hidden])', { timeout: 150_000 * SLOW });
	if (await page.$('#usd-failed:not([hidden])')) throw new Error(`viewer refused the file: ${await page.textContent('#usd-fail-reason')}`);
}

async function measured(page) {
	return page.evaluate(() => {
		const doc = window.__usd.doc;
		const s = doc.summary;
		return { mode: doc.mode, upAxis: s.stage.upAxis, metersPerUnit: s.stage.metersPerUnit, size: s.bounds ? s.bounds.size : null, meshes: s.counts.meshes, variantSets: s.variantSets.map((v) => `${v.primPath}:${v.setName}`) };
	});
}

// Skinned assets (the biplane) are posed by their skeleton, so only the unit scale is pinned:
// the reference box is the unskinned point cloud, and some viewer extent must still match one of its extents.
const SKINNED = new Set(['apple-biplane']);

function expectSize(actual, expected, label) {
	if (SKINNED.has(label)) {
		const hit = expected.some((e) => actual.some((v) => Math.abs(v - e) <= Math.max(e * 0.03, 0.002)));
		expect(hit, `${label} skinned scale: viewer ${actual} m vs reference ${expected} m`).toBe(true);
		return;
	}
	const a = [...actual].sort((x, y) => x - y);
	const e = [...expected].sort((x, y) => x - y);
	for (let i = 0; i < 3; i++) {
		const tol = Math.max(e[i] * 0.03, 0.002);
		expect(Math.abs(a[i] - e[i]), `${label} dimension ${i}: viewer ${a[i]} m vs reference ${e[i]} m`).toBeLessThanOrEqual(tol);
	}
}

async function openAndCheck(page, problems, id, how) {
	await page.goto('/usd');
	await page.waitForSelector('#usd-empty:not([hidden])');
	if (how.file) await page.setInputFiles('#usd-file', how.file);
	else await page.setInputFiles('#usd-dir', how.dir);
	await opened(page);
	const got = await measured(page);
	const ref = REFERENCE[id];
	expect(got.mode, 'the full OpenUSD engine, not the basic reader').toBe('wasm');
	expect(got.upAxis, `${id} up axis`).toBe(ref.upAxis);
	expect(got.metersPerUnit, `${id} meters per unit`).toBeCloseTo(ref.metersPerUnit, 6);
	expect(got.meshes, `${id} has meshes`).toBeGreaterThan(0);
	expectSize(got.size, ref.sizeMeters, id);
	expect(got.variantSets.length, `${id} variant sets`).toBe(Object.keys(ref.variants).length);
	expect(problems, `console problems opening ${id}`).toEqual([]);
	return got;
}

test.describe('/usd opens real USD with the right scale and up axis', () => {
	test.describe.configure({ timeout: 240_000 * SLOW });

	for (const id of WORKER_OUTPUTS) {
		test(`usd-export worker output ${id}`, async ({ page }) => {
			const problems = watch(page);
			await openAndCheck(page, problems, id, { file: join(FIXTURES, 'worker', `${id}.usdz`) });
		});
	}

	test.describe('published reference assets', () => {
		test.beforeAll(async () => {
			test.setTimeout(600_000 * SLOW);
			await fetchReferenceAssets(CACHE);
		});

		for (const a of APPLE) {
			test(`Apple sample ${a.id}`, async ({ page }) => {
				const problems = watch(page);
				await openAndCheck(page, problems, a.id, { file: join(CACHE, a.id, a.url.split('/').pop()) });
			});
		}

		for (const s of SIMREADY) {
			test(`NVIDIA SimReady ${s.id} (multi-file stage with payloads and variants)`, async ({ page }) => {
				const problems = watch(page, { missingSiblings: true });
				const got = await openAndCheck(page, problems, s.id, { dir: join(CACHE, s.id) });
				expect(got.variantSets.length).toBeGreaterThan(0);
				const arcs = await page.evaluate(() => window.__usd.doc.summary.arcs.length);
				expect(arcs, 'payloads or references are listed').toBeGreaterThan(0);
			});
		}
	});
});

test.describe('/usd variants, measuring, export', () => {
	test.describe.configure({ timeout: 240_000 * SLOW });

	test('switching a variant changes the scene and the round trip keeps it', async ({ page }, info) => {
		const problems = watch(page);
		await page.goto('/usd?model=/usd-samples/layered-stage.usda');
		await opened(page);
		await page.click('#tab-variants');

		const snapshot = () =>
			page.evaluate(() => {
				const doc = window.__usd.doc;
				const seat = [];
				doc.scene.traverse((o) => o.isMesh && seat.push({ name: o.name, color: o.material.color.getHexString() }));
				return { colors: seat.map((m) => m.color), height: doc.summary.bounds.size[1] };
			});

		const before = await snapshot();
		await page.selectOption('select[data-set="color"]', 'blue');
		await expect(page.locator('#usd-status')).toContainText('color is now blue');
		const afterColor = await snapshot();
		expect(afterColor.colors, 'a seat color changed').not.toEqual(before.colors);

		await page.selectOption('select[data-set="height"]', 'short');
		await expect(page.locator('#usd-status')).toContainText('height is now short');
		const afterHeight = await snapshot();
		expect(afterHeight.height, 'the short variant is lower').toBeLessThan(before.height * 0.8);

		const usda = await page.evaluate(() => window.__usd.doc.exportUsda());
		expect(usda).toContain('string color = "blue"');
		expect(usda).toContain('string height = "short"');
		expect(usda).toContain('references = </Library/Stool>');

		// Download the edited USDZ through the UI and keep it for the validator test below.
		const [download] = await Promise.all([page.waitForEvent('download'), page.click('#usd-usdz')]);
		const out = join(mkdtempSync(join(tmpdir(), 'usd-roundtrip-')), 'roundtrip.usdz');
		await download.saveAs(out);
		const bytes = readFileSync(out);
		expect(bytes.subarray(0, 2).toString()).toBe('PK');
		info.attach('roundtrip.usdz', { path: out });
		writeFileSync(join(tmpdir(), 'threews-usd-roundtrip.usdz'), bytes);
		expect(problems).toEqual([]);
	});

	test('the factory twin export (layers, layout variants, simulated shift) opens upright and in meters', async ({ page }) => {
		const problems = watch(page);
		await page.goto('/usd');
		await page.waitForSelector('#usd-empty:not([hidden])');
		await page.setInputFiles('#usd-dir', join(FIXTURES, 'twin-factory'));
		await opened(page);
		const got = await page.evaluate(() => {
			const d = window.__usd.doc;
			return { mode: d.mode, up: d.summary.stage.upAxis, mpu: d.summary.stage.metersPerUnit, size: d.summary.bounds.size, end: d.summary.stage.endTimeCode, layers: d.summary.counts.layers, sets: d.summary.variantSets.map((v) => v.variants) };
		});
		expect(got.mode).toBe('wasm');
		expect(got.up).toBe('Y');
		expect(got.mpu).toBe(1);
		expect(got.size[0], 'floor width in meters').toBeGreaterThan(20);
		expect(got.size[1], 'height in meters').toBeLessThan(6);
		expect(got.end, 'the simulated shift is animation').toBeGreaterThan(0);
		expect(got.layers).toBeGreaterThanOrEqual(4);
		expect(got.sets.flat()).toEqual(expect.arrayContaining(['current', 'optimized']));
		expect(problems.filter((p) => !/ERR_NETWORK_CHANGED/.test(p))).toEqual([]);
	});

	test('the round-tripped file passes usdchecker with 0 errors', async () => {
		const file = join(tmpdir(), 'threews-usd-roundtrip.usdz');
		test.skip(!existsSync(file), 'the round-trip test did not produce a file');
		const python = process.env.USD_PYTHON || 'python3';
		const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(join(HERE, '..', '..', 'workers', 'usd-export'))})
from validate import run_usdchecker
r = run_usdchecker(sys.argv[1])
print(json.dumps(r))
`;
		const run = spawnSync(python, ['-I', '-c', script, file], { encoding: 'utf8' });
		test.skip(run.status !== 0 && /No module named 'pxr'/.test(run.stderr), 'usd-core is not installed for this python (set USD_PYTHON)');
		expect(run.status, run.stderr).toBe(0);
		const report = JSON.parse(run.stdout.trim().split('\n').pop());
		expect(report.errors, JSON.stringify(report.errors)).toEqual([]);
		expect(report.passed).toBe(true);
	});

	test('measuring reports real-world meters and feet', async ({ page }) => {
		const problems = watch(page);
		// Tall enough that the whole viewport is on screen: a mouse click outside the window hits nothing.
		await page.setViewportSize({ width: 1280, height: 1200 });
		await page.goto('/usd');
		await page.setInputFiles('#usd-file', join(FIXTURES, 'worker', 'hat-beanie.usdz'));
		await opened(page);
		const reject = page.getByRole('button', { name: 'Reject' });
		if (await reject.isVisible().catch(() => false)) await reject.click();
		await page.click('#usd-measure');
		const box = await page.locator('#usd-view canvas').boundingBox();
		await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.5);
		await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.5);
		await expect(page.locator('#usd-readout')).toContainText(/\d+(\.\d+)? (cm|m) \(\d+\.\d+ ft\)/);
		expect(problems).toEqual([]);
	});

	test('a stage that cannot open shows a designed error with a way back', async ({ page }) => {
		await page.goto('/usd');
		await page.setInputFiles('#usd-file', { name: 'broken.usda', mimeType: 'text/plain', buffer: Buffer.from('this is not usd') });
		await page.waitForSelector('#usd-failed:not([hidden])', { timeout: 120_000 * SLOW });
		await expect(page.locator('#usd-fail-reason')).not.toBeEmpty();
		await page.click('#usd-retry');
		await expect(page.locator('#usd-empty')).toBeVisible();
	});
});

test.describe('the WebAssembly engine is isolated to /usd', () => {
	// The engine's own files, not every module with "openusd" in its name (the Forge export row is one).
	const WASM = /openusd[_-]pxr|openusd-wasm|\.wasm(\?|$)/i;

	for (const path of ['/', '/scene', '/forge']) {
		test(`${path} downloads no OpenUSD runtime`, async ({ page }) => {
			const hits = [];
			page.on('request', (r) => WASM.test(new URL(r.url()).pathname) && hits.push(r.url()));
			await page.goto(path, { waitUntil: 'networkidle' });
			expect(hits).toEqual([]);
		});
	}

	test('/usd downloads the engine only when a file is opened', async ({ page }) => {
		const hits = [];
		page.on('request', (r) => WASM.test(new URL(r.url()).pathname) && hits.push(r.url()));
		await page.goto('/usd', { waitUntil: 'networkidle' });
		await page.waitForSelector('#usd-empty:not([hidden])');
		expect(hits, 'nothing before a file is opened').toEqual([]);
		expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
		await page.setInputFiles('#usd-file', join(FIXTURES, 'worker', 'hat-beanie.usdz'));
		await opened(page);
		expect(hits.some((u) => u.endsWith('.wasm') || /\.wasm\?/.test(u))).toBe(true);
	});

	test('a page that is not /usd stays embeddable: no cross-origin isolation headers', async ({ request }) => {
		const res = await request.get('/scene');
		expect(res.headers()['cross-origin-embedder-policy']).toBeUndefined();
		expect(res.headers()['cross-origin-opener-policy']).toBeUndefined();
		const usd = await request.get('/usd');
		expect(usd.headers()['cross-origin-embedder-policy']).toBe('require-corp');
		expect(usd.headers()['cross-origin-opener-policy']).toBe('same-origin');
	});
});
