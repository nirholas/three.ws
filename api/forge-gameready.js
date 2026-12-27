/**
 * /api/forge-gameready: one-click engine-ready export for a forged or uploaded
 * model. The workers/remesh Cloud Run service rebuilds the mesh to a poly
 * budget; this endpoint then shapes the result for the chosen engine (pivot at
 * the bottom centre, real-world height, levels of detail, a convex collision
 * hull, engine names, packed metal/roughness maps), has the worker write the
 * FBX for Unity or Unreal in that engine's axes, reads the FBX back to check
 * it, and delivers one zip with a readme of measured facts.
 *
 *   POST /api/forge-gameready {
 *     mesh_url: string,
 *     engine?: "unity"|"unreal"|"godot"|"gltf",  // default "unity" (api/_lib/gameready-package.js ENGINE_PRESETS)
 *     topology?: "quad"|"tri"|"artist",  // quad: QuadriFlow retopo; tri: smart low-poly; artist: LATO.2 artist mesh (QuadriFlow failover)
 *     poly_budget?: number,           // 1000 to 500000 target faces
 *     texture_size?: 1024|2048,
 *     height_m?: number,              // scale so the model is this tall; omitted keeps the generated size
 *     name?: string,                  // asset name used for files, meshes and materials
 *     preserve_rig?: boolean,         // keep the source skeleton and animations: no retopology,
 *                                     // the source topology is shaped and packaged as is
 *     formats?: ("glb"|"fbx")[]       // accepted for older callers; the engine decides the files
 *   } -> 202 { job_id, status, engine, topology, poly_budget, formats, preserve_rig, eta_seconds }
 *
 *   GET /api/forge-gameready?job=<id>
 *     -> { job_id, status, stage?: "retopology"|"packaging"|"fbx",
 *          outputs?: { glb: {url,format,bytes}, fbx?: {url,format,bytes}, zip: {url,format,bytes,name} },
 *          package?: { engine, name, folder, main_file, files, facts, warnings, fbx_check },
 *          face_count?, quad_ratio?, textured?, topology?, error? }
 *
 * The job id is a base64url envelope; the progress between polls (which stage
 * is running, the FBX task, the finished answer) lives in R2 beside the files,
 * under forge/gameready/<h>/<k>/, so a takedown of the model's folder removes
 * it all. Job ids minted before the packaging stage existed (v1) still poll
 * through the original per-format path. Routes to workers/remesh when
 * GCP_REMESH_URL is set.
 */

import { createHash } from 'node:crypto';
import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { toolUnavailableBody } from './_lib/forge-tool-availability.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { requireCreator, resolveCreator } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
// The remesh worker, plus the artist topology from the LATO.2 worker or, with
// none connected, the free LATO.2 Space lane (api/_lib/edit-provider.js).
import { createEditProvider as createRegenProvider } from './_lib/edit-provider.js';
import { mirrorToR2 } from './_lib/mirror-r2.js';
import { getObjectBuffer, putObject, publicUrl } from './_lib/r2.js';
import { fetchModel } from './_lib/fetch-model.js';
import {
	ENGINE_IDS,
	DEFAULT_ENGINE,
	presetFor,
	shapeGameReady,
	assemblePackage,
	verifyFbx,
} from './_lib/gameready-package.js';
import { requireFeatureAccess } from './_lib/require-three.js';
import {
	assertForgePurchase,
	redeemForgePurchase,
	releaseForgePurchase,
} from './_lib/forge-consumption-payment.js';
import { priceForAction } from './_lib/pricing/catalog.js';

const GAMEREADY_ACTION = 'forge.gameready';

// The complete set of codes assertForgePurchase raises deliberately to describe a
// payment (api/_lib/forge-consumption-payment.js). Every one of them is part of
// this endpoint's documented contract and is safe to hand back; anything else is
// an internal fault and is rethrown rather than echoed.
const PAYMENT_ERROR_CODES = new Set([
	'bad_request',
	'payment_invalid',
	'payment_expired',
	'payment_already_used',
]);

// The composite job id is a base64url JSON envelope packing one upstream task per
// requested format, so it is far longer than a raw worker task id.
const JOB_ID_RE = /^[A-Za-z0-9_-]{24,16000}$/;
const VALID_TOPOLOGIES = new Set(['quad', 'tri', 'artist']);
const VALID_FORMATS = new Set(['glb', 'fbx']);
const VALID_TEXTURE_SIZES = new Set([1024, 2048]);
const POLY_MIN = 1_000;
const POLY_MAX = 500_000;

