#!/usr/bin/env node
/**
 * Build the open SimReady prop pack, one object at a time, politely.
 *
 * For each object in data/simready-props/objects.json, one class at a time in turn:
 *   1. yield: start only when GET /api/forge?line=1 shows nobody waiting on the
 *      image rung and no provider saturated (lib.lineDecision). A place the line
 *      hands us anyway is given up the moment anyone else joins (queuedDecision).
 *   2. generate on Forge under the pack's own account (SIMREADY_PACK_API_KEY),
 *      pinned to the self-hosted TRELLIS lane, with a per-attempt seed.
 *   3. license: keep only the open-release chain (lib.licenseVerdict).
 *   4. export to OpenUSD through workers/usd-export (api/_lib/usd-export.js),
 *      scaled to the object's real size, labeled with its class.
 *   5. validate: zero usdchecker and NVIDIA Asset Validator errors on the USD
 *      and the USDZ, and a plausible mass (validationVerdict, massVerdict).
 *   6. preview: a 768px render from POST /api/render/glb, judged by the Forge
 *      quality judge plus a brand, logo and text check (judgeVerdict).
 *   7. store the GLB, USDZ, USD package, report and preview under
 *      gs://three-ws-avatar-reconstructions/simready-props/<id>/ and publish the
 *      manifest beside them (the /simready/props page reads it).
 *
 * A failure is retried once with a new seed; a second failure excludes the
 * object with its reason. Every stage is checkpointed into the manifest, so a
 * stop (Ctrl-C, a reboot) resumes the in-flight job on the next run instead of
 * paying for it twice. At most --daily-cap generations start per UTC day.
 *
 * Usage:
 *   node scripts/simready-props/build.mjs                    # run until done or capped
 *   node scripts/simready-props/build.mjs --included 25      # stop at 25 included assets
 *   node scripts/simready-props/build.mjs --max-attempts 10  # start at most 10 generations
 *   node scripts/simready-props/build.mjs --only dining-chair,teacup
 *   node scripts/simready-props/build.mjs --status           # print the numbers, change nothing
 *
 * Needs: SIMREADY_PACK_API_KEY in .env (scripts/simready-props/provision.mjs),
 * gcloud signed in with read access to the three-ws-api service env (for the
 * exporter and judge keys, held in memory only) and write access to the bucket.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
	BUCKET,
	DAILY_CAP_DEFAULT,
	EXPORT_INSTANCE_USD_PER_S,
	MAX_ATTEMPTS,
	OUTCOMES,
	PREFIX,
	PUBLIC_BASE,
	TRELLIS_INSTANCE_USD_PER_S,
	attemptsToday,
	emptyManifest,
	judgeVerdict,
	licenseVerdict,
	lineDecision,
	massVerdict,
	nextWork,
	packStats,
	publicIndex,
	queuedDecision,
	seedFor,
	spreadOrder,
	assetStatusAfter,
	chargedAttempts,
	forgeSubmitBody,
	generationPrompt,
	rerouteDecision,
	validateObjects,
	validationVerdict,
} from './lib.mjs';

const run = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OBJECTS_PATH = join(ROOT, 'data/simready-props/objects.json');
const MANIFEST_PATH = join(ROOT, 'data/simready-props/manifest.json');
const BASE_URL = (process.env.BASE_URL || 'https://three.ws').replace(/\/$/, '');
const FORGE_TIMEOUT_MS = 20 * 60_000;
const EXPORT_TIMEOUT_MS = 20 * 60_000;

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = argv.indexOf(`--${name}`);
	return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
};
const flag = (name) => argv.includes(`--${name}`);
const TARGET_INCLUDED = Number(opt('included', Infinity));
const MAX_NEW_ATTEMPTS = Number(opt('max-attempts', Infinity));
const DAILY_CAP = Number(opt('daily-cap', DAILY_CAP_DEFAULT));
const ONLY = opt('only', '') ? new Set(opt('only', '').split(',')) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Sleep, waking early when a stop was asked for. */
async function pause(ms) {
	const until = Date.now() + ms;
	while (!stopping && Date.now() < until) await sleep(Math.min(5000, until - Date.now()));
}
const now = () => new Date().toISOString();
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
	process.on(sig, () => {
		if (stopping) process.exit(130);
		stopping = true;
		log(`${sig}: stopping after the current checkpoint (send again to quit now; the next run resumes either way)`);
	});
}

