/**
 * Pure decisions behind the SimReady prop pack builder (build.mjs) and the
 * dataset assembler (assemble.mjs). Nothing here touches the network or the
 * disk, so every rule the pack is held to is unit-tested in
 * tests/simready-props.test.js:
 *
 *   validateObjects    the object list schema
 *   lineDecision       yield to visitors: submit only when nobody waits on the image rung
 *   queuedDecision     what to do when the line queued us anyway
 *   licenseVerdict     which generation chains may be released openly
 *   validationVerdict  usdchecker + NVIDIA Asset Validator, zero errors on USD and USDZ
 *   massVerdict        plausible mass for the measured size
 *   judgeVerdict       the Forge quality judge plus the brand and logo check
 *   attemptsToday / nextWork / packStats   the resumable manifest
 */

export const PACK_SCHEMA = 'three.ws/simready-props/manifest@1';
export const OBJECTS_SCHEMA = 'three.ws/simready-props/objects@1';
export const DAILY_CAP_DEFAULT = 150;
export const MAX_ATTEMPTS = 2;
export const BUCKET = 'three-ws-avatar-reconstructions';
export const PREFIX = 'simready-props';
export const PUBLIC_BASE = `https://storage.googleapis.com/${BUCKET}/${PREFIX}`;

// Cloud Run instance-based prices, us-central1 (Tier 1), from
// https://cloud.google.com/run/pricing, read 2026-12-08.
export const RATES = Object.freeze({
	l4_gpu_per_s: 0.0001867,
	vcpu_per_s: 0.000018,
	gib_per_s: 0.000002,
});
// model-trellis runs 1 L4, 8 vCPU, 32 GiB; usd-export-service runs 8 vCPU, 16 GiB.
export const TRELLIS_INSTANCE_USD_PER_S = RATES.l4_gpu_per_s + 8 * RATES.vcpu_per_s + 32 * RATES.gib_per_s;
export const EXPORT_INSTANCE_USD_PER_S = 8 * RATES.vcpu_per_s + 16 * RATES.gib_per_s;

// Class labels the OpenUSD exporter knows (workers/usd-export/semantics.py).
// A label outside this set would fall back to the generic class and lose its
// density and typical size, so the object list may only use these.
export const EXPORTER_CLASSES = Object.freeze([
	'chair', 'sofa', 'table', 'bed', 'cabinet', 'lamp', 'vase', 'cup', 'bottle', 'bowl', 'pot', 'box',
	'barrel', 'bag', 'headphones', 'phone', 'laptop', 'monitor', 'keyboard', 'camera', 'speaker',
	'game controller', 'device', 'shoe', 'helmet', 'hat', 'glasses', 'jewelry', 'garment', 'hammer',
	'tool', 'musical instrument', 'book', 'ball', 'toy', 'plant', 'rock', 'crystal', 'mushroom', 'fruit',
	'food',
]);