// quad → field-aligned QuadriFlow retopology; tri → silhouette-preserving
// quadric low-poly with UV re-unwrap + texture re-bake. Both are real worker
// pipelines (workers/remesh); neither is faked here.
// artist → LATO.2 artist-style low-poly (workers/model-lato2). It is a generative
// model that can tear its own topology, so every artist GLB job is paired with a
// QuadriFlow job (the `quad` mode) started alongside it: the poll serves the
// artist mesh when it passes its watertight gate and the QuadriFlow mesh when it
// does not, with no second dispatch and no client cooperation.
const TOPOLOGY_TO_MODE = { quad: 'quad', tri: 'lowpoly', artist: 'quad' };
// LATO.2 emits 200 to 5000 vertices (about 400 to 10000 triangles).
const ARTIST_FACE_MAX = 10_000;
// Past this the QuadriFlow job beside an artist job is served instead of waiting
// on a cold or stuck GPU worker.
const ARTIST_WAIT_MS = 6 * 60 * 1000;
const VALID_ENGINES = new Set(ENGINE_IDS);
const HEIGHT_MIN_M = 0.01;
const HEIGHT_MAX_M = 1000;
const NAME_MAX = 60;
// The model a package is shaped from, read into memory once per stage.
const SOURCE_MAX_BYTES = 200 * 1024 * 1024;
// A poll that finds another poll packaging waits this long before taking over,
// so a request that died mid-shape cannot hold the job forever.
const PACKAGING_LEASE_MS = 3 * 60 * 1000;

// The worker is not deployed here: the shared, actionable body (who it is for,
// and the one command that brings it back).
function unconfigured(res) {
	return json(res, 503, toolUnavailableBody('remesh'));
}

function packJob(payload) {
	return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}
function unpackJob(jobId) {
	try {
		const parsed = JSON.parse(Buffer.from(jobId, 'base64url').toString('utf8'));
		if (!parsed || typeof parsed.sub !== 'object' || parsed.sub === null) return null;
		if (parsed.v === 1) return parsed;
		if (parsed.v === 2 && VALID_ENGINES.has(parsed.engine) && typeof parsed.h === 'string' && /^[0-9a-f]{12}$/.test(parsed.h)) return parsed;
		return null;
	} catch {
		return null;
	}
}

// Stage 1 of a v2 job: the remesh worker rebuilds the mesh to the budget and
// writes a GLB. The package (and the FBX converted from it) is shaped from that
// GLB, so one worker task serves every file.
function remeshParams({ mode, polyBudget, textureSize }) {
	return {
		remesh_mode: mode,
		operation: 'full',
		target_faces: polyBudget,
		texture_size: textureSize,
		output_format: 'glb',
	};
}

// The FBX for an engine that wants one: the worker's geometry-preserving
// convert path (Blender, no retopology) on the engine GLB this endpoint shaped,
// in the engine's axes (workers/remesh FBX_ENGINES).
function fbxParams({ polyBudget, textureSize, engine }) {
	return {
		remesh_mode: 'triangle',
		operation: 'convert',
		target_faces: polyBudget,
		texture_size: textureSize,
		output_format: 'fbx',
		fbx_engine: presetFor(engine).fbxEngine,
	};
}

// A name the caller typed, made safe for file and node names downstream
// (gameready-package.js assetBaseName does the per-engine casing).
function cleanName(raw) {
	if (typeof raw !== 'string') return '';
	return raw.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}

