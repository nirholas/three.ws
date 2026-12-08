// Tests for the open SimReady prop pack: the committed object list
// (data/simready-props/objects.json) and every pure rule the builder and the
// assembler hold assets to (scripts/simready-props/lib.mjs): yielding to
// visitors, the license allowlist, validator, mass and judge verdicts, the
// resumable manifest, the daily cap and the projection.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	validateObjects,
	generationPrompt,
	forgeSubmitBody,
	chargedAttempts,
	assetStatusAfter,
	rerouteDecision,
	lineDecision,
	queuedDecision,
	licenseVerdict,
	validationVerdict,
	massVerdict,
	judgeVerdict,
	emptyManifest,
	attemptsToday,
	nextWork,
	seedFor,
	spreadOrder,
	packStats,
	publicIndex,
	datasetRecord,
	datasetCard,
	DATASET_FILES,
	PACK_LICENSE,
	PUBLIC_BASE,
	EXPORTER_CLASSES,
	TRELLIS_INSTANCE_USD_PER_S,
	EXPORT_INSTANCE_USD_PER_S,
	MAX_ATTEMPTS,
} from '../scripts/simready-props/lib.mjs';

const objectsDoc = JSON.parse(readFileSync(new URL('../data/simready-props/objects.json', import.meta.url), 'utf8'));

describe('object list', () => {
	it('passes the schema with no errors', () => {
		expect(validateObjects(objectsDoc)).toEqual([]);
	});

	it('holds at least 300 everyday objects across many classes', () => {
		expect(objectsDoc.objects.length).toBeGreaterThanOrEqual(300);
		const classes = new Set(objectsDoc.objects.map((o) => o.class));
		expect(classes.size).toBeGreaterThanOrEqual(30);
		for (const c of classes) expect(EXPORTER_CLASSES).toContain(c);
	});

	it('cites the standard for every standard-sized object', () => {
		const standard = objectsDoc.objects.filter((o) => o.size_basis === 'standard');
		expect(standard.length).toBeGreaterThan(0);
		for (const o of standard) expect(o.size_source).toMatch(/(Rules?|Laws|Specifications|Handbook|ASTM)\b.*\d/);
	});

	it('rejects the mistakes the schema exists to catch', () => {
		const good = objectsDoc.objects[0];
		const doc = (objects) => ({ schema: objectsDoc.schema, objects });
		expect(validateObjects(doc([good, good])).join(' ')).toMatch(/duplicate/);
		expect(validateObjects(doc([{ ...good, class: 'spaceship' }])).join(' ')).toMatch(/not an exporter class/);
		expect(validateObjects(doc([{ ...good, size_m: 99 }])).join(' ')).toMatch(/outside size_range_m/);
		expect(validateObjects(doc([{ ...good, prompt: 'a pistol on a table' }])).join(' ')).toMatch(/weapon, brand or person/);
		expect(validateObjects(doc([{ ...good, prompt: 'a sneaker with the nike logo' }])).join(' ')).toMatch(/weapon, brand or person/);
		expect(validateObjects(doc([{ ...good, id: 'Bad Id' }])).join(' ')).toMatch(/kebab-case/);
		expect(validateObjects(doc([{ ...good, size_basis: 'guess' }])).join(' ')).toMatch(/size_basis/);
		expect(validateObjects({ schema: 'x', objects: [] })[0]).toMatch(/schema/);
	});
});