// Words that would make an entry a weapon, a brand or a person. The pack is
// everyday props only.
const BANNED_PROMPT_WORDS = /\b(gun|rifle|pistol|sword|knife fight|grenade|bomb|logo|brand|trademark|apple inc|nike|adidas|coca|pepsi|iphone|playstation|xbox|nintendo|lego|person|man|woman|child)\b/i;

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Every schema problem in an objects document, as readable strings. */
export function validateObjects(doc) {
	const errors = [];
	if (!doc || typeof doc !== 'object') return ['document is not an object'];
	if (doc.schema !== OBJECTS_SCHEMA) errors.push(`schema must be ${OBJECTS_SCHEMA}`);
	if (!Array.isArray(doc.objects)) return [...errors, 'objects must be an array'];
	const ids = new Set();
	const prompts = new Set();
	doc.objects.forEach((o, i) => {
		const at = `objects[${i}]${o?.id ? ` (${o.id})` : ''}`;
		if (!o || typeof o !== 'object') return errors.push(`${at} is not an object`);
		if (typeof o.id !== 'string' || !ID_RE.test(o.id) || o.id.length > 64) errors.push(`${at} id must be a kebab-case slug`);
		if (ids.has(o.id)) errors.push(`${at} id is a duplicate`);
		ids.add(o.id);
		if (typeof o.name !== 'string' || !o.name.trim()) errors.push(`${at} name is required`);
		if (!EXPORTER_CLASSES.includes(o.class)) errors.push(`${at} class "${o.class}" is not an exporter class`);
		if (typeof o.prompt !== 'string' || o.prompt.length < 3 || o.prompt.length > 300) errors.push(`${at} prompt must be 3-300 characters`);
		else if (BANNED_PROMPT_WORDS.test(o.prompt)) errors.push(`${at} prompt names a weapon, brand or person`);
		if (prompts.has(o.prompt)) errors.push(`${at} prompt is a duplicate`);
		prompts.add(o.prompt);
		const r = o.size_range_m;
		if (!(Number.isFinite(o.size_m) && o.size_m >= 0.01 && o.size_m <= 500)) errors.push(`${at} size_m must be 0.01-500 m`);
		if (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isFinite) || r[0] > r[1]) errors.push(`${at} size_range_m must be [min, max]`);
		else if (o.size_m < r[0] || o.size_m > r[1]) errors.push(`${at} size_m is outside size_range_m`);
		if (o.size_basis !== 'standard' && o.size_basis !== 'typical_range') errors.push(`${at} size_basis must be standard or typical_range`);
		if (typeof o.size_source !== 'string' || o.size_source.length < 10) errors.push(`${at} size_source must cite the standard or state the range basis`);
		if (o.density_kg_m3 != null && !(Number.isFinite(o.density_kg_m3) && o.density_kg_m3 >= 1 && o.density_kg_m3 <= 25000))
			errors.push(`${at} density_kg_m3 must be 1-25000`);
	});
	return errors;
}

/**
 * Yield to visitors. `status` is GET /api/forge?line=1. The builder starts a
 * job only when nobody is in line for the image rung and no provider has
 * stated a wait that has not passed (`active` covers both). Anything else is
 * a person waiting, and a person always goes first.
 */
export function lineDecision(status) {
	if (!status || typeof status !== 'object') return { submit: false, reason: 'line status unreadable', waitSeconds: 60 };
	if (status.in_line) return { submit: false, reason: 'already holding a place', waitSeconds: Number(status.check_again_seconds) || 15 };
	const depth = Number(status.depth) || 0;
	if (depth > 0) return { submit: false, reason: `${depth} waiting for the image rung`, waitSeconds: 90 };
	if (status.active === true) return { submit: false, reason: 'image rung saturated', waitSeconds: 60 };
	if (status.active !== false) return { submit: false, reason: 'line status incomplete', waitSeconds: 60 };
	return { submit: true, reason: 'line clear', waitSeconds: 0 };
}

/**
 * The submit raced a visitor and the line queued us (429 forge_queued), or we
 * are checking in on a held place. Hold the place only while nobody else is
 * in line; the moment anyone else waits, give the place up and back off.
 */
export function queuedDecision(body) {
	const depth = Number(body?.depth) || 0;
	const ahead = Number(body?.ahead) || 0;
	if (body?.your_turn === true && depth <= 1) return { action: 'submit', waitSeconds: 0 };
	if (ahead > 0 || depth > 1) return { action: 'leave', waitSeconds: 120 };
	const hint = Number(body?.check_again_seconds ?? body?.retry_after);
	return { action: 'wait', waitSeconds: Number.isFinite(hint) && hint > 0 ? Math.min(Math.max(hint, 5), 60) : 15 };
}

// The only image model whose outputs carry no restriction on open release:
// FLUX.1 [schnell], Apache-2.0, served keyless by Pollinations as "flux".
const OPEN_IMAGE_MODELS = /^pollinations\/flux(?:$|[-/])/;

/**
 * May this generation be released openly? See docs/simready-prop-pack.md,
 * "License". Allowed chain: self-hosted TRELLIS (MIT weights, our GPU) fed one
 * reference image painted by FLUX.1 [schnell] (Apache-2.0). Excluded:
 *   - backend "nvidia" (hosted TRELLIS NIM): NVIDIA API Trial Terms 1.2, 1.4, 4.2
 *     forbid production use and distribution of Generated Content;
 *   - a NIM FLUX reference image: same terms;
 *   - a Vertex Gemini reference or turnaround view: Service Specific Terms bar
 *     using output to build competing models and require us to keep end
 *     users from doing so, which an open dataset license cannot promise.
 */