async function startJob(req, res) {
	const body = await readJson(req, 4_000).catch(() => null);
	const paymentId = typeof body?.payment_id === 'string' ? body.payment_id.trim() : '';
	const payRefId = typeof body?.ref_id === 'string' ? body.ref_id.trim() : '';

	// Who answers for this export. A settled $THREE payment is already
	// accountable (a wallet signed it), so it stays open to a caller without an
	// account; the holder path (no payment) needs a signed-in account, like every
	// other creation surface (api/_lib/creator-account.js). Either way the budget
	// is metered per account when there is one.
	const who = paymentId && payRefId
		? await resolveCreator(req, res)
		: await requireCreator(req, res, { action: 'make a game-ready model' });
	if (!who) return;
	const rl = await limits.mcp3dGenerate(who.user ? `user:${who.user.id}` : clientIp(req));
	if (!rl.success) {
		return rateLimited(res, rl);
	}

	// $THREE hold-or-pay gate (Token Utility, consumption lever). The engine-ready
	// export runs the remesh GPU worker (retopology + PBR re-bake), so it's a holder
	// perk with a per-use pay path, the same model as the High-tier Forge gate. This
	// runs BEFORE any network-touching validation so a non-holder's 402 is hermetic
	// (no DNS, no worker call). A verified holder (tier pass or on-chain tier) passes;
	// a non-holder presents a settled $THREE payment instead. The payment is validated
	// here (read-only) and claimed atomically just before dispatch (paidExport below).
	let paidExport = null;
	if (paymentId && payRefId) {
		try {
			const proof = await assertForgePurchase({ action: GAMEREADY_ACTION, paymentId, refId: payRefId });
			paidExport = { paymentId, refId: payRefId, settledAt: proof.payment.settledAt };
		} catch (err) {
			// Only assertForgePurchase's own contract errors describe the payment, and
			// only those may be echoed. Anything else reaching here is infrastructure
			// (a database outage, an unexpected driver fault): rethrowing hands it to
			// wrap(), which logs it under a ref, alerts ops, and answers a sanitized
			// 5xx. Echoing it instead would both leak internals and lie to the caller,
			// telling them their settled payment is bad when the database is simply down.
			if (!PAYMENT_ERROR_CODES.has(err?.code)) throw err;
			let usd = null;
			try {
				usd = Number(priceForAction(GAMEREADY_ACTION).usd) || null;
			} catch {
				usd = null;
			}
			return json(res, err.status || 402, {
				error: err.code,
				feature: GAMEREADY_ACTION,
				pay_per_use: usd ? { action: GAMEREADY_ACTION, usd } : null,
				message: err.message || 'That $THREE payment could not be verified.',
			});
		}
	} else {
		const gate = await requireFeatureAccess(req, res, GAMEREADY_ACTION, { body });
		if (!gate.ok) return; // 402 three_hold_required already sent
	}

	const rawMeshUrl = typeof body?.mesh_url === 'string' ? body.mesh_url.trim() : '';
	// Resolve + validate the host our side (rejects private/loopback/metadata IPs)
	// before handing the URL to the worker, SSRF defense in depth.
	let meshUrl;
	try {
		meshUrl = await assertPublicHttpsUrl(rawMeshUrl);
	} catch (err) {
		return json(res, 400, {
			error: 'invalid_mesh_url',
			message: err instanceof SsrfError ? `mesh_url rejected: ${err.message}` : 'mesh_url must be a public https URL.',
		});
	}

	const topology = VALID_TOPOLOGIES.has(body?.topology) ? body.topology : 'quad';
	const mode = TOPOLOGY_TO_MODE[topology];
	const polyBudget = Math.max(POLY_MIN, Math.min(POLY_MAX, Math.round(Number(body?.poly_budget) || 15_000)));
	const textureSize = VALID_TEXTURE_SIZES.has(Number(body?.texture_size)) ? Number(body.texture_size) : 1024;
	const preserveRig = body?.preserve_rig === true;
	const engine = VALID_ENGINES.has(body?.engine) ? body.engine : DEFAULT_ENGINE;
	const heightRaw = Number(body?.height_m);
	const heightM = Number.isFinite(heightRaw) && heightRaw >= HEIGHT_MIN_M && heightRaw <= HEIGHT_MAX_M ? heightRaw : null;
	const name = cleanName(body?.name);

	// Older callers send a format list. It is still validated, but the engine
	// decides the files: every package has a GLB, and Unity and Unreal get an FBX.
	const requested = Array.isArray(body?.formats) ? body.formats : ['glb', 'fbx'];
	const formats = [...new Set(requested.filter((f) => VALID_FORMATS.has(f)))];
	if (formats.length === 0) {
		return json(res, 400, {
			error: 'invalid_formats',
			message: 'formats must include at least one of "glb" or "fbx".',
		});
	}

	let provider;
	try {
		provider = createRegenProvider();
		if (!provider.supportsMode('remesh')) return unconfigured(res);
	} catch {
		return unconfigured(res);
	}
	const useArtist = topology === 'artist' && provider.supportsMode('lato2');

	// Claim the settled $THREE payment now, immediately before dispatch, so any
	// failure above (validation, unconfigured worker) left it reusable. The atomic
	// claim (payment_id PRIMARY KEY) is the single-use source of truth: a concurrent
	// retry of the same payment loses the race and is told it was already used.
	if (paidExport) {
		const claim = await redeemForgePurchase({
			action: GAMEREADY_ACTION,
			paymentId: paidExport.paymentId,
			refId: paidExport.refId,
			settledAt: paidExport.settledAt,
		});
		if (!claim.redeemed) {
			return json(res, 409, {
				error: 'payment_already_used',
				message: 'That payment was already used for an export. Pay again to export.',
			});
		}
	}

	const sub = {};
	const altSub = {};
	let eta = 0;
	// A rig survives only on the source topology (retopology rebuilds the mesh
	// and loses the skin weights), so preserve_rig skips the remesh and the
	// source itself is shaped and packaged.
	if (!preserveRig) {
		try {
			const params = remeshParams({ mode, polyBudget, textureSize });
			const fallback = await provider.submit({ mode: 'remesh', sourceUrl: meshUrl, params });
			sub.glb = fallback.extJobId;
			eta = Number(fallback.eta) || 0;
			if (useArtist) {
				try {
					const artist = await provider.submit({
						mode: 'lato2',
						sourceUrl: meshUrl,
						params: { target_faces: Math.min(polyBudget, ARTIST_FACE_MAX), output_format: 'glb' },
					});
					// The artist mesh is the primary; the QuadriFlow job already
					// running is its failover.
					sub.glb = artist.extJobId;
					altSub.glb = fallback.extJobId;
					eta = Math.max(eta, Number(artist.eta) || 0);
				} catch {
					// The artist worker is down or unconfigured: the QuadriFlow job
					// already running is the export.
				}
			}
		} catch (err) {
			// Dispatch failed before any artifact was produced: release the claim so the
			// paid user can retry without paying again.
			if (paidExport) {
				await releaseForgePurchase({ paymentId: paidExport.paymentId }).catch(() => {});
			}
			return json(res, 502, {
				error: 'gameready_failed',
				message: err?.message || 'Game-Ready export could not start.',
			});
		}
	}

	const wantsFbx = presetFor(engine).mainFormat === 'fbx';
	const jobId = packJob({
		v: 2,
		engine,
		topology,
		budget: polyBudget,
		tex: textureSize,
		preserveRig,
		height: heightM,
		name,
		alt: altSub,
		t: Date.now(),
		// 12 hex of the source URL: a stable, collision-resistant R2 namespace that
		// a takedown of the model removes, without leaking the full URL.
		h: createHash('sha256').update(meshUrl).digest('hex').slice(0, 12),
		sub,
		// Only a rig-preserving job reads the source directly.
		...(preserveRig ? { src: meshUrl } : {}),
	});

	return json(res, 202, {
		job_id: jobId,
		status: 'queued',
		engine,
		topology,
		poly_budget: polyBudget,
		texture_size: textureSize,
		height_m: heightM,
		formats: wantsFbx ? ['glb', 'fbx', 'zip'] : ['glb', 'zip'],
		preserve_rig: preserveRig,
		// Remesh, then shaping, then (for Unity and Unreal) the FBX conversion.
		eta_seconds: (eta || 35) + (wantsFbx ? 45 : 10),
	});
}