describe('yield to visitors', () => {
	const clear = { in_line: false, your_turn: false, depth: 0, active: false };

	it('submits only when nobody waits and no provider is saturated', () => {
		expect(lineDecision(clear).submit).toBe(true);
	});

	it('waits while anyone is in line for the image rung', () => {
		const d = lineDecision({ ...clear, depth: 1, active: true });
		expect(d.submit).toBe(false);
		expect(d.reason).toMatch(/1 waiting/);
		expect(lineDecision({ ...clear, depth: 3 }).submit).toBe(false);
	});

	it('waits while the rung reports saturation with an empty line', () => {
		expect(lineDecision({ ...clear, active: true }).submit).toBe(false);
	});

	it('never submits on an unreadable or partial status', () => {
		expect(lineDecision(null).submit).toBe(false);
		expect(lineDecision({ depth: 0 }).submit).toBe(false);
		expect(lineDecision({ ...clear, in_line: true, check_again_seconds: 7 })).toMatchObject({ submit: false, waitSeconds: 7 });
	});

	it('gives up a queued place the moment someone else is waiting', () => {
		expect(queuedDecision({ position: 2, ahead: 1, depth: 2 }).action).toBe('leave');
		expect(queuedDecision({ in_line: true, position: 1, ahead: 0, depth: 2 }).action).toBe('leave');
	});

	it('holds a place only while alone, and goes when it is our turn', () => {
		expect(queuedDecision({ position: 1, ahead: 0, depth: 1, retry_after: 20 })).toEqual({ action: 'wait', waitSeconds: 20 });
		expect(queuedDecision({ in_line: true, your_turn: true, depth: 1 }).action).toBe('submit');
		expect(queuedDecision({ in_line: true, your_turn: true, depth: 2 }).action).toBe('leave');
		expect(queuedDecision({ position: 1, ahead: 0, depth: 1, retry_after: 900 }).waitSeconds).toBe(60);
	});
});

describe('license allowlist', () => {
	const open = { backend: 'trellis_selfhost', text_to_image_model: 'pollinations/flux', views_used: 1 };

	it('allows self-hosted TRELLIS from the Pollinations Classic reference, named as what it really serves', () => {
		expect(licenseVerdict(open).allowed).toBe(true);
		expect(licenseVerdict({ ...open, views_used: undefined }).allowed).toBe(true);
		// The Classic API rewrites model=flux to DreamShaper 8 LCM; the reason must
		// not claim FLUX.1 [schnell], which is not what painted the reference.
		expect(licenseVerdict(open).reason).toMatch(/DreamShaper 8 LCM/);
		expect(licenseVerdict(open).reason).not.toMatch(/schnell/i);
	});

	it('keeps the Hugging Face routed FLUX rungs out until their output terms are reviewed', () => {
		expect(licenseVerdict({ ...open, text_to_image_model: 'hf/fal-ai/flux-schnell' }).allowed).toBe(false);
		expect(licenseVerdict({ ...open, text_to_image_model: 'hf/wavespeed/flux-schnell' }).allowed).toBe(false);
	});

	it('excludes the hosted NIM reconstruction', () => {
		const v = licenseVerdict({ ...open, backend: 'nvidia' });
		expect(v.allowed).toBe(false);
		expect(v.reason).toMatch(/nvidia/);
	});

	it('excludes Gemini and NIM FLUX references', () => {
		expect(licenseVerdict({ ...open, text_to_image_model: 'vertex/gemini-2.5-flash-image' }).allowed).toBe(false);
		expect(licenseVerdict({ ...open, text_to_image_model: 'nvidia/flux.2-klein-4b' }).allowed).toBe(false);
		expect(licenseVerdict({ ...open, text_to_image_model: null }).allowed).toBe(false);
		expect(licenseVerdict({ ...open, text_to_image_model: 'pollinations/fluxy-gemini' }).allowed).toBe(false);
	});

	it('excludes fused Gemini turnaround views', () => {
		expect(licenseVerdict({ ...open, views_used: 4 }).allowed).toBe(false);
	});
});

const pass = (extra = {}) => ({ tool: 'x', errors: [], warnings: [], passed: true, ...extra });
const report = (over = {}) => ({
	exporter: { version: '1' },
	validation: {
		passed: true,
		usd: { usdchecker: pass({ openusd: '0.26.8', validators: 28 }), asset_validator: pass({ version: '1.18.0', rules: 40, warnings: [{ rule: 'r', message: 'm' }] }) },
		usdz: { usdchecker: pass(), asset_validator: pass() },
	},
	physics: { mass_kg: 4.2, volume_m3: 0.007, collision: { version: '1.0.14' } },
	stats: { size_m: [0.45, 0.9, 0.5] },
	...over,
});

describe('validation verdict', () => {
	it('passes with zero errors on both packages and records tool versions', () => {
		const v = validationVerdict(report());
		expect(v.passed).toBe(true);
		expect(v.warnings).toBe(1);
		expect(v.versions).toMatchObject({ openusd: '0.26.8', asset_validator: '1.18.0', coacd: '1.0.14' });
	});

	it('fails on any validator error, a missing run or a missing block', () => {
		const r = report();
		r.validation.usdz.asset_validator = pass({ errors: [{ rule: 'MissingDefaultPrim', message: 'no default prim' }], passed: false });
		r.validation.passed = false;
		expect(validationVerdict(r).errors[0]).toMatch(/usdz asset_validator: MissingDefaultPrim/);
		const missing = report();
		delete missing.validation.usd.usdchecker;
		expect(validationVerdict(missing).passed).toBe(false);
		expect(validationVerdict({}).passed).toBe(false);
	});
});