export function licenseVerdict(job) {
	const backend = job?.backend || null;
	const model = job?.text_to_image_model || null;
	const views = job?.views_used == null ? null : Number(job.views_used);
	const chain = { backend, text_to_image_model: model, views_used: views };
	if (backend !== 'trellis_selfhost') return { allowed: false, reason: `reconstruction backend ${backend || 'unknown'} is not open-release`, chain };
	if (!model || !OPEN_IMAGE_MODELS.test(model)) return { allowed: false, reason: `reference image model ${model || 'unknown'} is not open-release`, chain };
	if (views != null && views > 1) return { allowed: false, reason: `${views} views fused; turnaround views come from Vertex Gemini edits`, chain };
	return { allowed: true, reason: 'self-hosted TRELLIS from a FLUX.1 [schnell] reference', chain };
}

/** Zero validator errors on both the USD and the USDZ, from the exporter's report.json. */
export function validationVerdict(report) {
	const v = report?.validation;
	if (!v) return { passed: false, errors: ['report has no validation block'], warnings: 0, versions: null };
	const errors = [];
	let warnings = 0;
	for (const pkg of ['usd', 'usdz']) {
		for (const tool of ['usdchecker', 'asset_validator']) {
			const r = v[pkg]?.[tool];
			if (!r) {
				errors.push(`${pkg} ${tool} did not run`);
				continue;
			}
			for (const e of r.errors || []) errors.push(`${pkg} ${tool}: ${e.rule ? `${e.rule}: ` : ''}${e.message || e}`);
			warnings += (r.warnings || []).length;
			if (r.passed !== true && !(r.errors || []).length) errors.push(`${pkg} ${tool} did not pass`);
		}
	}
	if (v.passed !== true && !errors.length) errors.push('validation did not pass');
	const versions = {
		openusd: v.usd?.usdchecker?.openusd || null,
		usdchecker_validators: v.usd?.usdchecker?.validators ?? null,
		asset_validator: v.usd?.asset_validator?.version || null,
		asset_validator_rules: v.usd?.asset_validator?.rules ?? null,
		exporter: report.exporter || null,
		coacd: report.physics?.collision?.version || null,
	};
	return { passed: errors.length === 0, errors, warnings, versions };
}

/**
 * Plausible mass. The exporter sets mass = class density x collision volume,
 * so the mass is only as good as that volume. The collision hulls must fill a
 * believable share of the bounding box (2-100 %): an empty or exploded
 * decomposition shows up here as a near-zero or impossible fill. The implied
 * bulk density must also be between 5 and 9000 kg/m3 (foam to solid steel).
 */
export function massVerdict(report) {
	const mass = Number(report?.physics?.mass_kg);
	const volume = Number(report?.physics?.volume_m3);
	const size = report?.stats?.size_m;
	if (!Number.isFinite(mass) || mass <= 0) return { plausible: false, reason: 'no positive mass authored' };
	if (!Array.isArray(size) || size.length !== 3 || !size.every((s) => Number.isFinite(s) && s > 0))
		return { plausible: false, reason: 'no measured size' };
	const bbox = size[0] * size[1] * size[2];
	const fill = Number.isFinite(volume) && volume > 0 ? volume / bbox : null;
	const bulk = mass / bbox;
	const out = { mass_kg: mass, fill_ratio: fill == null ? null : Number(fill.toFixed(4)), bulk_density_kg_m3: Number(bulk.toFixed(1)) };
	if (fill == null) return { ...out, plausible: false, reason: 'no collision volume' };
	if (fill < 0.02) return { ...out, plausible: false, reason: `collision hulls fill ${(fill * 100).toFixed(1)}% of the bounding box` };
	if (fill > 1.0001) return { ...out, plausible: false, reason: `collision volume exceeds the bounding box (${(fill * 100).toFixed(0)}%)` };
	if (bulk < 5 || bulk > 9000) return { ...out, plausible: false, reason: `implied bulk density ${bulk.toFixed(0)} kg/m3 is outside 5-9000` };
	return { ...out, plausible: true, reason: 'mass consistent with size and class density' };
}