// ── v2 poll: retopology, packaging, FBX ─────────────────────────────────────

function isMissingObject(err) {
	const code = err?.name || err?.Code || err?.code;
	return code === 'NoSuchKey' || code === 'NotFound' || err?.$metadata?.httpStatusCode === 404 || err?.status === 404;
}

function jobFolder(job, jobId) {
	return `forge/gameready/${job.h}/${createHash('sha256').update(jobId).digest('hex').slice(0, 16)}`;
}

async function readState(folder) {
	try {
		return JSON.parse((await getObjectBuffer(`${folder}/state.json`)).toString('utf8'));
	} catch (err) {
		if (isMissingObject(err)) return null;
		throw err;
	}
}

async function writeState(folder, state) {
	await putObject({
		key: `${folder}/state.json`,
		body: Buffer.from(JSON.stringify(state)),
		contentType: 'application/json',
		metadata: { source: 'forge-gameready' },
	});
}

async function putFile(key, bytes, contentType) {
	await putObject({ key, body: bytes, contentType, metadata: { source: 'forge-gameready' } });
	return { url: publicUrl(key), bytes: bytes.length };
}

// Stage 1 status, with the artist lane's failover rule.
async function pollRemesh(provider, job) {
	const alt = job.alt && typeof job.alt === 'object' ? job.alt : {};
	const primary = await provider.status(job.sub.glb);
	if (!alt.glb) return { result: primary, engine: null };
	if (primary.status === 'done' && primary.resultGlbUrl) return { result: primary, engine: 'artist' };
	const fallback = await provider.status(alt.glb);
	const artistExpired = Number.isFinite(job.t) && Date.now() - job.t > ARTIST_WAIT_MS;
	if (primary.status === 'failed' || (artistExpired && fallback.status === 'done')) {
		return { result: fallback, engine: 'quadriflow_fallback' };
	}
	return { result: primary, engine: null };
}