describe('mass verdict', () => {
	it('accepts a mass consistent with the size', () => {
		const v = massVerdict(report());
		expect(v.plausible).toBe(true);
		expect(v.fill_ratio).toBeCloseTo(0.0346, 3);
	});

	it('rejects an empty decomposition, an impossible volume and absurd density', () => {
		expect(massVerdict(report({ physics: { mass_kg: 0.01, volume_m3: 0.00001 } })).reason).toMatch(/fill/);
		expect(massVerdict(report({ physics: { mass_kg: 50, volume_m3: 1 } })).reason).toMatch(/exceeds/);
		expect(massVerdict(report({ physics: { mass_kg: 2000, volume_m3: 0.1 } })).reason).toMatch(/bulk density/);
		expect(massVerdict(report({ physics: { mass_kg: 0 } })).plausible).toBe(false);
		expect(massVerdict(report({ stats: {} })).plausible).toBe(false);
	});
});

describe('judge verdict', () => {
	const q = { pass: true, score: 0.8, qa_available: true };
	const clean = { brand_or_logo: false, readable_text: false };

	it('passes a judged, brand-free render', () => {
		expect(judgeVerdict(q, clean).outcome).toBe('pass');
	});

	it('holds when the fail-open judge did not actually run', () => {
		expect(judgeVerdict({ pass: true, qa_available: false }, clean).outcome).toBe('held');
		expect(judgeVerdict(q, null).outcome).toBe('held');
	});

	it('fails a judge rejection, a visible brand or readable text', () => {
		expect(judgeVerdict({ ...q, pass: false, reason: 'incomplete' }, clean)).toMatchObject({ outcome: 'fail', code: 'judge_failed' });
		expect(judgeVerdict(q, { brand_or_logo: true, readable_text: false, detail: 'swoosh' }).reason).toMatch(/swoosh/);
		expect(judgeVerdict(q, { brand_or_logo: false, readable_text: true })).toMatchObject({ outcome: 'fail', code: 'brand_visible' });
	});
});