// ── state ────────────────────────────────────────────────────────────────────

const objectsDoc = JSON.parse(readFileSync(OBJECTS_PATH, 'utf8'));
const schemaErrors = validateObjects(objectsDoc);
if (schemaErrors.length) {
	console.error(`objects.json has ${schemaErrors.length} schema errors:\n  ${schemaErrors.slice(0, 10).join('\n  ')}`);
	process.exit(2);
}
const objects = objectsDoc.objects;

function readDotEnv(name) {
	if (process.env[name]) return process.env[name];
	const path = join(ROOT, '.env');
	if (!existsSync(path)) return null;
	const line = readFileSync(path, 'utf8').split('\n').find((l) => l.startsWith(`${name}=`));
	return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, '') : null;
}

const manifest = existsSync(MANIFEST_PATH)
	? JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
	: emptyManifest({ account: readDotEnv('SIMREADY_PACK_USERNAME'), dailyCap: DAILY_CAP });
manifest.daily_cap = DAILY_CAP;
// Re-state every recorded license verdict under the current rules, so the
// published manifest never carries a reason the rules have since corrected.
for (const asset of Object.values(manifest.assets)) {
	for (const attempt of asset.attempts || []) if (attempt.license) attempt.license = licenseVerdict(attempt);
	// Re-state statuses under the current attempt rules too: a lane reroute no
	// longer uses up an object, so one excluded only by reroutes is pending again.
	if (asset.status === 'excluded' || asset.status === 'pending') {
		asset.status = assetStatusAfter(asset);
		if (asset.status !== 'excluded') delete asset.exclusion;
	}
}

function saveManifest() {
	manifest.updated_at = now();
	manifest.stats = packStats(manifest, objects);
	manifest.base_url = PUBLIC_BASE;
	const tmp = `${MANIFEST_PATH}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(manifest, null, '\t')}\n`);
	renameSync(tmp, MANIFEST_PATH);
}

const INDEX_PATH = join(ROOT, 'data/simready-props/index.json');

/** Publish the full manifest and the page's public index next to the assets. */
async function publishManifest() {
	writeFileSync(INDEX_PATH, `${JSON.stringify(publicIndex(manifest, objects), null, '\t')}\n`);
	await run('gcloud', [
		'storage', 'cp', MANIFEST_PATH, INDEX_PATH, `gs://${BUCKET}/${PREFIX}/`,
		'--cache-control=no-cache, max-age=0', '--content-type=application/json', '--quiet',
	]);
}

if (flag('status')) {
	console.log(JSON.stringify(packStats(manifest, objects), null, 2));
	process.exit(0);
}

const API_KEY = readDotEnv('SIMREADY_PACK_API_KEY');
if (!API_KEY) {
	console.error('SIMREADY_PACK_API_KEY is not in .env. Run node scripts/simready-props/provision.mjs first.');
	process.exit(2);
}

// The exporter and judge run in this process, against production's own keys,
// read off the Cloud Run service into memory (never written anywhere).
const { requireServiceEnvValue, DEFAULT_PROJECT } = await import('../lib/service-env.mjs');
for (const name of ['GCP_RECONSTRUCTION_KEY', 'NVIDIA_API_KEY']) {
	if (!process.env[name]) process.env[name] = requireServiceEnvValue(name);
}
if (!process.env.GCP_USD_EXPORT_URL) {
	const { stdout } = await run('gcloud', [
		'run', 'services', 'describe', 'usd-export-service', '--region', 'us-central1', '--project', DEFAULT_PROJECT,
		'--format', 'value(status.url)',
	]);
	process.env.GCP_USD_EXPORT_URL = stdout.trim();
}
const { startUsdExport, pollUsdExport } = await import('../../api/_lib/usd-export.js');
const { runQualityGate } = await import('../../api/_lib/forge-quality-gate.js');
const { describeImageJson } = await import('../../api/_lib/vision.js');

