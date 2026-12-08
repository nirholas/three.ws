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

// Classes of things people wear or carry. Asked for plainly, the reference
// image tends to draw someone wearing the object, and the 3D model then
// reconstructs that person (on 2026-12-08 "a plain navy blue backpack" came
// back as a person with backpack straps on both attempts). Their generation
// prompt asks for the object alone, in words that name no person, since a
// negated "no person" still puts a person in the picture for a diffusion model.
export const STANDALONE_CLASSES = Object.freeze(new Set(['bag', 'shoe', 'hat', 'helmet', 'glasses', 'jewelry', 'garment', 'headphones']));
const STANDALONE_SUFFIX = ', shown alone as a standalone object';

export const FORGE_BACKEND = 'trellis_selfhost';

/**
 * The POST /api/forge body for one attempt. force_regenerate skips Forge's
 * result cache: a cached result can be another account's public generation of
 * the same prompt (on 2026-12-08 the keyboard came back instantly from one made
 * on the hosted NVIDIA lane), and the pack holds only generations it ran itself.
 */
export function forgeSubmitBody(object, seed) {
	return { prompt: generationPrompt(object), seed, visibility: 'public', backend: FORGE_BACKEND, force_regenerate: true };
}

/** The prompt Forge is sent for an object; the judge still scores against object.prompt. */
export function generationPrompt(object) {
	return STANDALONE_CLASSES.has(object.class) ? `${object.prompt}${STANDALONE_SUFFIX}` : object.prompt;
}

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

// The pack's license. Every component whose output ends up in an asset either
// claims no rights in that output or licenses only its own software; see
// docs/simready-prop-pack.md, "License", for the quoted clauses.
export const PACK_LICENSE = 'CC0-1.0';

// The one reference-image rung whose outputs are cleared for open release. The
// rung reports itself as "pollinations/flux", but Pollinations' Classic API
// (image.pollinations.ai) rewrites model=flux to "sana", which its registry
// serves as Lykon DreamShaper 8 LCM (CreativeML OpenRAIL-M, section 6: the
// licensor "claims no rights in the Output You generate using the Model").
const OPEN_IMAGE_MODELS = /^pollinations\/flux(?:$|[-/])/;
export const OPEN_IMAGE_MODEL_SERVED = 'DreamShaper 8 LCM (Pollinations Classic API, reported as pollinations/flux)';

/**
 * May this generation be released openly? See docs/simready-prop-pack.md,
 * "License". Allowed chain: self-hosted TRELLIS (MIT weights, our GPU) fed one
 * reference image from the keyless Pollinations Classic rung. Excluded, because
 * their terms restrict what may be done with the output:
 *   - backend "nvidia" (hosted TRELLIS NIM): NVIDIA API Trial Terms 1.2, 1.4, 4.2
 *     forbid production use and distribution of Generated Content;
 *   - a NIM FLUX reference image: same terms;
 *   - a Vertex Gemini reference or turnaround view: Service Specific Terms bar
 *     using output to build competing models and require us to keep end
 *     users from doing so, which an open dataset license cannot promise;
 *   - the Hugging Face routed FLUX.1 [schnell] rungs (fal, WaveSpeed): the
 *     weights are Apache-2.0, but those providers' own output terms were not
 *     reviewed for this pack, so their images stay out until they are.
 */