/**
 * The quality judge (runQualityGate) and the brand check (a vision question)
 * together. A judge that could not run is not a pass: the asset is held and
 * judged again on a later run.
 */
export function judgeVerdict(quality, brand) {
	if (!quality || quality.qa_available !== true) return { outcome: 'held', reason: 'quality judge unavailable' };
	if (quality.pass !== true) return { outcome: 'fail', code: 'judge_failed', reason: `quality judge: ${quality.reason || 'did not pass'}`.slice(0, 240) };
	if (!brand || typeof brand !== 'object' || typeof brand.brand_or_logo !== 'boolean') return { outcome: 'held', reason: 'brand check unavailable' };
	if (brand.brand_or_logo) return { outcome: 'fail', code: 'brand_visible', reason: `brand or logo visible${brand.detail ? `: ${brand.detail}` : ''}`.slice(0, 240) };
	if (brand.readable_text) return { outcome: 'fail', code: 'brand_visible', reason: `readable text visible${brand.detail ? `: ${brand.detail}` : ''}`.slice(0, 240) };
	return { outcome: 'pass', reason: `quality ${quality.score ?? 'pass'}, no brand, logo or text` };
}

export function emptyManifest({ account, dailyCap = DAILY_CAP_DEFAULT } = {}) {
	return { schema: PACK_SCHEMA, account: account || null, daily_cap: dailyCap, updated_at: null, assets: {} };
}

const utcDay = (iso) => String(iso || '').slice(0, 10);

/** Generations started on the UTC day of `now`; the daily cap counts these. */
export function attemptsToday(manifest, now = new Date()) {
	const day = now.toISOString().slice(0, 10);
	let n = 0;
	for (const a of Object.values(manifest?.assets || {})) for (const t of a.attempts || []) if (utcDay(t.started_at) === day) n += 1;
	return n;
}

/**
 * What to do next, in object-list order: held assets get judged again first
 * (no new generation), then objects never finished. Included and excluded
 * objects are done; an object with MAX_ATTEMPTS failed attempts is excluded.
 */
export function nextWork(manifest, objects) {
	const held = [];
	const fresh = [];
	for (const o of objects) {
		const a = manifest?.assets?.[o.id];
		if (!a) fresh.push(o);
		else if (a.status === 'held') held.push(o);
		else if (a.status === 'pending' && (a.attempts || []).length < MAX_ATTEMPTS) fresh.push(o);
	}
	return { held, fresh };
}

/**
 * Build order: one object per class in turn (round-robin, list order within a
 * class), so a partial run already covers every class and the per-class pass
 * rates mean something early.
 */
export function spreadOrder(objects) {
	const queues = new Map();
	for (const o of objects) {
		if (!queues.has(o.class)) queues.set(o.class, []);
		queues.get(o.class).push(o);
	}
	const out = [];
	while (out.length < objects.length) {
		for (const q of queues.values()) if (q.length) out.push(q.shift());
	}
	return out;
}