// ── Forge, politely ──────────────────────────────────────────────────────────

async function forgeFetch(path, init = {}) {
	const r = await fetch(`${BASE_URL}${path}`, {
		...init,
		headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json', ...(init.headers || {}) },
		signal: AbortSignal.timeout(180_000),
	});
	const body = await r.json().catch(() => ({}));
	return { status: r.status, body };
}

const lineStatus = () => forgeFetch('/api/forge?line=1').then((r) => r.body);
const leaveLine = () => forgeFetch('/api/forge?line=1', { method: 'DELETE' }).catch(() => null);

async function waitForClearLine() {
	let last = '';
	for (;;) {
		if (stopping) return false;
		const d = lineDecision(await lineStatus().catch(() => null));
		if (d.submit) return true;
		if (d.reason !== last) log(`yielding: ${d.reason}`);
		last = d.reason;
		await sleep(d.waitSeconds * 1000);
	}
}

/** Submit one generation, yielding to visitors; resolves with the submit body. */
async function submitForge(object, seed) {
	const body = JSON.stringify(forgeSubmitBody(object, seed));
	for (;;) {
		if (!(await waitForClearLine())) return null;
		let r = await forgeFetch('/api/forge', { method: 'POST', body });
		while (r.status === 429 && r.body?.error === 'forge_queued') {
			const d = queuedDecision(r.body);
			if (d.action === 'leave') {
				log(`someone else is waiting (depth ${r.body.depth}); giving the place up`);
				await leaveLine();
				await sleep(d.waitSeconds * 1000);
				r = null;
				break;
			}
			if (d.action === 'submit') {
				r = await forgeFetch('/api/forge', { method: 'POST', body });
				continue;
			}
			await sleep(d.waitSeconds * 1000);
			if (stopping) {
				await leaveLine();
				return null;
			}
			const checkin = await lineStatus().catch(() => null);
			if (!checkin || checkin.in_line === false) {
				r = null;
				break;
			}
			r = { status: 429, body: { error: 'forge_queued', ...checkin } };
		}
		if (!r) continue;
		if (r.status === 503 && r.body?.error === 'forge_yielding') {
			await sleep(Math.max(30, Number(r.body.retry_after) || 60) * 1000);
			continue;
		}
		if (r.status === 429) {
			await sleep(Math.max(30, Number(r.body?.retry_after) || 60) * 1000);
			continue;
		}
		if (r.status >= 200 && r.status < 300 && (r.body.job_id || r.body.glb_url)) return r.body;
		throw Object.assign(new Error(`forge submit HTTP ${r.status}: ${r.body?.error || ''} ${r.body?.error_description || r.body?.message || ''}`.trim()), {
			outcome: 'generation_failed',
		});
	}
}

async function pollForge(jobId) {
	const started = Date.now();
	let networkErrors = 0;
	for (;;) {
		let r;
		try {
			r = await forgeFetch(`/api/forge?job=${encodeURIComponent(jobId)}`);
			networkErrors = 0;
		} catch (err) {
			if (++networkErrors > 10) throw Object.assign(new Error(`job poll unreachable: ${err.message}`), { outcome: 'generation_failed' });
			await sleep(15_000);
			continue;
		}
		if (r.status === 200 && r.body.status === 'done' && r.body.glb_url) return r.body;
		if (r.body?.status === 'failed' || r.body?.status === 'error' || (r.status >= 400 && r.status !== 429 && r.status < 500 && r.status !== 404))
			throw Object.assign(new Error(`generation failed: ${r.body?.error || r.body?.message || `HTTP ${r.status}`}`), { outcome: 'generation_failed' });
		if (Date.now() - started > FORGE_TIMEOUT_MS) throw Object.assign(new Error('generation timed out after 20 minutes'), { outcome: 'generation_failed' });
		await sleep(Math.min(Math.max(Number(r.body?.retry_after) || 8, 5), 30) * 1000);
	}
}