function baseAnswer(job, jobId) {
	return {
		job_id: jobId,
		engine: job.engine,
		topology: job.topology,
		poly_budget: job.budget,
		preserve_rig: Boolean(job.preserveRig),
	};
}

function packageAnswer(job, jobId, { shaped, pkg, outputs, telemetry, fbxCheck }) {
	return {
		...baseAnswer(job, jobId),
		status: 'done',
		outputs,
		package: {
			engine: shaped.engine,
			name: shaped.name,
			folder: shaped.names.folder,
			main_file: pkg.mainFile,
			files: pkg.files,
			facts: shaped.facts,
			warnings: pkg.warnings,
			fbx_check: fbxCheck
				? {
						ok: fbxCheck.ok,
						up_axis: fbxCheck.settings?.upAxis ?? null,
						front_axis: fbxCheck.settings?.frontAxis ?? null,
						size_m: fbxCheck.sizeMetres ?? null,
						problems: fbxCheck.problems,
					}
				: null,
		},
		engines: telemetry.engine ? { glb: telemetry.engine } : undefined,
		// Faces as the worker counted them (quads for a quad retopology), or the
		// delivered triangles when no retopology ran.
		face_count: typeof telemetry.faceCount === 'number' ? telemetry.faceCount : shaped.facts.lodTriangles[0],
		quad_ratio: typeof telemetry.quadRatio === 'number' ? telemetry.quadRatio : null,
		textured: typeof telemetry.textured === 'boolean' ? telemetry.textured : shaped.facts.textures.length > 0,
	};
}

async function readSource(folder) {
	return getObjectBuffer(`${folder}/source.glb`);
}

function shapeOptions(job) {
	return { engine: job.engine, label: job.name || 'model', heightM: job.height ?? null, keepRig: Boolean(job.preserveRig) };
}

async function finishPackage(folder, job, jobId, { shaped, telemetry, display, fbx = null, fbxCheck = null, fbxError = null }) {
	const usable = Boolean(fbx && fbxCheck?.ok);
	const pkg = await assemblePackage(shaped, {
		fbxBytes: usable ? fbx : null,
		fbxCheck: usable ? fbxCheck : null,
		fbxError: usable ? null : fbxError || (fbxCheck && !fbxCheck.ok ? fbxCheck.problems.join(' ') : null),
	});
	const outputs = { glb: { ...display, format: 'glb' } };
	if (usable) outputs.fbx = { ...(await putFile(`${folder}/${pkg.mainFile}`, fbx, 'application/octet-stream')), format: 'fbx' };
	const zip = await putFile(`${folder}/${pkg.zipName}`, pkg.zip, 'application/zip');
	outputs.zip = { ...zip, format: 'zip', name: pkg.zipName };
	const answer = packageAnswer(job, jobId, { shaped, pkg, outputs, telemetry, fbxCheck });
	await writeState(folder, { stage: 'done', answer });
	return answer;
}