describe('resumable manifest', () => {
	const objects = [
		{ id: 'a', class: 'chair' },
		{ id: 'b', class: 'chair' },
		{ id: 'c', class: 'cup' },
		{ id: 'd', class: 'cup' },
	];
	const now = new Date('2026-12-08T12:00:00Z');

	function manifest() {
		const m = emptyManifest({ account: 'threews-simready-props' });
		m.assets.a = { status: 'included', attempts: [{ started_at: '2026-12-08T01:00:00Z', outcome: 'included', gen_seconds: 120, total_seconds: 260, gpu_usd: 0.05 }] };
		m.assets.b = {
			status: 'excluded',
			attempts: [
				{ started_at: '2026-12-07T23:00:00Z', outcome: 'validation_failed', gen_seconds: 100, total_seconds: 200, gpu_usd: 0.04 },
				{ started_at: '2026-12-08T00:10:00Z', outcome: 'validation_failed', gen_seconds: 140, total_seconds: 240, gpu_usd: 0.06 },
			],
		};
		m.assets.c = { status: 'pending', attempts: [{ started_at: '2026-12-08T02:00:00Z', outcome: 'mass_implausible', gpu_usd: 0.05 }] };
		return m;
	}

	it('counts only attempts started on the current UTC day against the cap', () => {
		expect(attemptsToday(manifest(), now)).toBe(3);
	});

	it('resumes with pending retries and untouched objects, skipping finished ones', () => {
		const { held, fresh } = nextWork(manifest(), objects);
		expect(held).toEqual([]);
		expect(fresh.map((o) => o.id)).toEqual(['c', 'd']);
		const m = manifest();
		m.assets.c.attempts.push({ started_at: '2026-12-08T03:00:00Z', outcome: 'export_failed' });
		expect(nextWork(m, objects).fresh.map((o) => o.id)).toEqual(['d']);
		expect(MAX_ATTEMPTS).toBe(2);
		m.assets.d = { status: 'held', attempts: [{ started_at: '2026-12-08T04:00:00Z', outcome: 'held' }] };
		expect(nextWork(m, objects).held.map((o) => o.id)).toEqual(['d']);
	});

	it('resumes a final attempt that a stop interrupted instead of stranding the object as pending', () => {
		const m = manifest();
		// Stopped while the retry (attempt 2 of 2) was still generating: no outcome yet.
		m.assets.c.attempts.push({ started_at: '2026-12-08T03:00:00Z', forge_job: 'job-2' });
		expect(nextWork(m, objects).fresh.map((o) => o.id)).toEqual(['c', 'd']);
	});

	it('builds round-robin across classes so a partial run covers every class', () => {
		expect(spreadOrder(objects).map((o) => o.id)).toEqual(['a', 'c', 'b', 'd']);
		const order = spreadOrder(objectsDoc.objects);
		expect(order).toHaveLength(objectsDoc.objects.length);
		const firstClasses = new Set(order.slice(0, 38).map((o) => o.class));
		expect(firstClasses.size).toBe(new Set(objectsDoc.objects.map((o) => o.class)).size);
	});

	it('gives each attempt a new, stable seed', () => {
		expect(seedFor('a', 1)).toBe(seedFor('a', 1));
		expect(seedFor('a', 1)).not.toBe(seedFor('a', 2));
		expect(seedFor('a', 2)).toBeGreaterThanOrEqual(0);
		expect(seedFor('a', 2)).toBeLessThan(2147483647);
	});

	it('reports pass rate by class, exclusion counts, cost and a projected finish', () => {
		const s = packStats(manifest(), objects, { now });
		expect(s).toMatchObject({ included: 1, excluded: 1, held: 0, remaining: 2, attempts: 3, pass_rate: 0.5 });
		expect(s.by_class.chair).toMatchObject({ included: 1, excluded: 1, pass_rate: 0.5 });
		expect(s.exclusion_reasons).toEqual({ validation_failed: 1 });
		expect(s.failed_attempts).toEqual({ validation_failed: 2 });
		expect(s.median_generation_seconds).toBe(120);
		expect(s.gpu_usd_total).toBeCloseTo(0.15, 6);
		expect(s.gpu_usd_per_included_asset).toBeCloseTo(0.15, 6);
		expect(s.finish_date_at_cap).toBe('2026-12-09');
	});
});

describe('public index', () => {
	it('lists only included assets that have stored files, with their public fields', () => {
		const objects = [
			{ id: 'a', name: 'a', class: 'cup', prompt: 'a cup' },
			{ id: 'b', name: 'b', class: 'cup', prompt: 'b cup' },
			{ id: 'c', name: 'c', class: 'cup', prompt: 'c cup' },
		];
		const m = emptyManifest();
		m.assets.a = { status: 'included', seed: 7, mass_kg: 0.3, files: { glb: 'g', usdz: 'u' }, attempts: [{ started_at: '2026-12-08T00:00:00Z', outcome: 'included' }] };
		m.assets.b = { status: 'excluded', attempts: [{ started_at: '2026-12-08T00:00:00Z', outcome: 'license_excluded' }] };
		m.assets.c = { status: 'held', files: { glb: 'g' }, attempts: [{ started_at: '2026-12-08T00:00:00Z', outcome: 'held' }] };
		const idx = publicIndex(m, objects, { now: new Date('2026-12-08T10:00:00Z') });
		expect(idx.assets.map((a) => a.id)).toEqual(['a']);
		expect(idx.assets[0]).toMatchObject({ class: 'cup', seed: 7, mass_kg: 0.3, files: { glb: 'g', usdz: 'u' } });
		expect(idx.assets[0].attempts).toBeUndefined();
		expect(idx.stats.exclusion_reasons).toEqual({ license_excluded: 1 });
		expect(idx.license).toBe('CC0-1.0');
		expect(PACK_LICENSE).toBe('CC0-1.0');
	});
});

describe('cost rates', () => {
	it('prices an L4 TRELLIS instance and the CPU exporter from Cloud Run rates', () => {
		expect(TRELLIS_INSTANCE_USD_PER_S).toBeCloseTo(0.0003947, 7);
		expect(EXPORT_INSTANCE_USD_PER_S).toBeCloseTo(0.000176, 7);
	});
});