async function pollExport(job) {
	const started = Date.now();
	let workerErrors = 0;
	for (;;) {
		let j;
		try {
			j = await pollUsdExport(job);
			workerErrors = 0;
		} catch (err) {
			if (err.code === 'job_not_found' || ++workerErrors > 10) throw Object.assign(err, { outcome: 'export_failed' });
			await sleep(15_000);
			continue;
		}
		if (j.status === 'done') return j;
		if (j.status === 'failed' || j.status === 'error') throw Object.assign(new Error(`export failed: ${j.error || 'unknown'}`), { outcome: 'export_failed' });
		if (Date.now() - started > EXPORT_TIMEOUT_MS) throw Object.assign(new Error('export timed out after 20 minutes'), { outcome: 'export_failed' });
		await sleep(6000);
	}
}

// ── preview, judge, storage ──────────────────────────────────────────────────

async function renderPreview(glbUrl) {
	for (let i = 0; i < 3; i += 1) {
		const r = await fetch(`${BASE_URL}/api/render/glb`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ glbUrl, width: 768, height: 768 }),
			signal: AbortSignal.timeout(180_000),
		}).catch((e) => ({ ok: false, status: 0, statusText: e.message }));
		if (r.ok && (r.headers.get('content-type') || '').startsWith('image/')) return Buffer.from(await r.arrayBuffer());
		await sleep(15_000 * (i + 1));
	}
	return null;
}

const BRAND_QUESTION = [
	'This is a render of a 3D model of an everyday object for an openly licensed dataset.',
	'Answer only with JSON: {"brand_or_logo": boolean, "readable_text": boolean, "detail": string}.',
	'brand_or_logo is true if any company name, trademark, brand mark or logo is visible.',
	'readable_text is true if any legible words or letters are printed on the object (numbers on a dial or ruler do not count).',
	'detail names what you saw, or is empty.',
].join(' ');

async function judge(object, png) {
	const renderBase64 = png.toString('base64');
	const quality = await runQualityGate({ renderBase64, prompt: object.prompt }).catch(() => null);
	let brand = null;
	try {
		const { json } = await describeImageJson({ prompt: BRAND_QUESTION, imageBase64: renderBase64, mimeType: 'image/png' });
		brand = json && typeof json === 'object' ? json : null;
	} catch {
		brand = null;
	}
	const reason = quality ? quality.reason || (Array.isArray(quality.defects) && quality.defects.length ? quality.defects.join('; ') : '') : '';
	return {
		verdict: judgeVerdict(quality && { ...quality, reason }, brand),
		quality: quality && {
			pass: quality.pass,
			score: quality.score ?? null,
			realism: quality.realism ?? null,
			completeness: quality.completeness ?? null,
			defects: quality.defects || [],
			model: quality.model || null,
			qa_available: quality.qa_available === true,
		},
		brand,
	};
}

const GCS_PUBLIC = `https://storage.googleapis.com/${BUCKET}/`;
const toGs = (url) => (url && url.startsWith(GCS_PUBLIC) ? `gs://${BUCKET}/${url.slice(GCS_PUBLIC.length)}` : null);

async function download(url, path) {
	const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
	if (!r.ok) throw new Error(`download ${url}: HTTP ${r.status}`);
	writeFileSync(path, Buffer.from(await r.arrayBuffer()));
}