export function licenseVerdict(job) {
	const backend = job?.backend || null;
	const model = job?.text_to_image_model || null;
	const views = job?.views_used == null ? null : Number(job.views_used);
	const chain = { backend, text_to_image_model: model, views_used: views };
	if (job?.cached === true) return { allowed: false, reason: 'a cached result, not a generation this account ran', chain };
	if (backend !== 'trellis_selfhost') return { allowed: false, reason: `reconstruction backend ${backend || 'unknown'} is not open-release`, chain };
	if (!model || !OPEN_IMAGE_MODELS.test(model)) return { allowed: false, reason: `reference image model ${model || 'unknown'} is not open-release`, chain };
	if (views != null && views > 1) return { allowed: false, reason: `${views} views fused; turnaround views come from Vertex Gemini edits`, chain };
	return { allowed: true, reason: 'self-hosted TRELLIS from a Pollinations Classic (DreamShaper 8 LCM) reference', chain };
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
 * Attempts that count toward MAX_ATTEMPTS. A license exclusion means Forge
 * served that generation on a lane outside the open-release chain (its
 * self-host TRELLIS failover can land on the hosted NVIDIA lane, and the image
 * rung can fall back to a restricted model). That says nothing about the
 * object, so it does not use up one of the object's tries.
 */
export function chargedAttempts(asset) {
	return (asset?.attempts || []).filter((t) => t.outcome !== 'license_excluded').length;
}

/** The status an asset's recorded attempts put it in. */
export function assetStatusAfter(asset) {
	const last = (asset?.attempts || []).at(-1);
	if (!last?.outcome) return asset?.status || 'pending';
	if (last.outcome === 'included') return 'included';
	if (last.outcome === 'held') return 'held';
	return chargedAttempts(asset) >= MAX_ATTEMPTS ? 'excluded' : 'pending';
}

/** The last attempt that counted, whose failure is the asset's exclusion reason. */
export function lastChargedAttempt(asset) {
	return (asset?.attempts || []).filter((t) => t.outcome !== 'license_excluded').at(-1) || null;
}

export const REROUTE_LIMIT = 3;
export const REROUTE_BACKOFF_SECONDS = 300;

/**
 * After the n-th reroute in a row. The rerouted object is set aside for the
 * rest of the run either way and the next object goes: one reroute is most
 * often that prompt's own reference image failing (Forge then falls back to
 * NIM text-to-3D), not a lane outage, so the first moves on at once. A second
 * in a row, on a different object, waits for the self-host lane, and
 * REROUTE_LIMIT in a row stops the run rather than keep submitting jobs whose
 * output cannot go in the pack.
 */
export function rerouteDecision(consecutive) {
	if (consecutive >= REROUTE_LIMIT) return { action: 'stop', reason: `Forge served ${consecutive} generations in a row outside the open-release chain` };
	return { action: 'next', seconds: REROUTE_BACKOFF_SECONDS * (consecutive - 1) };
}

/**
 * What to do next, in object-list order: held assets get judged again first
 * (no new generation), then objects never finished, including one whose
 * attempt a stop interrupted. Included and excluded objects are done; an
 * object with MAX_ATTEMPTS charged failures (chargedAttempts) is excluded.
 * Ids in setAside (objects Forge rerouted this run) are skipped until the
 * next run.
 */
export function nextWork(manifest, objects, setAside = new Set()) {
	const held = [];
	const fresh = [];
	for (const o of objects) {
		const a = manifest?.assets?.[o.id];
		if (setAside.has(o.id) && a?.status !== 'held') continue;
		if (!a) fresh.push(o);
		else if (a.status === 'held') held.push(o);
		else if (a.status === 'pending') {
			// A new attempt is allowed below the cap; an attempt a stop interrupted
			// (no outcome yet) is resumed even when it is the last one allowed.
			const tries = a.attempts || [];
			const inFlight = tries.length > 0 && !tries.at(-1).outcome;
			if (inFlight || chargedAttempts(a) < MAX_ATTEMPTS) fresh.push(o);
		}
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
			const last = lastChargedAttempt(a)?.outcome || (a.attempts || []).at(-1)?.outcome || 'unknown';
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
			generation_prompt: a.generation_prompt || o.prompt,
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
		license: PACK_LICENSE,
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

// ── the dataset package (assemble.mjs) ───────────────────────────────────────

/** The files every asset folder holds, keyed by the manifest's `files` field. */
export const DATASET_FILES = Object.freeze({
	usd_zip: 'asset.zip',
	usdz: 'asset.usdz',
	glb: 'model.glb',
	preview: 'preview.png',
	report: 'report.json',
});

/**
 * One row of metadata.jsonl. `file_name` points at the preview so a dataset
 * viewer that reads image folders shows every asset with its columns; the
 * other paths are relative to the dataset root.
 */
export function datasetRecord(entry) {
	const dir = `assets/${entry.id}`;
	const paths = {};
	for (const [key, name] of Object.entries(DATASET_FILES)) if (entry.files?.[key]) paths[key] = `${dir}/${name}`;
	return {
		file_name: paths.preview || null,
		id: entry.id,
		name: entry.name,
		class: entry.class,
		prompt: entry.prompt,
		generation_prompt: entry.generation_prompt || entry.prompt,
		size_m: entry.size_m,
		mass_kg: entry.mass_kg,
		density_kg_m3: entry.density_kg_m3,
		material: entry.material,
		triangles: entry.triangles,
		collision_hulls: entry.collision_hulls,
		seed: entry.seed,
		quality_score: entry.quality_score,
		openusd: entry.validators?.openusd ?? null,
		usdchecker_validators: entry.validators?.usdchecker_validators ?? null,
		asset_validator: entry.validators?.asset_validator ?? null,
		asset_validator_rules: entry.validators?.asset_validator_rules ?? null,
		exporter: entry.validators?.exporter ?? null,
		coacd: entry.validators?.coacd ?? null,
		usd_package: paths.usd_zip || null,
		usdz: paths.usdz || null,
		glb: paths.glb || null,
		report: paths.report || null,
		license: PACK_LICENSE,
	};
}

const pct = (x) => (x == null ? 'n/a' : `${Math.round(x * 100)}%`);

/**
 * The dataset card (README.md with the Hugging Face front matter). Wording is
 * technical on purpose: how the assets were made, by which models, on what
 * hardware, their limits and the license. tests/simready-props.test.js holds
 * it to that (no commercial vocabulary, no claim beyond Inception membership).
 */
export function datasetCard(index, { repo = 'three-ws/simready-props' } = {}) {
	const s = index.stats || {};
	const assets = index.assets || [];
	const classes = [...new Set(assets.map((a) => a.class))].sort();
	const v = assets.find((a) => a.validators)?.validators || {};
	const sizeCat = assets.length < 1000 ? 'n<1K' : assets.length < 10000 ? '1K<n<10K' : '10K<n<100K';
	const classRows = Object.entries(s.by_class || {})
		.sort(([x], [y]) => x.localeCompare(y))
		.map(([c, r]) => `| ${c} | ${r.included} | ${r.excluded} | ${pct(r.pass_rate)} |`);
	const reasonRows = Object.entries(s.exclusion_reasons || {}).map(([code, n]) => `| ${OUTCOMES[code] || code} | ${n} |`);
	return `---
license: cc0-1.0
pretty_name: three.ws Simulation-Ready Props
language:
- en
task_categories:
- robotics
- text-to-3d
tags:
- openusd
- usd
- simready
- simulation
- physics
- synthetic-data
- 3d
- glb
size_categories:
- ${sizeCat}
---

# three.ws Simulation-Ready Props

${assets.length} everyday objects generated from text by [three.ws](https://three.ws) Forge and exported as
simulation-ready OpenUSD: real-world scale, convex collision, mass and inertia, friction and restitution,
semantic class labels, and a validator report per asset. Released under CC0 1.0 (public domain dedication).

Browse the pack with a 3D preview at https://three.ws/simready/props.

## Layout

\`\`\`
metadata.jsonl              one row per asset (columns below); file_name is the preview image
assets/<id>/asset.zip       OpenUSD package: asset.usda, asset.usd (binary crate) and textures/
assets/<id>/asset.usdz      the same stage as a single USDZ
assets/<id>/model.glb       the source mesh as generated (glTF binary)
assets/<id>/preview.png     768 px render of model.glb
assets/<id>/report.json     the exporter's report: scale, physics, semantics, every validator finding
LICENSE                     CC0 1.0 Universal
SHA256SUMS                  checksums of every file above
\`\`\`

Columns of \`metadata.jsonl\`: \`id\`, \`name\`, \`class\`, \`prompt\`, \`generation_prompt\` (the text
Forge was sent, which with \`seed\` reproduces the generation), \`size_m\` (bounding box after scaling, meters,
Z up), \`mass_kg\`, \`density_kg_m3\`, \`material\`, \`triangles\`, \`collision_hulls\`, \`seed\`, \`quality_score\`
(0-100 from the vision judge), the validator versions (\`openusd\`, \`usdchecker_validators\`, \`asset_validator\`,
\`asset_validator_rules\`), \`exporter\`, \`coacd\`, the file paths and \`license\`.

## How the assets were made

1. **Object list.** ${s.objects ?? 'Every'} generic everyday objects (furniture, containers, kitchenware, tools, toys,
   storage and more), each with a text prompt, a class label and a real-world longest dimension. Sizes cite a
   published standard where one exists (sports equipment, masonry units) and otherwise state a typical range.
   No brand or product names are used.
2. **Reference image.** One image per object from the keyless Pollinations Classic API, which serves
   Lykon DreamShaper 8 LCM (a Stable Diffusion 1.5 fine-tune, CreativeML OpenRAIL-M).
3. **3D reconstruction.** Microsoft TRELLIS (\`TRELLIS-image-large\`, MIT), self-hosted on one NVIDIA L4 GPU on
   Google Cloud Run. TRELLIS also bakes the PBR texture from its own Gaussian and mesh decoders.
4. **OpenUSD export.** The three.ws exporter (\`${v.exporter || 'threews.usd.export.v1'}\`) scales the mesh so its
   longest side matches the object's real size, decomposes it into convex hulls with CoACD ${v.coacd || ''},
   authors UsdPhysics rigid body, collision, mass (class density times mesh volume), inertia and a physics
   material, and applies UsdSemantics class labels. Stage units: meters, Z up.
5. **Validation.** OpenUSD ${v.openusd || ''} UsdValidation (the \`usdchecker\` engine, ${v.usdchecker_validators ?? ''} validators) and the
   NVIDIA Asset Validator ${v.asset_validator || ''} (${v.asset_validator_rules ?? ''} rules) run on both the USD package and the USDZ.
   An asset is included only with zero errors on both. Warnings are kept in \`report.json\`.
6. **Gates.** The mass must be consistent with the size and class (collision volume 2-100% of the bounding box,
   implied bulk density 5-9000 kg/m3). A vision quality judge scores the preview against the prompt, and a
   second check rejects any preview showing a brand, a logo or readable text. A failed asset is generated once
   more with a different seed and otherwise excluded.

## Numbers from the build

- Included: ${s.included ?? assets.length}; excluded: ${s.excluded ?? 0}; pass rate: ${pct(s.pass_rate)}.
- Median generation time per attempt: ${s.median_generation_seconds ?? 'n/a'} s on one L4 (the GPU time each asset
  takes); median end-to-end time per asset (generation, export, validation, judging): ${s.median_asset_seconds ?? 'n/a'} s.

| Class | Included | Excluded | Pass rate |
|---|---|---|---|
${classRows.join('\n') || '| (none yet) | 0 | 0 | n/a |'}

${reasonRows.length ? `| Exclusion reason | Assets |\n|---|---|\n${reasonRows.join('\n')}\n` : 'No asset has been excluded so far.\n'}
Classes present: ${classes.join(', ') || 'none'}.

## Limits

- **Generated geometry.** Shapes come from a single generated image. They look like the object, but are not
  measured from a real one: hidden sides are inferred, thin parts can be thick or fused, and meshes are not
  guaranteed watertight or manifold (the validator warnings in \`report.json\` say where).
- **Approximate mass.** Mass is a class density times the mesh volume, not a weighed value. Hollow objects
  (bins, cups, boxes) can come out heavier than the real thing.
- **Convex collision.** Collision is a CoACD convex decomposition, so concave detail (the inside of a cup,
  the gap under a chair rail) is approximated.
- **One material per asset.** Friction and restitution come from the class's dominant material.
- **Not articulated.** Doors, drawers and lids are part of a single rigid body.

## License

CC0 1.0 Universal. To the extent possible under law, three.ws waives all copyright and related rights in these
assets. No component in the pipeline claims rights in its output: CreativeML OpenRAIL-M section 6 says the
licensor "claims no rights in the Output You generate using the Model", and TRELLIS (MIT), CoACD (MIT) and
OpenUSD license only their software. The full reasoning, with every clause quoted, is at
https://github.com/nirholas/three.ws/blob/main/docs/simready-prop-pack.md.

Every asset was generated for this pack by three.ws's own account; none is a visitor's creation.

## About

three.ws is a member of the NVIDIA Inception program. Dataset repository: \`${repo}\`.
`;
}