describe('dataset package', () => {
	const entry = {
		id: 'teacup',
		name: 'teacup',
		class: 'cup',
		prompt: 'a plain white ceramic teacup',
		size_m: [0.11, 0.09, 0.07],
		mass_kg: 0.21,
		density_kg_m3: 2400,
		material: 'ceramic',
		triangles: 30000,
		collision_hulls: 9,
		seed: 42,
		quality_score: 80,
		validators: { openusd: '0.26.8', usdchecker_validators: 28, asset_validator: '1.18.0', asset_validator_rules: 40, exporter: 'threews.usd.export.v1', coacd: '1.0.14' },
		files: { glb: 'g', usdz: 'u', usd_zip: 'z', report: 'r', preview: 'p' },
	};

	it('writes one metadata row per asset with relative paths and the validator versions', () => {
		const row = datasetRecord(entry);
		expect(row.file_name).toBe('assets/teacup/preview.png');
		expect(row).toMatchObject({
			usd_package: 'assets/teacup/asset.zip',
			usdz: 'assets/teacup/asset.usdz',
			glb: 'assets/teacup/model.glb',
			report: 'assets/teacup/report.json',
			openusd: '0.26.8',
			asset_validator: '1.18.0',
			coacd: '1.0.14',
			mass_kg: 0.21,
			seed: 42,
			license: 'CC0-1.0',
		});
		expect(Object.values(DATASET_FILES).sort()).toEqual(['asset.usdz', 'asset.zip', 'model.glb', 'preview.png', 'report.json']);
	});

	it('leaves a path null when the asset has no such file instead of inventing one', () => {
		const row = datasetRecord({ ...entry, files: { glb: 'g' } });
		expect(row.file_name).toBeNull();
		expect(row.usdz).toBeNull();
		expect(row.glb).toBe('assets/teacup/model.glb');
	});

	const index = {
		license: 'CC0-1.0',
		stats: {
			objects: 319,
			included: 1,
			excluded: 1,
			pass_rate: 0.5,
			by_class: { cup: { included: 1, excluded: 1, pass_rate: 0.5 } },
			exclusion_reasons: { validation_failed: 1 },
			median_generation_seconds: 130,
			median_asset_seconds: 300,
			median_gpu_usd_per_attempt: 0.05,
		},
		assets: [entry],
	};
	const card = datasetCard(index);

	it('states the license, the models, the hardware and the limits', () => {
		expect(card.startsWith('---\nlicense: cc0-1.0\n')).toBe(true);
		for (const needle of ['TRELLIS-image-large', 'DreamShaper 8 LCM', 'NVIDIA L4', 'CoACD', 'NVIDIA Asset Validator', 'Approximate mass', 'Convex collision', 'Generated geometry', 'CC0 1.0']) {
			expect(card).toContain(needle);
		}
		expect(card).toContain('| cup | 1 | 1 | 50% |');
		expect(card).toContain('| validator error | 1 |');
	});

	it('stays technical: no commercial vocabulary, no NVIDIA claim beyond Inception membership, no long dashes', () => {
		expect(card).not.toMatch(/\b(token|tokens|coin|crypto|price|pricing|monetiz\w*|revenue|\$THREE|solana|wallet|partner\w*|endorse\w*|premier)\b/i);
		expect(card).toContain('three.ws is a member of the NVIDIA Inception program.');
		expect(card).not.toMatch(/[\u2013\u2014]/);
	});
});