async function pollPackagedJob(req, res, jobId, job, provider) {
	const folder = jobFolder(job, jobId);
	const state = await readState(folder);
	if (state?.stage === 'done' || state?.stage === 'failed') return json(res, 200, state.answer);

	const running = (stage) => json(res, 200, { ...baseAnswer(job, jobId), status: 'running', stage });
	const fail = async (error) => {
		const answer = { ...baseAnswer(job, jobId), status: 'failed', error };
		await writeState(folder, { stage: 'failed', answer });
		return json(res, 200, answer);
	};

	if (state?.stage === 'fbx') {
		const st = await provider.status(state.fbxTask);
		if (st.status !== 'done' && st.status !== 'failed') return running('fbx');
		const shaped = await shapeGameReady(await readSource(folder), shapeOptions(job));
		let fbx = null;
		let fbxCheck = null;
		let fbxError = null;
		if (st.status === 'done' && st.resultGlbUrl) {
			try {
				fbx = Buffer.from((await fetchModel(st.resultGlbUrl, { maxBytes: SOURCE_MAX_BYTES, timeoutMs: 60_000 })).bytes);
				fbxCheck = verifyFbx(fbx, job.engine, { expectedSize: shaped.facts.size, rigged: shaped.rigged });
			} catch (err) {
				fbxError = `the converted file could not be read: ${err?.message || 'unknown error'}`;
			}
		} else {
			fbxError = st.error || 'the converter failed';
		}
		return json(res, 200, await finishPackage(folder, job, jobId, { shaped, telemetry: state.telemetry || {}, display: state.display, fbx, fbxCheck, fbxError }));
	}

	// Stage 1: the mesh the package is shaped from.
	let sourceUrl = job.src || null;
	let telemetry = {};
	if (!job.preserveRig) {
		const { result, engine } = await pollRemesh(provider, job);
		if (result.status === 'failed') {
			return json(res, 200, { ...baseAnswer(job, jobId), status: 'failed', error: `Retopology failed: ${result.error || 'unknown error'}` });
		}
		if (result.status !== 'done' || !result.resultGlbUrl) {
			return json(res, 200, { ...baseAnswer(job, jobId), status: result.status === 'running' ? 'running' : 'queued', stage: 'retopology' });
		}
		sourceUrl = result.resultGlbUrl;
		telemetry = { engine, faceCount: result.faceCount, quadRatio: result.quadRatio, textured: result.textured };
	}
	if (!sourceUrl) return fail('The job has no model to package.');

	// Stage 2: shaping. One poll does it; a concurrent poll waits on the lease.
	if (state?.stage === 'packaging' && Date.now() - Number(state.at) < PACKAGING_LEASE_MS) return running('packaging');
	await writeState(folder, { stage: 'packaging', at: Date.now() });

	let source;
	try {
		source = Buffer.from((await fetchModel(sourceUrl, { maxBytes: SOURCE_MAX_BYTES, timeoutMs: 60_000 })).bytes);
	} catch (err) {
		// A read failure is worth another poll: drop the lease so the next one retries.
		await writeState(folder, { stage: 'retopology' });
		return json(res, 502, { error: 'gameready_source_unreadable', message: `The model could not be read: ${err?.message || 'unknown error'}. Polling again retries.` });
	}
	if (source.length < 12 || source.toString('latin1', 0, 4) !== 'glTF') {
		return fail('The model is not a binary glTF (GLB) file, so it cannot be packaged. Export it as GLB first.');
	}

	let shaped;
	try {
		shaped = await shapeGameReady(source, shapeOptions(job));
	} catch (err) {
		return fail(`The model could not be shaped for ${presetFor(job.engine).label}: ${err?.message || 'unknown error'}`);
	}
	await putObject({ key: `${folder}/source.glb`, body: source, contentType: 'model/gltf-binary', metadata: { source: 'forge-gameready' } });
	const display = await putFile(`${folder}/preview.glb`, shaped.display, 'model/gltf-binary');

	if (presetFor(job.engine).mainFormat !== 'fbx') {
		return json(res, 200, await finishPackage(folder, job, jobId, { shaped, telemetry, display }));
	}

	// Stage 3: the FBX, converted by the worker from the engine GLB.
	const engineFile = await putFile(`${folder}/engine.glb`, shaped.engineGlb, 'model/gltf-binary');
	let fbxTask;
	try {
		fbxTask = await provider.submit({
			mode: 'remesh',
			sourceUrl: engineFile.url,
			params: fbxParams({ polyBudget: job.budget, textureSize: job.tex || 1024, engine: job.engine }),
		});
	} catch (err) {
		return json(res, 200, await finishPackage(folder, job, jobId, { shaped, telemetry, display, fbxError: `the converter could not start (${err?.message || 'unknown error'})` }));
	}
	await writeState(folder, { stage: 'fbx', fbxTask: fbxTask.extJobId, telemetry, display, at: Date.now() });
	return running('fbx');
}