/** Copy every artifact into simready-props/<id>/ and return their public URLs. */
async function store(object, { glbUrl, files, png }) {
	const dest = `gs://${BUCKET}/${PREFIX}/${object.id}`;
	const tmp = mkdtempSync(join(tmpdir(), `simready-${object.id}-`));
	try {
		await download(glbUrl, join(tmp, 'model.glb'));
		const local = [join(tmp, 'model.glb')];
		if (png) {
			writeFileSync(join(tmp, 'preview.png'), png);
			local.push(join(tmp, 'preview.png'));
		}
		await run('gcloud', ['storage', 'cp', ...local, `${dest}/`, '--quiet'], { maxBuffer: 1 << 24 });
		const serverSide = { usdz: 'asset.usdz', zip: 'asset.zip', report: 'report.json' };
		for (const [key, name] of Object.entries(serverSide)) {
			const src = toGs(files[key]);
			if (src) await run('gcloud', ['storage', 'cp', src, `${dest}/${name}`, '--quiet']);
			else {
				await download(files[key], join(tmp, name));
				await run('gcloud', ['storage', 'cp', join(tmp, name), `${dest}/${name}`, '--quiet']);
			}
		}
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
	const base = `${PUBLIC_BASE}/${object.id}`;
	return {
		glb: `${base}/model.glb`,
		usdz: `${base}/asset.usdz`,
		usd_zip: `${base}/asset.zip`,
		report: `${base}/report.json`,
		...(png ? { preview: `${base}/preview.png` } : {}),
	};
}

// ── one attempt, checkpointed ────────────────────────────────────────────────

function finish(asset, attempt, outcome, reason) {
	attempt.outcome = outcome;
	attempt.reason = reason;
	attempt.finished_at = now();
	attempt.total_seconds = Math.round((Date.parse(attempt.finished_at) - Date.parse(attempt.started_at)) / 1000);
	if (outcome === 'included') asset.status = 'included';
	else if (outcome === 'held') asset.status = 'held';
	else {
		asset.status = assetStatusAfter(asset);
		if (asset.status === 'excluded') asset.exclusion = { code: outcome, reason };
		else delete asset.exclusion;
	}
	saveManifest();
}

async function runAttempt(object, asset, attempt) {
	// Stage 1: generation (resumes a job already submitted before a stop).
	if (!attempt.forge_job && !attempt.glb_url) {
		const submitted = await submitForge(object, attempt.seed);
		if (!submitted) return 'stopped';
		attempt.forge_job = submitted.job_id || null;
		attempt.creation_id = submitted.creation_id || null;
		attempt.backend = submitted.backend || null;
		attempt.text_to_image_model = submitted.text_to_image_model ?? null;
		attempt.views_used = submitted.views_used ?? null;
		if (submitted.cached === true) attempt.cached = true;
		attempt.submitted_at = now();
		if (submitted.status === 'done' && submitted.glb_url) Object.assign(attempt, doneFields(submitted));
		saveManifest();
		log(`${object.id}: submitted (backend ${attempt.backend}, image ${attempt.text_to_image_model || 'pending'})`);
	}
	if (!attempt.glb_url) {
		const done = await pollForge(attempt.forge_job);
		Object.assign(attempt, doneFields(done));
		saveManifest();
	}

	const lic = licenseVerdict(attempt);
	attempt.license = lic;
	if (!lic.allowed) return finish(asset, attempt, 'license_excluded', lic.reason);

	// Stage 2: OpenUSD export at real size with the class label.
	if (!attempt.export_job) {
		const job = await startUsdExport({
			src: attempt.glb_url,
			label: object.class,
			size_m: object.size_m,
			prompt: object.prompt,
			...(object.density_kg_m3 ? { density_kg_m3: object.density_kg_m3 } : {}),
		}).catch((e) => {
			throw Object.assign(e, { outcome: 'export_failed' });
		});
		attempt.export_job = job.job;
		attempt.export_started_at = now();
		saveManifest();
	}
	const exported = await pollExport(attempt.export_job);
	attempt.export_seconds = Number(exported.summary?.seconds) || Math.round((Date.now() - Date.parse(attempt.export_started_at)) / 1000);
	attempt.export_usd = Number((attempt.export_seconds * EXPORT_INSTANCE_USD_PER_S).toFixed(5));
	const report = await fetch(exported.files.report, { signal: AbortSignal.timeout(60_000) }).then((r) => r.json());

	const val = validationVerdict(report);
	attempt.validation = { passed: val.passed, errors: val.errors.slice(0, 12), warnings: val.warnings };
	if (!val.passed) return finish(asset, attempt, 'validation_failed', val.errors[0] || 'validator error');
	const mass = massVerdict(report);
	attempt.mass = mass;
	if (!mass.plausible) return finish(asset, attempt, 'mass_implausible', mass.reason);

	// Stage 3: preview, quality judge, brand check.
	const png = await renderPreview(attempt.glb_url);
	const j = png
		? await judge(object, png)
		: { verdict: { outcome: 'held', reason: 'preview render unavailable' }, quality: null, brand: null };
	attempt.quality = j.quality;
	attempt.brand = j.brand;
	if (j.verdict.outcome === 'fail') return finish(asset, attempt, j.verdict.code, j.verdict.reason);

	asset.files = await store(object, { glbUrl: attempt.glb_url, files: exported.files, png });
	asset.seed = attempt.seed;
	asset.generation_prompt = attempt.generation_prompt || object.prompt;
	asset.creation_id = attempt.creation_id;
	asset.license_chain = lic.chain;
	asset.size_m = report.stats?.size_m || exported.summary?.size_m || null;
	asset.triangles = report.stats?.triangles ?? exported.summary?.triangles ?? null;
	asset.mass_kg = report.physics?.mass_kg ?? null;
	asset.density_kg_m3 = report.physics?.density_kg_m3 ?? null;
	asset.material = report.semantics?.material ?? null;
	asset.collision_hulls = report.physics?.collision?.hulls ?? exported.summary?.hulls ?? null;
	asset.validators = val.versions;
	asset.validator_warnings = val.warnings;
	asset.quality_score = j.quality?.score ?? null;
	if (j.verdict.outcome === 'held') return finish(asset, attempt, 'held', j.verdict.reason);
	return finish(asset, attempt, 'included', j.verdict.reason);
}

function doneFields(done) {
	const fields = {
		glb_url: done.glb_url,
		creation_id: done.creation_id || null,
		generated_at: now(),
		triangles_forge: done.quality?.metrics?.triangleCount ?? null,
	};
	if (done.backend) fields.backend = done.backend;
	if (done.text_to_image_model) fields.text_to_image_model = done.text_to_image_model;
	if (done.views_used != null) fields.views_used = done.views_used;
	return fields;
}

function costFields(attempt) {
	const genSeconds = attempt.submitted_at && attempt.generated_at
		? Math.round((Date.parse(attempt.generated_at) - Date.parse(attempt.submitted_at)) / 1000)
		: null;
	if (genSeconds != null) {
		attempt.gen_seconds = genSeconds;
		attempt.gpu_usd = Number((genSeconds * TRELLIS_INSTANCE_USD_PER_S).toFixed(5));
	}
}

async function uploadPreview(object, png) {
	const tmp = mkdtempSync(join(tmpdir(), `simready-${object.id}-`));
	try {
		writeFileSync(join(tmp, 'preview.png'), png);
		await run('gcloud', ['storage', 'cp', join(tmp, 'preview.png'), `gs://${BUCKET}/${PREFIX}/${object.id}/preview.png`, '--quiet']);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

/** Re-judge a held asset from its stored GLB; no new generation. */
async function rejudge(object, asset) {
	const attempt = asset.attempts.at(-1);
	const glb = asset.files?.glb || attempt.glb_url;
	const png = await renderPreview(glb);
	if (!png) return log(`${object.id}: still held (preview render unavailable)`);
	const j = await judge(object, png);
	attempt.quality = j.quality;
	attempt.brand = j.brand;
	if (j.verdict.outcome === 'held') return log(`${object.id}: still held (${j.verdict.reason})`);
	await uploadPreview(object, png);
	if (j.verdict.outcome === 'fail') {
		asset.files = undefined;
		await run('gcloud', ['storage', 'rm', '--recursive', `gs://${BUCKET}/${PREFIX}/${object.id}/`, '--quiet']).catch(() => null);
		attempt.outcome = j.verdict.code;
		attempt.reason = j.verdict.reason;
		asset.status = asset.attempts.length >= MAX_ATTEMPTS ? 'excluded' : 'pending';
		if (asset.status === 'excluded') asset.exclusion = { code: j.verdict.code, reason: j.verdict.reason };
	} else {
		attempt.outcome = 'included';
		attempt.reason = j.verdict.reason;
		asset.status = 'included';
		asset.quality_score = j.quality?.score ?? null;
		asset.files.preview = `${PUBLIC_BASE}/${object.id}/preview.png`;
	}
	saveManifest();
	log(`${object.id}: re-judged, now ${asset.status}`);
}

// ── main loop ────────────────────────────────────────────────────────────────

const included = () => Object.values(manifest.assets).filter((a) => a.status === 'included').length;
let started = 0;
let reroutesInARow = 0;
// Objects Forge rerouted off the open-release chain this run; the next run
// offers them again.
const setAside = new Set();
saveManifest();
log(`pack: ${objects.length} objects, ${included()} included, ${attemptsToday(manifest)} attempts today of ${DAILY_CAP}`);

const scope = spreadOrder(ONLY ? objects.filter((o) => ONLY.has(o.id)) : objects);

for (const object of nextWork(manifest, scope).held) {
	if (stopping) break;
	await rejudge(object, manifest.assets[object.id]);
	await publishManifest().catch((e) => log(`manifest publish failed: ${e.message}`));
}

for (;;) {
	if (stopping || included() >= TARGET_INCLUDED) break;
	const { fresh } = nextWork(manifest, scope, setAside);
	if (!fresh.length) {
		log(setAside.size ? `every other object in scope is finished; ${setAside.size} set aside for the next run` : 'every object in scope is finished');
		break;
	}
	const object = fresh[0];
	const asset = (manifest.assets[object.id] ||= { id: object.id, name: object.name, class: object.class, prompt: object.prompt, status: 'pending', attempts: [] });
	let attempt = asset.attempts.at(-1);
	if (!attempt || attempt.outcome) {
		if (attemptsToday(manifest) >= DAILY_CAP) {
			log(`daily cap of ${DAILY_CAP} reached; run again after 00:00 UTC`);
			break;
		}
		if (started >= MAX_NEW_ATTEMPTS) break;
		attempt = { n: asset.attempts.length + 1, seed: seedFor(object.id, chargedAttempts(asset) + 1), generation_prompt: generationPrompt(object), started_at: now() };
		asset.attempts.push(attempt);
		started += 1;
		saveManifest();
		log(`${object.id}: attempt ${attempt.n} (seed ${attempt.seed})`);
	} else {
		log(`${object.id}: resuming attempt ${attempt.n}`);
	}
	try {
		const result = await runAttempt(object, asset, attempt);
		if (result === 'stopped') break;
	} catch (err) {
		const outcome = OUTCOMES[err.outcome] ? err.outcome : 'generation_failed';
		finish(asset, attempt, outcome, String(err.message || err).slice(0, 240));
	} finally {
		costFields(attempt);
		saveManifest();
	}
	log(`${object.id}: ${attempt.outcome || 'in flight'}${attempt.reason ? ` (${attempt.reason})` : ''} -> ${asset.status}`);
	await publishManifest().catch((e) => log(`manifest publish failed: ${e.message}`));
	if (attempt.outcome !== 'license_excluded') {
		reroutesInARow = 0;
		continue;
	}
	reroutesInARow += 1;
	setAside.add(object.id);
	const d = rerouteDecision(reroutesInARow);
	if (d.action === 'stop') {
		log(`${d.reason}; stopping. The self-host TRELLIS lane is not serving; run again later and the next run resumes here.`);
		break;
	}
	if (d.seconds > 0) {
		log(`Forge served another lane twice in a row; ${object.id} set aside for this run, waiting ${Math.round(d.seconds / 60)} min for the self-host lane`);
		await pause(d.seconds * 1000);
	} else {
		log(`Forge served another lane; ${object.id} set aside for this run, moving to the next object`);
	}
}

saveManifest();
await publishManifest().catch((e) => log(`manifest publish failed: ${e.message}`));
const s = packStats(manifest, objects);
log(`done for now: ${s.included} included, ${s.excluded} excluded, ${s.held} held, ${s.remaining} remaining; pass rate ${s.pass_rate ?? 'n/a'}`);
process.exit(0);