describe('/simready/props page wiring', () => {
	const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
	const html = read('pages/simready/props.html');
	const js = read('src/simready-props-page.js');
	const vercel = JSON.parse(read('vercel.json'));
	const vite = read('vite.config.js');
	const pages = JSON.stringify(JSON.parse(read('data/pages.json')));

	it('is routed before the filesystem phase, built, and served by the dev server', () => {
		const idx = vercel.routes.findIndex((r) => r.src === '/simready/props/?');
		const fsIdx = vercel.routes.findIndex((r) => r.handle === 'filesystem');
		expect(idx).toBeGreaterThan(-1);
		expect(vercel.routes[idx].dest).toBe('/simready/props.html');
		expect(fsIdx).toBeGreaterThan(idx);
		expect(vite).toContain("'simready-props': resolve(__dirname, 'pages/simready/props.html')");
		expect(vite).toContain("'/simready/props': resolve(root, 'pages/simready/props.html')");
	});

	it('is declared in data/pages.json and linked from the site nav', () => {
		expect(pages).toContain('"path":"/simready/props"');
		expect(read('public/nav-data.js')).toContain("href: '/simready/props'");
	});

	it('reads the index the builder publishes, not a copy', () => {
		expect(js).toContain(`'${PUBLIC_BASE}/index.json'`);
		expect(html).toContain('/src/simready-props-page.js');
	});

	it('has designed loading, empty, no-match and error states', () => {
		expect(html).toContain('skel-card');
		expect(js).toContain('The first props are still being built');
		expect(js).toContain('No props match');
		expect(js).toContain('The pack could not be loaded');
		expect(js).toContain('data-sp-retry');
	});

	it('carries no dash characters the house style bans', () => {
		expect(html).not.toMatch(/[\u2013\u2014]/);
		expect(js).not.toMatch(/[\u2013\u2014]/);
	});
});

describe('generationPrompt: the text Forge is sent for an object', () => {
	const objects = objectsDoc.objects;
	const byId = Object.fromEntries(objects.map((o) => [o.id, o]));

	// 2026-12-08: "a plain navy blue backpack" came back as a person wearing
	// backpack straps on both attempts (the reference image drew the wearer, and
	// TRELLIS reconstructed the person). Things people wear or carry must be
	// asked for standing alone.
	it('asks for a worn or carried object on its own, without naming a person', () => {
		for (const id of ['backpack', 'baseball-cap', 'sneaker', 'sunglasses', 'wristwatch', 'over-ear-headphones', 'pair-of-gloves', 'bicycle-helmet']) {
			const text = generationPrompt(byId[id]);
			expect(text.startsWith(byId[id].prompt)).toBe(true);
			expect(text).toMatch(/standalone object/);
			expect(text).not.toMatch(/\b(person|people|human|man|woman|model|wearer|worn|wearing)\b/i);
		}
	});

	it('sends every other object exactly as the list writes it', () => {
		for (const id of ['armchair', 'coffee-mug', 'wine-barrel', 'desk-lamp']) {
			expect(generationPrompt(byId[id])).toBe(byId[id].prompt);
		}
	});

	it('keeps every generation prompt inside the Forge prompt limit', () => {
		for (const o of objects) expect(generationPrompt(o).length).toBeLessThanOrEqual(300);
	});

	it('publishes the prompt that was sent beside the seed, so an asset can be regenerated', () => {
		const list = [
			{ id: 'cap', name: 'cap', class: 'hat', prompt: 'a plain navy baseball cap' },
			{ id: 'mug', name: 'mug', class: 'cup', prompt: 'a white mug' },
		];
		const m = emptyManifest();
		m.assets.cap = { status: 'included', seed: 3, generation_prompt: 'a plain navy baseball cap, shown alone as a standalone object', files: { glb: 'g' }, attempts: [] };
		m.assets.mug = { status: 'included', seed: 4, files: { glb: 'g' }, attempts: [] };
		const idx = publicIndex(m, list, { now: new Date('2026-12-08T10:00:00Z') });
		expect(idx.assets[0]).toMatchObject({ prompt: 'a plain navy baseball cap', generation_prompt: 'a plain navy baseball cap, shown alone as a standalone object' });
		expect(idx.assets[1].generation_prompt).toBe('a white mug');
		expect(datasetRecord(idx.assets[0]).generation_prompt).toBe('a plain navy baseball cap, shown alone as a standalone object');
	});
});