async function pollJob(req, res, jobId) {
	if (!JOB_ID_RE.test(jobId)) {
		return json(res, 400, { error: 'invalid_job', message: 'Malformed job id.' });
	}
	const job = unpackJob(jobId);
	if (!job) {
		return json(res, 400, { error: 'invalid_job', message: 'Malformed job id.' });
	}

	const rl = await limits.mcp3dStatus(clientIp(req));
	if (!rl.success) {
		return rateLimited(res, rl);
	}

	let provider;
	try {
		provider = createRegenProvider();
	} catch {
		return unconfigured(res);
	}

	if (job.v === 2) return pollPackagedJob(req, res, jobId, job, provider);

	// v1: one worker task per format, mirrored as is.
	const formats = Object.keys(job.sub);
	const alt = job.alt && typeof job.alt === 'object' ? job.alt : {};
	const artistExpired = Number.isFinite(job.t) && Date.now() - job.t > ARTIST_WAIT_MS;
	const engines = {};
	const results = await Promise.all(
		formats.map(async (format) => {
			const primary = await provider.status(job.sub[format]);
			if (!alt[format]) return { format, result: primary };
			// Artist lane: serve the LATO.2 mesh once it lands. If it was rejected by
			// its own gate (or crashed), or is still not back after ARTIST_WAIT_MS,
			// serve the QuadriFlow job that has been running beside it.
			if (primary.status === 'done' && primary.resultGlbUrl) {
				engines[format] = 'artist';
				return { format, result: primary };
			}
			const fallback = await provider.status(alt[format]);
			const primaryDead = primary.status === 'failed';
			if (primaryDead || (artistExpired && fallback.status === 'done')) {
				engines[format] = 'quadriflow_fallback';
				return { format, result: fallback };
			}
			return { format, result: primary };
		}),
	);

	// Aggregate the sub-task statuses: any failure fails the whole export; the
	// export is done only when every requested format has landed.
	const failed = results.find((r) => r.result.status === 'failed');
	if (failed) {
		return json(res, 200, {
			job_id: jobId,
			status: 'failed',
			topology: job.topology,
			poly_budget: job.budget,
			error: `${failed.format.toUpperCase()} export failed: ${failed.result.error || 'unknown error'}`,
		});
	}

	const allDone = results.every((r) => r.result.status === 'done' && r.result.resultGlbUrl);
	if (!allDone) {
		const running = results.some((r) => r.result.status === 'running');
		return json(res, 200, {
			job_id: jobId,
			status: running ? 'running' : 'queued',
			topology: job.topology,
			poly_budget: job.budget,
		});
	}

	// Every format finished, mirror each artifact into R2 under the model's
	// namespace and surface the topology telemetry from the retopologized output.
	const outputs = {};
	let faceCount = null;
	let quadRatio = null;
	let textured = null;
	await Promise.all(
		results.map(async ({ format, result }) => {
			const key = `forge/gameready/${job.h}/${job.topology}-${job.budget}.${format}`;
			const mirrored = await mirrorToR2(result.resultGlbUrl, key, format);
			outputs[format] = { url: mirrored.url, format, bytes: mirrored.bytes };
			// Prefer the retopologized GLB's telemetry; a rig-preserving FBX reports
			// the source topology, which would misrepresent the delta.
			if (format !== 'fbx' || faceCount === null) {
				if (typeof result.faceCount === 'number') faceCount = result.faceCount;
				if (typeof result.quadRatio === 'number') quadRatio = result.quadRatio;
				if (typeof result.textured === 'boolean') textured = result.textured;
			}
		}),
	);

	return json(res, 200, {
		job_id: jobId,
		status: 'done',
		topology: job.topology,
		poly_budget: job.budget,
		preserve_rig: Boolean(job.preserveRig),
		outputs,
		// Which engine produced each format, so the UI can say when the artist
		// mesh was replaced by the QuadriFlow failover.
		engines: Object.keys(engines).length ? engines : undefined,
		face_count: faceCount,
		quad_ratio: quadRatio,
		textured,
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	// A repeated press or a client retry with the same Idempotency-Key gets the
	// first job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'gameready', startJob);

	const url = new URL(req.url, 'http://localhost');
	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, jobId);
});