/** A new seed per attempt, stable for a given object and attempt number. */
export function seedFor(id, attempt) {
	let h = 2166136261;
	for (const ch of `${id}#${attempt}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
	return h % 2147483647;
}

/** The numbers the doc and the page report, from the manifest alone. */
export function packStats(manifest, objects, { now = new Date() } = {}) {
	const byClass = {};
	const reasons = {};
	const failedAttempts = {};
	let included = 0;
	let excluded = 0;
	let held = 0;
	const genSeconds = [];
	const assetSeconds = [];
	const gpuUsd = [];
	let attempts = 0;
	const days = new Set();
	for (const o of objects) {
		const a = manifest?.assets?.[o.id];
		if (!a || a.status === 'pending') continue;
		const c = (byClass[o.class] ||= { included: 0, excluded: 0, held: 0 });
		for (const t of a.attempts || []) {
			attempts += 1;
			days.add(utcDay(t.started_at));
			if (Number.isFinite(t.gen_seconds)) genSeconds.push(t.gen_seconds);
			if (Number.isFinite(t.total_seconds)) assetSeconds.push(t.total_seconds);
			if (Number.isFinite(t.gpu_usd)) gpuUsd.push(t.gpu_usd);
			if (t.outcome && t.outcome !== 'included' && t.outcome !== 'held') {
				failedAttempts[t.outcome] = (failedAttempts[t.outcome] || 0) + 1;
			}
		}
		if (a.status === 'included') {
			included += 1;
			c.included += 1;
		} else if (a.status === 'excluded') {
			excluded += 1;
			c.excluded += 1;
			const last = (a.attempts || []).at(-1)?.outcome || 'unknown';
			reasons[last] = (reasons[last] || 0) + 1;
		} else if (a.status === 'held') {
			held += 1;
			c.held += 1;
		}
	}
	const median = (xs) => {
		if (!xs.length) return null;
		const s = [...xs].sort((x, y) => x - y);
		const m = s.length >> 1;
		return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
	};
	const sum = (xs) => xs.reduce((x, y) => x + y, 0);
	const decided = included + excluded;
	const passRate = decided ? included / decided : null;
	const remaining = objects.filter((o) => {
		const s = manifest?.assets?.[o.id]?.status;
		return !s || s === 'pending' || s === 'held';
	}).length;
	const attemptsPerObject = decided ? attempts / (decided + held) : MAX_ATTEMPTS;
	const cap = manifest?.daily_cap || DAILY_CAP_DEFAULT;
	const daysLeft = Math.ceil((remaining * attemptsPerObject) / cap);
	const finish = new Date(now.getTime() + daysLeft * 86400000).toISOString().slice(0, 10);
	for (const c of Object.values(byClass)) {
		const d = c.included + c.excluded;
		c.pass_rate = d ? Number((c.included / d).toFixed(3)) : null;
	}
	return {
		objects: objects.length,
		included,
		excluded,
		held,
		remaining,
		attempts,
		pass_rate: passRate == null ? null : Number(passRate.toFixed(3)),
		by_class: byClass,
		exclusion_reasons: reasons,
		failed_attempts: failedAttempts,
		median_generation_seconds: median(genSeconds),
		median_asset_seconds: median(assetSeconds),
		median_gpu_usd_per_attempt: median(gpuUsd),
		gpu_usd_total: Number(sum(gpuUsd).toFixed(4)),
		gpu_usd_per_included_asset: included ? Number((sum(gpuUsd) / included).toFixed(4)) : null,
		attempts_per_object: Number(attemptsPerObject.toFixed(2)),
		daily_cap: cap,
		finish_date_at_cap: remaining ? finish : now.toISOString().slice(0, 10),
	};
}

/**
 * The small public index the /simready/props page reads: included assets with
 * only the fields a visitor needs, plus the run's numbers. The full manifest
 * (every attempt) is published beside it for anyone auditing the build.
 */
export function publicIndex(manifest, objects, { now = new Date() } = {}) {
	const assets = [];
	for (const o of objects) {
		const a = manifest?.assets?.[o.id];
		if (a?.status !== 'included' || !a.files) continue;
		assets.push({
			id: o.id,
			name: o.name,
			class: o.class,
			prompt: o.prompt,
			size_m: a.size_m,
			mass_kg: a.mass_kg,
			density_kg_m3: a.density_kg_m3,
			material: a.material,
			triangles: a.triangles,
			collision_hulls: a.collision_hulls,
			seed: a.seed,
			quality_score: a.quality_score,
			validators: a.validators,
			files: a.files,
		});
	}
	return {
		schema: 'three.ws/simready-props/index@1',
		license: 'CC-BY-4.0',
		generated_at: now.toISOString(),
		stats: packStats(manifest, objects, { now }),
		assets,
	};
}

/** Short, stable reason codes the exclusion counts are grouped by. */
export const OUTCOMES = Object.freeze({
	generation_failed: 'generation failed',
	license_excluded: 'generation chain is not open-release',
	export_failed: 'OpenUSD export failed',
	validation_failed: 'validator error',
	mass_implausible: 'implausible mass',
	judge_failed: 'quality judge failed',
	brand_visible: 'brand, logo or text visible',
});