describe('lane reroutes do not use up an object', () => {
	// 2026-12-08 08:15: Forge served both computer-keyboard attempts on the
	// hosted NVIDIA lane (its self-host TRELLIS failover) although the builder
	// pinned trellis_selfhost. The license gate kept them out, but each counted
	// as one of the object's two tries, so the keyboard was excluded without
	// ever being generated on the lane the pack allows.
	const reroute = (n) => ({ n, outcome: 'license_excluded', backend: 'nvidia', started_at: '2026-12-08T08:15:00Z' });
	const judged = (n) => ({ n, outcome: 'judge_failed', backend: 'trellis_selfhost', started_at: '2026-12-08T08:00:00Z' });

	it('counts only attempts that ran on the open-release chain', () => {
		expect(chargedAttempts({ attempts: [reroute(1), reroute(2)] })).toBe(0);
		expect(chargedAttempts({ attempts: [judged(1), reroute(2)] })).toBe(1);
		expect(chargedAttempts({ attempts: [judged(1), judged(2)] })).toBe(2);
	});

	it('keeps a rerouted object pending and excludes one that failed twice on its own lane', () => {
		expect(assetStatusAfter({ attempts: [reroute(1), reroute(2)] })).toBe('pending');
		expect(assetStatusAfter({ attempts: [judged(1), reroute(2)] })).toBe('pending');
		expect(assetStatusAfter({ attempts: [judged(1), reroute(2), judged(3)] })).toBe('excluded');
		expect(assetStatusAfter({ attempts: [reroute(1), { n: 2, outcome: 'included' }] })).toBe('included');
		expect(assetStatusAfter({ attempts: [{ n: 1, outcome: 'held' }] })).toBe('held');
	});

	it('offers a rerouted object again in the next work', () => {
		const objects = [{ id: 'kb', class: 'keyboard' }];
		const m = emptyManifest();
		m.assets.kb = { status: 'pending', attempts: [reroute(1), reroute(2)] };
		expect(nextWork(m, objects).fresh.map((o) => o.id)).toEqual(['kb']);
	});

	it('names the last charged failure as the exclusion reason, not a reroute', () => {
		const objects = [{ id: 'kb', class: 'keyboard' }];
		const m = emptyManifest();
		m.assets.kb = { status: 'excluded', attempts: [judged(1), reroute(2), judged(3), reroute(4)] };
		const s = packStats(m, objects, { now: new Date('2026-12-08T10:00:00Z') });
		expect(s.exclusion_reasons).toEqual({ judge_failed: 1 });
		expect(s.failed_attempts).toEqual({ judge_failed: 2, license_excluded: 2 });
	});

	it('moves straight on after one reroute, backs off after a second and stops after three in a row', () => {
		// One reroute is usually that prompt's own reference image failing, not a
		// lane outage: the next object goes at once.
		expect(rerouteDecision(1)).toEqual({ action: 'next', seconds: 0 });
		expect(rerouteDecision(2)).toEqual({ action: 'next', seconds: 300 });
		expect(rerouteDecision(3).action).toBe('stop');
	});

	it('skips objects set aside for this run, so one rerouted prompt cannot stall the run', () => {
		const objects = [{ id: 'kb', class: 'keyboard' }, { id: 'mouse', class: 'mouse' }];
		const m = emptyManifest();
		m.assets.kb = { status: 'pending', attempts: [reroute(1)] };
		expect(nextWork(m, objects, new Set(['kb'])).fresh.map((o) => o.id)).toEqual(['mouse']);
		expect(nextWork(m, objects).fresh.map((o) => o.id)).toEqual(['kb', 'mouse']);
	});
});

describe('forgeSubmitBody: what the builder asks Forge for', () => {
	// 2026-12-08 08:15 and 08:20: three computer-keyboard "generations" came
	// back done in the same millisecond they were submitted, with backend
	// nvidia: Forge's result cache handed back an earlier public generation of
	// the same prompt. A cached result can be anyone's creation, and the pack
	// holds only generations its own account ran, so every submit skips the
	// cache read.
	it('always asks for a fresh generation on the self-host TRELLIS lane', () => {
		const body = forgeSubmitBody({ id: 'computer-keyboard', class: 'keyboard', prompt: 'a plain black computer keyboard' }, 2018724818);
		expect(body).toEqual({
			prompt: 'a plain black computer keyboard',
			seed: 2018724818,
			visibility: 'public',
			backend: 'trellis_selfhost',
			force_regenerate: true,
		});
	});

	it('sends the standalone prompt for worn objects', () => {
		expect(forgeSubmitBody({ id: 'beanie', class: 'hat', prompt: 'a knitted wool beanie' }, 1).prompt).toBe('a knitted wool beanie, shown alone as a standalone object');
	});

	it('keeps a cached result out of the pack even on the open lane', () => {
		const v = licenseVerdict({ backend: 'trellis_selfhost', text_to_image_model: 'pollinations/flux', views_used: 1, cached: true });
		expect(v.allowed).toBe(false);
		expect(v.reason).toMatch(/cached/);
	});
});
