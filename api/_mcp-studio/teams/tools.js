// three.ws 3D Studio for teams: the tools.
//
// Each tool is a thin, guarded client over a pipeline that already exists:
//   create_model     text  -> the free studio's forge_free (text, image, then mesh)
//                    photos or a sketch -> generateFromImages (multi-view or the sketch path)
//   get_job          the studio's get_job, then the delivery pack (links, preview, turntable)
//   edit_model       the studio's refine_model (versioned re-generation)
//   restyle_model    /api/forge-stylize (geometric filters), /api/forge-remesh (low poly),
//                    or refine_model (a look: clay, toon, plush, metal, wood, marble)
//   make_game_ready  /api/forge-remesh triangle simplify per level of detail (in-process,
//                    textures and skins kept)
//   rig_and_animate  the studio's rig_mesh (auto-rig), then a library motion baked in-process
//   make_printable   /api/print/prepare (repair to a closed solid, STL, 3MF, report)
//   make_poster      in-process renders at the sizes each channel uses (./outputs.js)
//   make_turntable   in-process 360 degree loop, MP4 plus GIF (./outputs.js)
//   ar_link          /api/ar, the device-aware AR launch link
//   list_my_models   the workspace's own finished models (forge_creations by account)
//   get_photo_upload_url  /api/forge-upload, a presigned PUT for one photo
// No tool here calls a paid lane, a $THREE-gated endpoint or anything that
// moves money. Every free-text field runs the content policy (./policy.js) and
// every URL the SSRF guard (./url-guard.js) before any work starts.

import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { originFromReq, arLaunchUrl } from '../gpt-forge-client.js';
import { TOOLS as STUDIO_TOOLS, generateFromImages } from '../tools.js';
import { JOB_TOOLS } from '../job-tools.js';
import { assetLinks } from '../asset-links.js';
import { fetchGeometryStats } from '../../_lib/3d-vision.js';
import { listOwnCreations } from '../../_lib/forge-store.js';
import { headObject, putObject, publicUrl } from '../../_lib/r2.js';
import { fetchModel } from '../../_lib/fetch-model.js';
import { applyPresetsToModel, loadClipJSON, loadManifest } from '../../_mcp/tools/animations.js';
import { checkFields } from './policy.js';
import { guardUrl, guardUrls, UrlRejected } from './url-guard.js';
import { sealJob, openJob } from './workspace.js';
import { forgetPhotos, ownUploadKeys, recordUpload } from './privacy.js';
import { connectPageUrl } from './connect.js';
import { recordLineage, sourcesOf } from './lineage.js';
import { sql } from '../../_lib/db.js';
import { logger } from '../../_lib/usage.js';
import { createHash } from 'node:crypto';
import {
	DEFAULT_POSTERS,
	ffmpegBinary,
	POSTER_FORMATS,
	TURNTABLE_ASPECTS,
	TURNTABLE_SECONDS,
	makePosters,
	startTurntable,
	storedTurntable,
	turntablePlan,
	turntableState,
	forgetTurntable,
	outputKey,
	requireStorage,
	turntableMarked,
	previewPng,
} from './outputs.js';
import { refundDaily, withCpuSlot } from './quota.js';
import { limits } from '../../_lib/rate-limit.js';
import { getRedis } from '../../_lib/redis.js';
import { spokenWait } from '../../_lib/forge-capacity.js';
import { MAX_GLB_BYTES, MAX_INSTRUCTION, MAX_PHOTOS, MAX_PROMPT, MAX_UPLOAD_BYTES, UPLOAD_TYPES } from './config.js';

const log = logger('mcp-studio-teams');

// ── result shapes ───────────────────────────────────────────────────────────

/** A successful result: text the bot can relay, plus the same facts as JSON. */
export function okResult(text, structured, extraContent = []) {
	return { content: [{ type: 'text', text }, ...extraContent], structuredContent: { ok: true, ...structured } };
}

/** A failed result the bot reads and relays: what happened and what to do next. */
export function failResult(reason, message, { retryable = false, retryAfter, next, extra = {} } = {}) {
	const text = next ? `${message} Next: ${next}` : message;
	return {
		content: [{ type: 'text', text }],
		structuredContent: {
			ok: false,
			reason,
			message,
			retryable,
			...(retryAfter ? { retry_after: retryAfter } : {}),
			...(next ? { next } : {}),
			...extra,
		},
		isError: true,
	};
}

function policyRefusal(verdict) {
	return failResult('content_policy', verdict.message, { extra: { category: verdict.category, field: verdict.field } });
}

function urlRefusal(err) {
	return failResult('url_refused', `${err.message}.`, {
		next: 'Pass a public https link to the file (a link anyone could open in a browser), or upload a photo with get_photo_upload_url.',
		extra: { field: err.field },
	});
}

// What the bot hands the people in the thread for any finished model: the
// viewer, the file, a poster and the AR link, under the same names every time.
export function modelPack(base, glbUrl, title) {
	const links = assetLinks({ base, glbUrl, kind: 'model', title }) || {};
	return {
		glb_url: links.glb_url || glbUrl,
		viewer_url: links.viewer_url || `${base}/viewer?src=${encodeURIComponent(glbUrl)}`,
		ar_url: arLaunchUrl(base, glbUrl, title),
		poster_png_url: links.poster_png_url,
		embed_html: links.embed_html,
	};
}

function packLines(pack) {
	return [`3D viewer: ${pack.viewer_url}`, `AR (opens on iPhone and Android): ${pack.ar_url}`, `GLB file: ${pack.glb_url}`];
}

// The studio handlers answer in their own shape (status, job_id or jobId,
// glb_url or glbUrl). Read it once, here.
export function readStudio(result) {
	const sc = result?.structuredContent || {};
	const text = (result?.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join('\n');
	const glbUrl = sc.glb_url || sc.glbUrl || null;
	const jobId = sc.job_id || sc.jobId || null;
	let status = sc.status || null;
	if (glbUrl && status !== 'failed') status = 'done';
	else if (result?.isError || sc.error === true) status = 'failed';
	else if (!status) status = jobId ? 'pending' : 'failed';
	return {
		status,
		glbUrl,
		jobId,
		text,
		reason: sc.reason || sc.code || null,
		// The studio's agent-failure facts: not_configured means the worker is off.
		failureCode: sc.failure_code || null,
		retryAfter: Number(sc.retry_after) || null,
		progress: typeof sc.progress === 'number' ? sc.progress : null,
		etaSeconds: Number(sc.eta_seconds) || null,
		refine: sc.refine && typeof sc.refine === 'object' ? sc.refine : null,
		receipt: sc.receipt?.url || null,
		prompt: sc.prompt || null,
		structured: sc,
	};
}

/** Did a studio result fail because its worker is not running on this deployment? */
export function laneOff(read) {
	return read.failureCode === 'not_configured' || /not configured|unconfigured|not available|temporarily unavailable|offline|switched off/i.test(read.text);
}

// ── self-calls to the platform's own endpoints ──────────────────────────────

/** Milliseconds left in this call's budget (ctx.deadline), or a full budget without one. */
function remainingMs(ctx, fallback = 40_000) {
	return ctx?.deadline ? Math.max(0, ctx.deadline - Date.now()) : fallback;
}

async function selfCall(base, path, { method = 'POST', body, ctx, timeoutMs = 60_000 } = {}) {
	let res;
	try {
		res = await fetch(`${base}${path}`, {
			method,
			headers: { 'content-type': 'application/json', accept: 'application/json', ...(ctx?.creatorAuth || {}) },
			...(body !== undefined ? { body: JSON.stringify(body) } : {}),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (err) {
		const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
		return { status: 0, data: { error: timedOut ? 'timeout' : 'unreachable', message: timedOut ? `${path} took too long to answer` : `${path} could not be reached` } };
	}
	const data = await res.json().catch(() => ({}));
	return { status: res.status, data };
}

// A downstream message, cut to its first line and a sane length before it is
// relayed: never a stack, a path or a provider's raw body.
function shortMessage(m) {
	return String(m || '').split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 200);
}

function laneFailure(status, rawData, what) {
	const data = rawData ? { ...rawData, message: rawData.message ? shortMessage(rawData.message) : rawData.message } : rawData;
	if (status === 401) return failResult('sign_in_required', 'This connector is not signed in to a three.ws account, so it cannot do this.', { next: `Ask the user to sign the connector in again; the steps for each client are at ${connectPageUrl()}.`, extra: { sign_in_url: connectPageUrl() } });
	if (status === 429) return failResult('busy', data?.message || `${what} is busy right now.`, { retryable: true, retryAfter: Number(data?.retry_after) || 30, next: 'Wait the retry_after seconds and call the same tool again.' });
	if (status === 501 || status === 503 || data?.error === 'unconfigured' || /not configured|switched off|offline/i.test(String(data?.message || ''))) {
		return failResult('lane_unavailable', `${what} is not available on three.ws right now: ${data?.message || 'its worker is offline'}`, {
			next: 'Tell the user this step is offline today and offer the steps that work (create, edit, game-ready, printable, posters, turntables, AR).',
		});
	}
	if (status === 0 && data?.error === 'timeout') return failResult('timeout', `${what} took too long to answer.`, { retryable: true, retryAfter: 15, next: 'Call the same tool again in a moment.' });
	return failResult('failed', `${what} failed: ${data?.message || data?.error || `HTTP ${status}`}`, { retryable: status >= 500, retryAfter: status >= 500 ? 30 : undefined });
}

// ── common input pieces ─────────────────────────────────────────────────────

const GLB_URL = {
	type: 'string',
	minLength: 12,
	maxLength: 2048,
	description: 'Public https link to the model (.glb), usually the glb_url a previous result returned.',
};
const IDEMPOTENCY = {
	type: 'string',
	minLength: 1,
	maxLength: 128,
	pattern: '^[A-Za-z0-9._:-]+$',
	description: 'Optional. The same key with the same arguments within 24 hours returns the first call\'s job instead of starting a second one. Use the task or message id when a call might be retried.',
};

async function guardGlb(args) {
	return guardUrl(args.glb_url, 'glb_url');
}

// ── delivery: what a finished model comes back with ─────────────────────────

/**
 * Turn a finished model into the delivery the bot posts: links, stats, a
 * preview image (MCP image content), a turntable and, for a photo job, the
 * photo clean-up report. Optional pieces fail soft into a note.
 */
export async function deliverModel({ base, ws, glbUrl, title, account, photoJob = false, photoUrls = [], deadline, turntable = true, note = null, deps = {} }) {
	const pack = modelPack(base, glbUrl, title);
	const notes = [];
	const extraContent = [];

	const stats = await (deps.stats || fetchGeometryStats)(base, glbUrl);
	let preview = null;
	try {
		preview = await (deps.preview || previewPng)({ glbUrl });
		extraContent.push({ type: 'image', data: Buffer.from(preview).toString('base64'), mimeType: 'image/png' });
	} catch (err) {
		log.warn('preview_failed', { message: String(err?.message || err).slice(0, 200) });
		notes.push(err?.code === 'busy' ? 'preview image skipped because every render slot was busy' : 'preview image could not be rendered');
	}

	// The turntable renders in the background (about 120 CPU frames); its URLs
	// are known up front, so they go out now with a job_id to check on.
	let spin = null;
	if (turntable) {
		try {
			spin = await (deps.turntable || turntableFor)({ ws, glbUrl, aspect: 'square' });
		} catch (err) {
			log.warn('turntable_start_failed', { message: String(err?.message || err).slice(0, 200) });
			notes.push('the turntable could not be started; call make_turntable to make it');
		}
	}

	let privacy = null;
	// Any photo job: delete this account's uploads and replace the forge's copy
	// of the photo on the model card, whether the photo was uploaded here or
	// passed as a link to another site.
	if ((photoJob || photoUrls.length) && account?.userId) {
		privacy = await (deps.forget || forgetPhotos)({
			userId: account.userId,
			ws,
			photoUrls,
			glbUrl,
			posterPng: preview ? async () => Buffer.from(preview) : null,
		});
	}

	const lines = ['The 3D model is ready.', ...(note ? [note] : []), ...packLines(pack)];
	if (spin?.status === 'done') {
		if (spin.mp4_url) lines.push(`Turntable video (MP4): ${spin.mp4_url}`);
		lines.push(`Turntable (GIF): ${spin.gif_url}`);
	} else if (spin?.status === 'failed') {
		lines.push('Turntable: the last render of this model failed; call make_turntable to try again.');
	} else if (spin) {
		lines.push(`Turntable: rendering now (about two minutes). Call get_job with job_id "${spin.job_id}" for its links once it is ready.`);
	}
	if (stats?.triangles) lines.push(`Size: ${Number(stats.triangles).toLocaleString('en-US')} triangles.`);
	if (privacy) lines.push(`Privacy: ${privacy.uploads_deleted} uploaded photo(s) deleted${privacy.preview_replaced ? ', and the photo copy on the model card was replaced with a render' : ''}.`);
	if (notes.length) lines.push(`Notes: ${notes.join('; ')}.`);
	lines.push('Share the viewer and AR links in the thread; attach the turntable or the preview image when the people asked to see it.');

	return okResult(
		lines.join('\n'),
		{
			status: 'done',
			...pack,
			// File links only once the files exist; while rendering, the job id.
			turntable_mp4_url: spin?.status === 'done' ? spin.mp4_url || null : null,
			turntable_gif_url: spin?.status === 'done' ? spin.gif_url || null : null,
			turntable_status: spin?.status || null,
			...(spin?.job_id ? { turntable_job_id: spin.job_id } : {}),
			...(spin?.note ? { turntable_note: spin.note } : {}),
			stats: stats || null,
			...(privacy ? { privacy } : {}),
			...(notes.length ? { notes } : {}),
			...(note ? { note } : {}),
		},
		extraContent,
	);
}

// Pending or failed generator results, shaped for this server: the generator's
// job id is sealed into a workspace-bound handle before the bot sees it.
function pendingResult({ ws, read, kind, extra, what }) {
	const handle = sealJob({ ws, inner: read.jobId, kind, extra });
	const eta = read.etaSeconds || 30;
	return okResult(
		`The ${what} is being made (usually one to four minutes). Call get_job with job_id "${handle}" in about ${Math.min(eta, 60)} seconds, and keep calling it until status is done; do not start a new request meanwhile. Tell the people in the thread it is on its way.`,
		{ status: 'pending', job_id: handle, progress: read.progress, eta_seconds: eta, ...(read.receipt ? { receipt_url: read.receipt } : {}) },
	);
}

/** Did the generator answer that it is queued or saturated (nothing ran)? */
export function isBusy(read) {
	return read.reason === 'busy' || read.failureCode === 'busy' || /in line|busy|saturated/i.test(read.text);
}

// Past this a repeat of the call only collects the same refusal, so the wait
// goes to the people in the thread instead of into a retry.
const LONG_WAIT_S = 120;

function studioFailure(read, what, { fromJob = false } = {}) {
	if (isBusy(read) && read.retryAfter > LONG_WAIT_S) {
		return failResult('busy', `The ${what} was not started: ${shortMessage(read.text)}`, {
			retryable: true,
			retryAfter: read.retryAfter,
			next: `Tell the user the reason, and that it can be asked for again in about ${spokenWait(read.retryAfter)}, not before. Nothing was charged.`,
		});
	}
	if (isBusy(read)) {
		return failResult('busy', `The 3D generator is busy: ${shortMessage(read.text)}`, {
			retryable: true,
			retryAfter: read.retryAfter || 15,
			next: fromJob
				? 'Repeat the request that started this job (the same create_model, edit_model, restyle_model or rig_and_animate call, with the same arguments) after retry_after seconds; the generator keeps the place in line for a repeat. Polling get_job will not move it forward. Nothing was charged.'
				: 'Call the same tool again with the same arguments after retry_after seconds to keep the place in line. Nothing was charged.',
		});
	}
	if (read.failureCode === 'no_engine_in_region') {
		return failResult('no_engine_in_region', `The ${what} could not be made: ${read.text.split('\n')[0].replace(/ Tell the user this.*$/, '')}`, {
			retryable: false,
			next: 'Tell the user the reason. Do not repeat the request: it cannot succeed from their region until another engine is back.',
		});
	}
	return failResult(read.reason || 'generation_failed', `The ${what} could not be made: ${shortMessage(read.text) || 'the generator returned no model'}`, {
		retryable: true,
		retryAfter: read.retryAfter || 30,
		next: 'Try once more in a minute; if it fails again, tell the user the generator is having trouble and offer to try a simpler description.',
		...(read.receipt ? { extra: { receipt_url: read.receipt } } : {}),
	});
}

async function finishGenerated(result, { base, ws, ctx, kind, what, title, photoUrls = [], extra = {} }) {
	const photoJob = photoUrls.length > 0;
	// Only this account's own uploads ride in the handle: they are what gets
	// deleted, and a list of third-party links would bloat the handle for nothing.
	const ownUploads = photoJob ? photoUrls.filter((u) => ownUploadKeys([u], ctx.account?.userId).length) : [];
	const read = readStudio(result);
	if (read.status === 'done' && read.glbUrl) {
		return deliverModel({ base, ws, glbUrl: read.glbUrl, title, account: ctx.account, photoJob, photoUrls: ownUploads, deadline: ctx.deadline, note: read.structured.note });
	}
	if (read.status === 'pending' && read.jobId) {
		return pendingResult({ ws, read, kind, what, extra: { ...extra, ...(ctx.bucket ? { b: ctx.bucket } : {}), ...(photoJob ? { ph: 1, p: ownUploads } : {}), ...(title ? { t: title.slice(0, 120) } : {}) } });
	}
	// A failed or busy attempt keeps the uploaded photos, because the bot is
	// told to try again with the same links; the stale-upload sweep deletes them
	// within hours if no attempt finishes (privacy.js sweepStaleUploads).
	return studioFailure(read, what);
}

// ── create_model ────────────────────────────────────────────────────────────

const PHOTO_SUBJECTS = ['product', 'object', 'artwork', 'character_design', 'place_or_scene'];

async function createModel(args, auth, req, ctx) {
	const base = originFromReq(req);
	const prompt = String(args.prompt || '').trim();
	const photos = Array.isArray(args.photo_urls) ? args.photo_urls : [];
	const sketch = args.sketch_url ? String(args.sketch_url) : '';
	const description = String(args.description || '').trim();
	const modes = [prompt && !photos.length && !sketch ? 'text' : null, photos.length ? 'photos' : null, sketch ? 'sketch' : null].filter(Boolean);
	if (photos.length && sketch) return failResult('invalid_input', 'Send either photo_urls or a sketch_url, not both.');
	if (modes.length === 0) return failResult('invalid_input', 'Describe the model in prompt, or pass photo_urls (1 to 6 photos of the same object), or a sketch_url with a description.');
	if (sketch && description.length < 3) return failResult('invalid_input', 'A sketch needs a description of what it shows (for example "a desk lamp with a round base").');
	if (photos.length && !PHOTO_SUBJECTS.includes(args.photo_subject)) {
		return failResult('invalid_input', `Set photo_subject to what the photos show (${PHOTO_SUBJECTS.join(', ')}). Photos of real people are not accepted.`);
	}
	const verdict = checkFields({ prompt, description, title: args.title || '' });
	if (!verdict.allowed) return policyRefusal(verdict);

	let urls = [];
	try {
		if (photos.length) urls = await guardUrls(photos, 'photo_urls');
		if (sketch) urls = [await guardUrl(sketch, 'sketch_url')];
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}

	const title = String(args.title || prompt || description || 'Model').trim().slice(0, 120);
	const shared = { base, ws: ctx.ws, ctx, kind: 'model', what: '3D model', title };
	if (modes[0] === 'text') {
		const result = await STUDIO_TOOLS.forge_free.handler(
			{ prompt, ...(args.quality ? { tier: args.quality } : {}), ...(args.idempotency_key ? { idempotency_key: args.idempotency_key } : {}) },
			auth,
			req,
			ctx,
		);
		return finishGenerated(result, shared);
	}
	if (photos.length) {
		const result = await generateFromImages({ imageUrls: urls, prompt, tool: 'create_model' }, req, ctx);
		return finishGenerated(result, { ...shared, photoUrls: urls });
	}
	// Sketch: the sketch engine first; while it is offline, the description alone.
	const sketched = await generateFromImages({ imageUrls: urls, prompt: description, path: 'sketch', tool: 'create_model' }, req, ctx);
	const read = readStudio(sketched);
	if (read.status === 'failed' && laneOff(read)) {
		const fallback = await STUDIO_TOOLS.forge_free.handler({ prompt: description }, auth, req, ctx);
		const out = await finishGenerated(fallback, { ...shared, photoUrls: urls });
		if (out.isError) return out;
		const note = 'The sketch engine is offline today, so this model was made from the description alone.';
		out.content[0].text = `${note}\n${out.content[0].text}`;
		out.structuredContent.sketch_note = note;
		return out;
	}
	return finishGenerated(sketched, { ...shared, photoUrls: urls });
}

// ── get_job ─────────────────────────────────────────────────────────────────

const HANDLE_REFUSALS = {
	malformed: 'That job_id is not one this server issued. Use the job_id exactly as a create, edit, restyle or rig result returned it.',
	bad_signature: 'That job_id is not one this server issued. Use the job_id exactly as a create, edit, restyle or rig result returned it.',
	other_workspace: 'That job belongs to another workspace, so it cannot be read from this connector.',
	expired: 'That job_id is more than a day old. Start the request again.',
};

// ── refunds a job handle carries ────────────────────────────────────────────

const refundedHandles = new Set();

/**
 * Give back the units the call that started a job spent, at most once per
 * handle (Redis SET NX across processes, a local set without Redis).
 */
export async function refundJobOnce(handle, ws, bucket, { issuedAt = Date.now(), now = Date.now(), redis = getRedis(), refund = refundDaily, globalRefund = limits.studioGenerateGlobalRefund } = {}) {
	// A refund only lands in the window that took the charge: past half the
	// daily window (or the breaker's hour) it could push a later window below
	// zero, so an old handle is not refunded.
	const age = now - Number(issuedAt || 0);
	if (!(age >= 0 && age < REFUND_DAILY_MAX_AGE_MS)) return false;
	const id = createHash('sha256').update(String(handle)).digest('hex').slice(0, 32);
	let first = false;
	if (redis) {
		try {
			first = (await redis.set(`studio:teams:refunded:${id}`, '1', { nx: true, ex: 86_400 })) === 'OK';
		} catch {
			first = !refundedHandles.has(id);
		}
	} else {
		first = !refundedHandles.has(id);
	}
	refundedHandles.add(id);
	if (!first) return false;
	const spent = bucket === 'model' ? [{ bucket: 'model', key: ws }, { bucket: 'platform_model', key: 'all' }] : [{ bucket, key: ws }];
	await refund(spent);
	if (bucket === 'model' && age < REFUND_BREAKER_MAX_AGE_MS) await Promise.resolve(globalRefund?.()).catch(() => {});
	return true;
}

const REFUND_DAILY_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const REFUND_BREAKER_MAX_AGE_MS = 30 * 60 * 1000;

const DELIVERED_TTL_MS = 15 * 60 * 1000;
const DELIVERED_MAX = 500;
const deliveredCache = new Map();

function rememberDelivered(handle, result) {
	deliveredCache.set(handle, { at: Date.now(), result });
	while (deliveredCache.size > DELIVERED_MAX) deliveredCache.delete(deliveredCache.keys().next().value);
}

/** Tests: forget every cached delivery. */
export function resetDeliveredCache() {
	deliveredCache.clear();
}

async function getJob(args, auth, req, ctx) {
	const base = originFromReq(req);
	const opened = openJob(args.job_id, ctx.ws);
	if (!opened.ok) return failResult(opened.reason === 'other_workspace' ? 'forbidden' : 'unknown_job', HANDLE_REFUSALS[opened.reason]);
	const { inner, kind, extra } = opened;
	if (kind === 'stylize') return collectStylize(base, inner, extra, ctx);
	if (kind === 'turntable') return collectTurntable(extra, ctx);

	const result = await JOB_TOOLS.get_job.handler({ job_id: inner, ...(extra.r ? { refine: extra.r } : {}) }, auth, req, ctx);
	const read = readStudio(result);
	const photoUrls = Array.isArray(extra.p) ? extra.p : [];
	const photoJob = extra.ph === 1 || photoUrls.length > 0;
	if (read.status === 'done' && read.glbUrl) {
		// A finished job is delivered once per process and then answered from
		// memory, so polling a done handle never re-renders, re-bakes or re-runs
		// the photo clean-up.
		const cached = deliveredCache.get(args.job_id);
		if (cached && cached.at > Date.now() - DELIVERED_TTL_MS) return cached.result;
		const result =
			kind === 'rig' && extra.m
				? await (async () => {
						if (extra.g) await recordLineage(ctx.ws, read.glbUrl, extra.g);
						return animateFreshRig({ base, ws: ctx.ws, riggedUrl: read.glbUrl, motion: extra.m, title: extra.t, ctx });
					})()
				: await deliverModel({ base, ws: ctx.ws, glbUrl: read.glbUrl, title: extra.t, account: ctx.account, photoJob, photoUrls, deadline: ctx.deadline, note: read.structured.note });
		if (!result?.isError) rememberDelivered(args.job_id, result);
		return result;
	}
	if (read.status === 'pending') {
		return okResult(
			`Still working (${read.progress !== null ? `${Math.round(read.progress * 100)}%` : 'in progress'}). Call get_job again with the same job_id in about ${Math.min(read.etaSeconds || 15, 60)} seconds.`,
			{ status: 'pending', job_id: args.job_id, progress: read.progress, eta_seconds: read.etaSeconds || 15 },
		);
	}
	// The photos stay for the retry the result asks for (the sweep deletes them
	// within hours). A busy queue ran nothing, so the call that started this job
	// gets its units back, once per handle, before the bot is told to repeat it.
	// Only the generator's own structured "busy" (its queue ran nothing) counts:
	// never a status-check hiccup whose text happens to say busy.
	if (read.reason === 'busy' && extra.b) await refundJobOnce(args.job_id, ctx.ws, extra.b, { issuedAt: opened.issuedAt });
	return studioFailure(read, kind === 'rig' ? 'rigged model' : '3D model', { fromJob: true });
}

// ── edit_model ──────────────────────────────────────────────────────────────

async function editModel(args, auth, req, ctx) {
	const base = originFromReq(req);
	const instruction = String(args.instruction || '').trim();
	const verdict = checkFields({ instruction, previous_prompt: args.previous_prompt || '' });
	if (!verdict.allowed) return policyRefusal(verdict);
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}
	const result = await STUDIO_TOOLS.refine_model.handler(
		{
			glb_url: glbUrl,
			instruction,
			...(args.previous_prompt ? { parent_prompt: String(args.previous_prompt) } : {}),
			...(args.idempotency_key ? { idempotency_key: args.idempotency_key } : {}),
		},
		auth,
		req,
		ctx,
	);
	const read = readStudio(result);
	const title = `${String(args.previous_prompt || 'Model').slice(0, 80)} (${instruction.slice(0, 36)})`;
	return finishGenerated(result, { base, ws: ctx.ws, ctx, kind: 'model', what: 'edited model', title, extra: read.refine ? { r: read.refine } : {} });
}

// ── restyle_model ───────────────────────────────────────────────────────────

const GEOMETRIC_STYLES = { voxel: 'voxel', brick: 'brick', voronoi: 'voronoi' };
const LOOK_STYLES = {
	clay: 'a handmade clay sculpture with soft matte clay surfaces',
	toon: 'a cartoon toy with bold flat colors and simplified shapes',
	plush: 'a soft plush toy made of fabric with stitched seams',
	metallic: 'polished brushed metal',
	wood: 'carved natural wood with visible grain',
	marble: 'carved white marble',
	glass: 'clear colored glass',
	gold: 'polished gold',
};
export const RESTYLE_STYLES = ['low_poly', ...Object.keys(GEOMETRIC_STYLES), ...Object.keys(LOOK_STYLES), 'custom'];

async function restyleModel(args, auth, req, ctx) {
	const base = originFromReq(req);
	const style = String(args.style || '');
	const custom = String(args.custom_style || '').trim();
	if (style === 'custom' && custom.length < 3) return failResult('invalid_input', 'For style "custom", describe the look in custom_style (for example "frosted ceramic").');
	const verdict = checkFields({ custom_style: custom, previous_prompt: args.previous_prompt || '' });
	if (!verdict.allowed) return policyRefusal(verdict);
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}

	if (style === 'low_poly') {
		const stats = await fetchGeometryStats(base, glbUrl);
		const before = Number(stats?.triangles) || 20_000;
		const target = Math.max(400, Math.min(4000, Math.round(before / 12)));
		const { status, data } = await selfCall(base, '/api/forge-remesh', {
			ctx,
			body: { mesh_url: glbUrl, remesh_mode: 'triangle', operation: 'simplify', target_faces: target, output_format: 'glb' },
		});
		if (status !== 200 || !data?.result_url) return laneFailure(status, data, 'Low-poly restyle');
		await recordLineage(ctx.ws, data.result_url, glbUrl);
		const pack = modelPack(base, data.result_url, `${args.previous_prompt || 'Model'} (low poly)`);
		return okResult([`Low-poly version ready: ${data.before?.triangles ?? before} to ${data.after?.triangles ?? data.face_count} triangles, textures kept.`, ...packLines(pack)].join('\n'), {
			status: 'done',
			style,
			...pack,
			before: data.before || null,
			after: data.after || null,
		});
	}

	if (GEOMETRIC_STYLES[style]) {
		const { status, data } = await selfCall(base, '/api/forge-stylize', { ctx, body: { mesh_url: glbUrl, style: GEOMETRIC_STYLES[style], output_format: 'glb' } });
		if ((status === 202 || status === 200) && data?.job_id) {
			const handle = sealJob({ ws: ctx.ws, inner: String(data.job_id), kind: 'stylize', extra: { s: style, g: glbUrl, t: String(args.previous_prompt || 'Model').slice(0, 80) } });
			return okResult(`The ${style} restyle is running. Call get_job with job_id "${handle}" in about 20 seconds.`, { status: 'pending', job_id: handle, eta_seconds: 20 });
		}
		return laneFailure(status, data, `The ${style} restyle`);
	}

	const look = style === 'custom' ? custom : LOOK_STYLES[style];
	if (!look) return failResult('invalid_input', `Unknown style "${style}". Use one of: ${RESTYLE_STYLES.join(', ')}.`);
	return editModel(
		{
			glb_url: glbUrl,
			instruction: `Restyle it as ${look}. Keep the same subject, shape, proportions and pose.`.slice(0, MAX_INSTRUCTION),
			previous_prompt: args.previous_prompt,
			idempotency_key: args.idempotency_key,
		},
		auth,
		req,
		ctx,
	);
}

async function collectStylize(base, inner, extra, ctx) {
	const { status, data } = await selfCall(base, `/api/forge-stylize?job=${encodeURIComponent(inner)}`, { method: 'GET', ctx, timeoutMs: 20_000 });
	if (status === 200 && data?.status === 'done' && data?.result_url) {
		if (extra.g) await recordLineage(ctx.ws, data.result_url, extra.g);
		return deliverModel({ base, ws: ctx.ws, glbUrl: data.result_url, title: `${extra.t || 'Model'} (${extra.s})`, account: ctx.account, deadline: ctx.deadline, turntable: false });
	}
	if (status === 200 && data?.status && data.status !== 'failed') {
		return okResult('The restyle is still running. Call get_job again with the same job_id in about 15 seconds.', { status: 'pending', eta_seconds: 15 });
	}
	return laneFailure(status === 200 ? 500 : status, data, 'The restyle');
}

// ── make_game_ready ─────────────────────────────────────────────────────────

// Import notes per engine, checked against each engine's documentation
// (docs/grok-bot-3d-studio.md lists the pages and the date checked).
export const ENGINE_NOTES = Object.freeze({
	unity:
		'Unity: install the glTFast package (com.unity.cloud.gltfast, Package Manager > Add package by name), then drag the .glb files into Assets; each imports as a prefab. Add a LOD Group to the parent and assign LOD0, LOD1 and LOD2. Both Unity and glTF are Y-up and use metres, and glTFast converts the right-handed glTF axes to the left-handed Unity ones, so no rotation or scale fix is needed.',
	unreal:
		'Unreal Engine 5: drag the .glb into the Content Browser; the built-in Interchange glTF importer creates the static mesh, materials and textures. For levels of detail, import LOD0, then in the Static Mesh Editor open Details > LOD Settings > LOD Import and choose Import LOD Level 1, then Import LOD Level 2, picking the LOD1 and LOD2 files. Unreal converts glTF metres to centimetres on import, so leave the import scale at 1.0.',
	godot:
		'Godot 4: copy the .glb files into the project folder; Godot imports glTF natively as a scene. Godot 4 also generates its own mesh LODs on import (Import dock > Meshes > Generate LODs); keep it on for LOD0, or use the supplied LOD1 and LOD2 with a VisibilityRange per mesh.',
	threejs:
		'three.js: load with GLTFLoader (three/addons/loaders/GLTFLoader.js) and put the three levels in a THREE.LOD object (lod.addLevel(lod0, 0); lod.addLevel(lod1, 15); lod.addLevel(lod2, 40)). The files keep their PBR textures, so MeshStandardMaterial lighting works as is.',
});
const LOD_RATIOS = [1, 0.5, 0.25];

async function makeGameReady(args, auth, req, ctx) {
	const base = originFromReq(req);
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}
	const engine = ENGINE_NOTES[args.engine] ? args.engine : 'unity';
	const budget = Math.round(Number(args.poly_budget) || 10_000);
	const lodCount = Math.min(3, Math.max(1, Math.round(Number(args.lod_count) || 3)));
	const textureSize = [512, 1024, 2048].includes(Number(args.texture_size)) ? Number(args.texture_size) : 1024;

	const lods = [];
	let before = null;
	let cutShort = false;
	let failedLevel = null;
	for (let i = 0; i < lodCount; i += 1) {
		const target = Math.max(200, Math.round(budget * LOD_RATIOS[i]));
		// Stay inside the call budget: a level that would not finish in time is
		// left for a repeat call (each level is cached downstream by its inputs).
		const left = remainingMs(ctx);
		if (i > 0 && left < 8_000) {
			cutShort = true;
			break;
		}
		const { status, data } = await selfCall(base, '/api/forge-remesh', {
			ctx,
			timeoutMs: Math.max(8_000, left),
			body: { mesh_url: glbUrl, remesh_mode: 'triangle', operation: 'simplify', target_faces: target, texture_size: textureSize, output_format: 'glb' },
		});
		if (status !== 200 || !data?.result_url) {
			// Levels already made are real work: hand them back with what failed.
			if (lods.length) {
				failedLevel = { lod: i, ...laneFailure(status, data, `Level of detail ${i}`).structuredContent };
				break;
			}
			return laneFailure(status, data, `Level of detail ${i}`);
		}
		await recordLineage(ctx.ws, data.result_url, glbUrl);
		before = before || data.before || null;
		lods.push({
			lod: i,
			target_triangles: target,
			triangles: data.after?.triangles ?? data.face_count ?? null,
			bytes: data.after?.bytes ?? null,
			glb_url: data.result_url,
			unchanged: Boolean(data.noop),
			...(data.noop && data.reason ? { note: data.reason } : {}),
		});
	}
	const lines = [
		`Game-ready set for ${engine}: ${lods.length} level(s) of detail, textures up to ${textureSize} px.`,
		before ? `Before: ${Number(before.triangles).toLocaleString('en-US')} triangles, ${Math.round((before.bytes || 0) / 1024)} KB.` : null,
		...lods.map((l) => `LOD${l.lod}: ${l.triangles !== null ? Number(l.triangles).toLocaleString('en-US') : '?'} triangles${l.bytes ? `, ${Math.round(l.bytes / 1024)} KB` : ''}${l.unchanged ? ' (already within budget, kept as is)' : ''}: ${l.glb_url}`),
		cutShort ? `Only ${lods.length} of ${lodCount} levels fit in this call; call make_game_ready again with the same arguments for the rest (the finished levels come back at once).` : null,
		failedLevel ? `Level of detail ${failedLevel.lod} could not be made (${failedLevel.reason}); the levels above are ready. Call make_game_ready again later for the rest.` : null,
		`Import: ${ENGINE_NOTES[engine]}`,
	].filter(Boolean);
	const partial = cutShort || Boolean(failedLevel);
	return okResult(lines.join('\n'), { status: partial ? 'partial' : 'done', engine, poly_budget: budget, texture_size: textureSize, before, lods, ...(partial ? { levels_missing: lodCount - lods.length } : {}), ...(failedLevel ? { level_failed: { lod: failedLevel.lod, reason: failedLevel.reason } } : {}), import_notes: ENGINE_NOTES[engine], viewer_url: modelPack(base, lods[0].glb_url).viewer_url });
}

// ── rig_and_animate ─────────────────────────────────────────────────────────

let manifestCache = null;
async function motionLibrary(base) {
	if (manifestCache && manifestCache.at > Date.now() - 10 * 60_000) return manifestCache.list;
	const list = await loadManifest(base);
	manifestCache = { at: Date.now(), list };
	return list;
}

async function animateRigged({ base, ws, glbUrl, motion, title, ctx }) {
	const library = await motionLibrary(base);
	const def = library.find((d) => d.name === motion);
	if (!def) return failResult('invalid_input', `There is no motion named "${motion}". Some that work well: idle, walk, jog, wave, nod, point, think, celebrate, dance, bow.`);
	// Content-addressed: the same model and motion is one file, baked once.
	const key = outputKey(ws, 'animated', createHash('sha256').update(`${glbUrl}\n${motion}\nv1`).digest('hex').slice(0, 24), 'glb');
	const already = await headObject(key).catch(() => null);
	if (already) {
		const url = publicUrl(key);
		const pack = modelPack(base, url, `${title || 'Character'} (${def.label || motion})`);
		return okResult([`Rigged and animated with "${def.label || motion}".`, ...packLines(pack)].join('\n'), { status: 'done', motion, ...pack });
	}
	let bytes;
	try {
		const fetched = await fetchModel(glbUrl, { maxBytes: MAX_GLB_BYTES });
		bytes = fetched?.bytes || fetched?.buffer || fetched;
	} catch (err) {
		log.warn('rig_fetch_failed', { message: String(err?.message || err).slice(0, 200) });
		return failResult('fetch_failed', 'The rigged model could not be downloaded. Check that the link is public and is a .glb under 60 MB.');
	}
	const clipJSON = await loadClipJSON(base, def);
	const result = await withCpuSlot(() =>
		applyPresetsToModel({ bytes: new Uint8Array(bytes), url: glbUrl, filename: 'model.glb', presets: [{ def, clipJSON }], format: 'glb' }),
	);
	const sc = result?.structuredContent || {};
	if (!sc.ok || !sc.glb_base64) {
		return failResult('animation_failed', (result?.content?.[0]?.text || 'The motion could not be applied to this skeleton.').slice(0, 400));
	}
	const baked = Buffer.from(sc.glb_base64, 'base64');
	await recordLineage(ctx.ws, publicUrl(key), glbUrl);
	await putObject({ key, body: baked, contentType: 'model/gltf-binary', metadata: { source: 'studio-teams' } });
	const url = publicUrl(key);
	const pack = modelPack(base, url, `${title || 'Character'} (${def.label || motion})`);
	return okResult(
		[`Rigged and animated with "${def.label || motion}": ${sc.bones_matched}/${sc.bones_total} bones matched, ${Math.round(baked.length / 1024)} KB.`, ...packLines(pack)].join('\n'),
		{ status: 'done', motion, coverage: sc.coverage ?? null, bones_matched: sc.bones_matched ?? null, bones_total: sc.bones_total ?? null, ...pack },
	);
}

/**
 * Bake a motion into a model that was just rigged. When the bake fails, the
 * rig is still handed back (it is real work), with the reason the motion did
 * not apply, instead of a failure that loses the rigged file.
 */
async function animateFreshRig({ base, ws, riggedUrl, motion, title, ctx }) {
	let out;
	try {
		out = await animateRigged({ base, ws, glbUrl: riggedUrl, motion, title, ctx });
	} catch (err) {
		// Busy render slots or storage: the rig is still real work to hand back.
		if (err?.code !== 'busy' && err?.code !== 'storage_unavailable') throw err;
		out = failResult(err.code, err.code === 'busy' ? 'every render slot was busy; call rig_and_animate on the rigged GLB in a moment' : 'the animated file could not be saved');
	}
	if (!out?.isError) return out;
	const pack = modelPack(base, riggedUrl, title || 'Rigged model');
	const why = out.structuredContent?.message || 'the motion could not be applied';
	return okResult([`The model is rigged, but the "${motion}" motion could not be applied: ${why}`, ...packLines(pack), 'Try another motion with rig_and_animate on the rigged GLB.'].join('\n'), {
		status: 'done',
		rigged_only: true,
		motion_error: out.structuredContent?.reason || 'animation_failed',
		...pack,
	});
}

async function rigAndAnimate(args, auth, req, ctx) {
	const base = originFromReq(req);
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
		if (args.motion_video_url) await guardUrl(args.motion_video_url, 'motion_video_url');
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}
	if (args.motion_video_url) {
		return failResult('lane_unavailable', 'Motion from a reference video is not available on three.ws right now: the motion-capture worker is offline.', {
			next: 'Offer a named motion from the library instead (idle, walk, jog, wave, nod, point, think, celebrate, dance, bow).',
		});
	}
	const motion = args.motion ? String(args.motion).trim().toLowerCase() : null;
	// An unknown motion is refused before any rigging runs, so no rig is thrown away.
	if (motion) {
		const library = await motionLibrary(base);
		if (!library.some((d) => d.name === motion)) {
			return failResult('invalid_input', `There is no motion named "${motion}". Some that work well: idle, walk, jog, wave, nod, point, think, celebrate, dance, bow.`);
		}
	}
	const stats = await fetchGeometryStats(base, glbUrl);
	const rigged = Number(stats?.skins) > 0 || Number(stats?.joints) > 0;
	if (rigged) {
		if (!motion) return okResult('This model already has a skeleton, so it is ready to animate. Pass a motion (for example walk or wave) to bake one in.', { status: 'done', already_rigged: true, ...modelPack(base, glbUrl, args.title) });
		return animateRigged({ base, ws: ctx.ws, glbUrl, motion, title: args.title, ctx });
	}
	const result = await STUDIO_TOOLS.rig_mesh.handler({ glb_url: glbUrl }, auth, req, ctx);
	const read = readStudio(result);
	if (read.status === 'done' && read.glbUrl) {
		await recordLineage(ctx.ws, read.glbUrl, glbUrl);
		if (motion) return animateFreshRig({ base, ws: ctx.ws, riggedUrl: read.glbUrl, motion, title: args.title, ctx });
		return deliverModel({ base, ws: ctx.ws, glbUrl: read.glbUrl, title: args.title, account: ctx.account, deadline: ctx.deadline, turntable: false });
	}
	if (read.status === 'pending' && read.jobId) {
		return pendingResult({ ws: ctx.ws, read, kind: 'rig', what: 'rigged model', extra: { b: 'output', g: glbUrl, ...(motion ? { m: motion } : {}), ...(args.title ? { t: String(args.title).slice(0, 120) } : {}) } });
	}
	if (laneOff(read)) {
		return failResult('lane_unavailable', 'Auto-rigging is offline on three.ws right now, so a model without a skeleton cannot be rigged today.', {
			next: 'Tell the user rigging is offline today. A model that already has a skeleton can still be animated with a named motion.',
		});
	}
	return studioFailure(read, 'rigged model');
}

// ── make_printable ──────────────────────────────────────────────────────────

function bareUrl(raw) {
	try {
		const u = new URL(raw);
		u.search = '';
		u.hash = '';
		return u.toString();
	} catch {
		return null;
	}
}

/**
 * The prompts behind a model: the workspace's own creation for this URL, and
 * for a teams output (low poly, a level of detail, a stylized copy, a rig) the
 * creation it was made from, followed back through ./lineage.js.
 */
async function storedPromptsFor(userId, ws, glbUrl) {
	if (!userId) return [];
	const prompts = [];
	const urls = new Set();
	for (const url of await sourcesOf(ws, glbUrl)) {
		urls.add(url);
		// The same file under another spelling (an added ?query or #hash) is the
		// same model: look it up bare too.
		const bare = bareUrl(url);
		if (bare) urls.add(bare);
	}
	for (const url of urls) {
		try {
			const rows = await sql`
				select prompt from forge_creations
				where user_id = ${userId} and (glb_url = ${url} or web_glb_url = ${url})
				order by created_at desc
				limit 1
			`;
			if (rows?.[0]?.prompt) prompts.push(String(rows[0].prompt));
		} catch (err) {
			log.warn('stored_prompt_lookup_failed', { message: String(err?.message || err).slice(0, 200) });
		}
	}
	return prompts;
}

async function makePrintable(args, auth, req, ctx) {
	const base = originFromReq(req);
	const verdict = checkFields({ title: args.title || '' }, { printable: true });
	if (!verdict.allowed) return policyRefusal(verdict);
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}
	// A model this workspace made carries the words it was made from: those must
	// pass the stricter printable rule too, so "a glock, game prop" made as a prop
	// cannot be sent to a printer with no title.
	for (const made of await storedPromptsFor(ctx.account?.userId, ctx.ws, glbUrl)) {
		const again = checkFields({ prompt: made }, { printable: true });
		if (!again.allowed) return policyRefusal(again);
	}
	const heightMm = Math.min(300, Math.max(10, Math.round(Number(args.height_mm) || 100)));
	const { status, data } = await selfCall(base, '/api/print/prepare', { ctx, body: { glbUrl, targetHeightMm: heightMm }, timeoutMs: Math.max(15_000, remainingMs(ctx)) });
	if (status !== 200 || !data?.assets?.stl) {
		if (status === 422) return failResult(data?.error || 'not_printable', data?.message || 'This model cannot be turned into a closed solid automatically.', { extra: data?.report ? { report: data.report } : {} });
		return laneFailure(status, data, 'Print preparation');
	}
	const after = data.after || {};
	const report = {
		score: after.score ?? null,
		watertight: after.watertight ?? null,
		volume_cm3: after.volume_cm3 ?? null,
		dimensions_mm: after.dimensions_mm || after.size_mm || null,
		min_wall_mm: after.min_wall_mm ?? after.thinnest_wall_mm ?? null,
		issues: Array.isArray(after.issues) ? after.issues.slice(0, 8) : Array.isArray(after.deductions) ? after.deductions.slice(0, 8) : [],
		repair: data.repair || null,
	};
	const lines = [
		`Printable file ready at ${heightMm} mm tall.`,
		`STL (millimetres, opens in any slicer): ${data.assets.stl}`,
		`3MF (with colour): ${data.assets.threemf}`,
		`Repaired model to preview: ${modelPack(base, data.assets.glb).viewer_url}`,
		`Printability: ${report.watertight ? 'closed, watertight solid' : 'not fully watertight'}${report.score !== null ? `, score ${report.score}/100` : ''}${report.volume_cm3 ? `, ${report.volume_cm3} cm3 of material` : ''}.`,
	];
	return okResult(lines.join('\n'), { status: 'done', height_mm: heightMm, stl_url: data.assets.stl, threemf_url: data.assets.threemf, repaired_glb_url: data.assets.glb, bytes: data.assets.bytes || null, report });
}

// ── make_poster and make_turntable ──────────────────────────────────────────

async function makePoster(args, auth, req, ctx) {
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}
	const formats = Array.isArray(args.formats) && args.formats.length ? [...new Set(args.formats)].filter((f) => POSTER_FORMATS[f]) : [...DEFAULT_POSTERS];
	const posters = [];
	try {
		await makePosters({ ws: ctx.ws, glbUrl, formats, background: args.background, deadline: ctx.deadline, onPoster: (p) => posters.push(p) });
	} catch (err) {
		// Posters already stored are real work: hand them back and name the rest.
		if (!posters.length) throw err;
		log.warn('poster_partial', { code: err?.code, message: String(err?.message || err).slice(0, 200) });
	}
	const missing = formats.filter((f) => !posters.some((p) => p.format === f));
	return okResult(
		[
			'Posters ready (PNG):',
			...posters.map((p) => `${p.label}, ${p.width}x${p.height}: ${p.url}`),
			missing.length ? `Not rendered in this call (time ran out): ${missing.join(', ')}. Call make_poster again with those formats.` : null,
		].filter(Boolean).join('\n'),
		{ status: missing.length ? 'partial' : 'done', posters, ...(missing.length ? { formats_missing: missing } : {}) },
	);
}

/**
 * The turntable for a model: done when its files are stored, otherwise started
 * in the background and handed back as a job with the URLs it will have.
 */
export async function turntableFor({ ws, glbUrl, aspect = 'square', seconds, background }) {
	// No storage, no turntable: refuse before anything is started (and charged).
	requireStorage();
	const plan = turntablePlan({ ws, glbUrl, aspect, seconds, background });
	const bin = ffmpegBinary();
	const stored = await storedTurntable(plan);
	const shape = { aspect: plan.aspect, width: plan.width, height: plan.height, seconds: plan.seconds, fps: plan.fps };
	const note = bin ? null : 'ffmpeg is not installed on this deployment, so the turntable is delivered as an animated GIF only';
	if (stored.gif && (stored.mp4 || !bin)) {
		return { status: 'done', ...shape, mp4_url: stored.mp4?.url || null, gif_url: stored.gif.url, ...(note ? { note } : {}) };
	}
	const state = turntableState(plan);
	if (state?.state === 'failed') {
		// Report the failure once, then forget it, so the next call renders again.
		forgetTurntable(plan);
		return { status: 'failed', ...shape, error: state.error || 'the render did not complete' };
	}
	startTurntable({ ws, glbUrl, aspect: plan.aspect, seconds: plan.seconds, background: plan.background }, plan);
	const job_id = sealJob({ ws, inner: plan.id, kind: 'turntable', extra: { g: glbUrl, a: plan.aspect, s: plan.seconds, b: plan.background } });
	// No file links yet: they are handed out by get_job once the files exist.
	return { status: 'rendering', ...shape, job_id, eta_seconds: Math.max(30, plan.frames), ...(note ? { note } : {}) };
}

async function collectTurntable(extra, ctx) {
	const args = { ws: ctx.ws, glbUrl: extra.g, aspect: extra.a, seconds: extra.s, background: extra.b };
	const plan = turntablePlan(args);
	const stored = await storedTurntable(plan);
	const bin = ffmpegBinary();
	if (stored.gif && (stored.mp4 || !bin)) {
		return okResult(
			[`Turntable ready: ${plan.seconds} s at ${plan.fps} fps, ${plan.width}x${plan.height}.`, stored.mp4 ? `MP4: ${stored.mp4.url}` : null, `GIF: ${stored.gif.url}`, 'Download the MP4 and attach it so it plays in the thread.'].filter(Boolean).join('\n'),
			{ status: 'done', mp4_url: stored.mp4?.url || null, gif_url: stored.gif.url, width: plan.width, height: plan.height, seconds: plan.seconds, fps: plan.fps, aspect: plan.aspect },
		);
	}
	const state = turntableState(plan);
	if (state?.state === 'failed') forgetTurntable(plan);
	if (state?.state === 'failed') return failResult('render_failed', 'The turntable render failed.', { retryable: true, retryAfter: 30, next: 'Call make_turntable again; if it fails twice, send the poster images instead.' });
	// get_job never starts a render (it is uncharged): a render that is neither
	// stored, running here, nor marked as running elsewhere was lost to a restart.
	if (!state && !(await turntableMarked(plan))) {
		return failResult('render_lost', 'The turntable render is no longer running (the server restarted before it finished).', { retryable: true, retryAfter: 5, next: 'Call make_turntable again with the same arguments.' });
	}
	return okResult('The turntable is still rendering. Call get_job again with the same job_id in about 30 seconds.', { status: 'pending', eta_seconds: 30 });
}

async function makeTurntableTool(args, auth, req, ctx) {
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}
	const spin = await turntableFor({ ws: ctx.ws, glbUrl, aspect: args.aspect, seconds: args.seconds, background: args.background });
	if (spin.status === 'failed') {
		return failResult('render_failed', 'The last turntable render of this model failed.', { retryable: true, retryAfter: 30, next: 'Call make_turntable again to render it once more; if it fails twice, send the poster images instead.' });
	}
	if (spin.status === 'done') {
		const lines = [`Turntable ready: a ${spin.seconds} s, ${spin.fps} fps loop, ${spin.width}x${spin.height}.`];
		if (spin.mp4_url) lines.push(`MP4 (plays inline in Slack, Teams, X and Instagram): ${spin.mp4_url}`);
		lines.push(`GIF (for chat previews and email): ${spin.gif_url}`);
		if (spin.note) lines.push(`Note: ${spin.note}.`);
		return okResult(lines.join('\n'), { ...spin });
	}
	return okResult(
		`The ${spin.seconds} s ${spin.aspect} turntable (${spin.width}x${spin.height}) is rendering, usually under two minutes. Call get_job with job_id "${spin.job_id}" in about 30 seconds; it answers with the MP4 and GIF links once they exist.`,
		{ ...spin, status: 'pending' },
	);
}

// ── ar_link, list_my_models, get_photo_upload_url ──────────────────────────

async function arLink(args, auth, req) {
	const base = originFromReq(req);
	let glbUrl;
	try {
		glbUrl = await guardGlb(args);
	} catch (err) {
		if (err instanceof UrlRejected) return urlRefusal(err);
		throw err;
	}
	const title = String(args.title || '3D model').slice(0, 80);
	const pack = modelPack(base, glbUrl, title);
	const productEmbed =
		`<script type="module" src="https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js"></script>\n` +
		`<model-viewer src="${glbUrl}" alt="${title.replace(/"/g, '&quot;')}" ar ar-modes="webxr scene-viewer quick-look" camera-controls auto-rotate shadow-intensity="1" style="width:100%;height:480px"></model-viewer>`;
	return okResult(
		[
			`AR link: ${pack.ar_url}`,
			'On an iPhone or iPad it opens in Quick Look, on Android in Scene Viewer, and on a computer in the 3D viewer, so one link works for everyone in the thread.',
			`3D viewer: ${pack.viewer_url}`,
			'For a product page, paste the model-viewer snippet in product_page_embed: it shows the model with a "View in your space" button.',
		].join('\n'),
		{ status: 'done', ar_url: pack.ar_url, viewer_url: pack.viewer_url, glb_url: pack.glb_url, product_page_embed: productEmbed },
	);
}

async function listMyModels(args, auth, req, ctx) {
	const base = originFromReq(req);
	const limit = Math.min(48, Math.max(1, Math.round(Number(args.limit) || 12)));
	const rows = await listOwnCreations({ userId: ctx.account.userId, limit });
	const models = rows.map((r) => {
		const glb = r.web_glb_url || r.glb_url;
		const pack = modelPack(base, glb, r.title || r.prompt || 'Model');
		return {
			id: r.id,
			title: r.title || (r.prompt ? String(r.prompt).slice(0, 120) : null),
			created_at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
			visibility: r.visibility,
			...pack,
		};
	});
	if (!models.length) return okResult('This workspace has no finished models yet. Make one with create_model.', { status: 'done', models: [] });
	return okResult(
		[`${models.length} most recent model(s) in this workspace:`, ...models.map((m, i) => `${i + 1}. ${m.title || 'Model'} (${String(m.created_at).slice(0, 10)}): ${m.viewer_url}`)].join('\n'),
		{ status: 'done', models },
	);
}

async function getPhotoUploadUrl(args, auth, req, ctx) {
	const base = originFromReq(req);
	const type = String(args.content_type || '');
	const size = Math.round(Number(args.size_bytes) || 0);
	if (!UPLOAD_TYPES.includes(type)) return failResult('invalid_input', `content_type must be one of ${UPLOAD_TYPES.join(', ')}.`);
	if (!(size > 0 && size <= MAX_UPLOAD_BYTES)) return failResult('invalid_input', `size_bytes must be the photo's exact size, at most ${MAX_UPLOAD_BYTES} bytes.`);
	const { status, data } = await selfCall(base, '/api/forge-upload', { ctx, body: { content_type: type, size_bytes: size } });
	if (status !== 200 || !data?.upload_url || !data?.public_url) return laneFailure(status, data, 'Photo upload');
	// Recorded so a photo no finished job collects is still deleted (privacy.js sweepStaleUploads).
	const recorded = await recordUpload(data.storage_key || data.public_url);
	const headers = data.headers || { 'content-type': type };
	const curl = `curl -X ${data.method || 'PUT'} ${Object.entries(headers).map(([k, v]) => `-H '${k}: ${v}'`).join(' ')} --data-binary @photo '${data.upload_url}'`;
	return okResult(
		[
			`Upload the photo with one ${data.method || 'PUT'} request to upload_url within ${data.expires_in || 300} seconds, sending exactly these headers, then pass public_url in create_model photo_urls.`,
			`From a shell: ${curl}`,
			recorded
				? 'The photo is deleted from three.ws once the model is made, and within about seven hours if no model is made from it.'
				: 'The photo is deleted from three.ws once the model is made.',
		].join('\n'),
		{ status: 'ready', upload_url: data.upload_url, method: data.method || 'PUT', headers, public_url: data.public_url, expires_in: data.expires_in || 300 },
	);
}

// ── catalog ─────────────────────────────────────────────────────────────────

const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const DEFS = [
	{
		name: 'create_model',
		title: 'Create a 3D model',
		description:
			'Make a textured 3D model (GLB) from a text description, from 1 to 6 photos of one object, or from a sketch plus a description. ' +
			'Use it when someone in the thread asks for a 3D version of a product, prop, character or idea. Returns status "done" with the links, ' +
			'or status "pending" with a job_id: then call get_job until it is done (one to four minutes) and do not start a second request. ' +
			'Photos must show a product, object, artwork, character design or place, never a real person. If the result says busy, call again with the same arguments after retry_after seconds.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				prompt: { type: 'string', minLength: 3, maxLength: MAX_PROMPT, description: 'What to make, as one object: "a matte black water bottle with a bamboo lid". With photos, optional extra detail.' },
				photo_urls: { type: 'array', minItems: 1, maxItems: MAX_PHOTOS, items: { type: 'string', maxLength: 2048 }, description: 'Public https links to 1 to 6 photos of the same object from different sides (front first). Use get_photo_upload_url to turn an attached photo into a link.' },
				photo_subject: { type: 'string', enum: PHOTO_SUBJECTS, description: 'Required with photo_urls: what the photos show. Photos of real people are not accepted.' },
				sketch_url: { type: 'string', maxLength: 2048, description: 'Public https link to a drawing or sketch. Needs description.' },
				description: { type: 'string', minLength: 3, maxLength: MAX_PROMPT, description: 'Required with sketch_url: what the sketch shows.' },
				quality: { type: 'string', enum: ['draft', 'standard', 'high'], description: 'Text prompts only. draft is fastest; standard is the default; high is slower and may fall back to standard when busy.' },
				title: { type: 'string', maxLength: 120, description: 'Optional short name for the model, used on its viewer page.' },
				idempotency_key: { ...IDEMPOTENCY, description: `${IDEMPOTENCY.description} Honored for text prompts.` },
			},
		},
		annotations: WRITE,
		handler: createModel,
	},
	{
		name: 'get_job',
		title: 'Check a 3D job',
		description:
			'Use this when create_model, edit_model, restyle_model, rig_and_animate or make_turntable returned a pending job_id. When done it returns the GLB link, ' +
			'the 3D viewer and AR links, a turntable video (MP4 and GIF), a preview image and the model stats. Call it as often as needed; it never starts new work.',
		inputSchema: { type: 'object', additionalProperties: false, required: ['job_id'], properties: { job_id: { type: 'string', minLength: 10, maxLength: 8192, description: 'The job_id exactly as a pending result returned it.' } } },
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
		handler: getJob,
	},
	{
		name: 'edit_model',
		title: 'Edit a 3D model in plain words',
		description:
			'Use this when someone asks to change a model already made in the thread. Change a model by describing the change ("make the lid red", "add a handle", "make it taller"). Makes a new version anchored to the previous one; ' +
			'the original stays unchanged. Pass the glb_url of the model and, when known, the prompt that made it. Returns done or a pending job_id for get_job.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['glb_url', 'instruction'],
			properties: {
				glb_url: GLB_URL,
				instruction: { type: 'string', minLength: 2, maxLength: MAX_INSTRUCTION, description: 'The change, in plain words.' },
				previous_prompt: { type: 'string', maxLength: MAX_PROMPT, description: 'Optional: the prompt that made the model, so the change builds on it.' },
				idempotency_key: IDEMPOTENCY,
			},
		},
		annotations: WRITE,
		handler: editModel,
	},
	{
		name: 'restyle_model',
		title: 'Restyle a 3D model',
		description:
			'Use this when someone wants an existing model in a different style or material. Give a model a new look. low_poly makes a faceted low-polygon version (fast, keeps textures); voxel, brick and voronoi are geometric filters; ' +
			'clay, toon, plush, metallic, wood, marble, glass and gold re-make it in that material; custom takes a described look in custom_style. Returns done or a pending job_id for get_job.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['glb_url', 'style'],
			properties: {
				glb_url: GLB_URL,
				style: { type: 'string', enum: RESTYLE_STYLES },
				custom_style: { type: 'string', maxLength: 200, description: 'With style "custom": the look, for example "frosted ceramic".' },
				previous_prompt: { type: 'string', maxLength: MAX_PROMPT, description: 'Optional: the prompt that made the model.' },
				idempotency_key: IDEMPOTENCY,
			},
		},
		annotations: WRITE,
		handler: restyleModel,
	},
	{
		name: 'make_game_ready',
		title: 'Make a game-ready version',
		description:
			'Use this when a model is headed for a game or real-time app and needs a polygon budget or levels of detail. Prepare a model for a game engine: reduce it to a polygon budget, make up to three levels of detail (100%, 50% and 25% of the budget), resize textures, ' +
			'and return before-and-after stats plus import steps for Unity, Unreal, Godot or three.js. Textures, materials and any skeleton are kept.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['glb_url'],
			properties: {
				glb_url: GLB_URL,
				engine: { type: 'string', enum: Object.keys(ENGINE_NOTES), description: 'Target engine for the import notes. Default unity.' },
				poly_budget: { type: 'integer', minimum: 500, maximum: 100000, description: 'Triangles for LOD0. Default 10000 (a hero prop on mobile; 2000 to 5000 for background props).' },
				lod_count: { type: 'integer', minimum: 1, maximum: 3, description: 'Levels of detail. Default 3.' },
				texture_size: { type: 'integer', enum: [512, 1024, 2048], description: 'Largest texture edge in pixels. Default 1024.' },
			},
		},
		annotations: WRITE,
		handler: makeGameReady,
	},
	{
		name: 'rig_and_animate',
		title: 'Rig and animate a character',
		description:
			'Use this when someone wants a character model to move, or needs a rigged version for animation. Give a character a skeleton (auto-rig) and, with motion, bake a motion into it: idle, walk, jog, wave, nod, point, think, celebrate, dance, bow and about 100 more from the three.ws motion library. ' +
			'A model that already has a skeleton is animated directly. Returns an animated GLB, or a pending job_id for get_job while rigging runs.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['glb_url'],
			properties: {
				glb_url: GLB_URL,
				motion: { type: 'string', minLength: 2, maxLength: 48, pattern: '^[a-z0-9-]+$', description: 'A motion name from the library, for example walk or wave.' },
				motion_video_url: { type: 'string', maxLength: 2048, description: 'Optional: a public https link to a short video of a person doing the motion to copy.' },
				title: { type: 'string', maxLength: 120, description: 'Optional name for the character.' },
			},
		},
		annotations: WRITE,
		handler: rigAndAnimate,
	},
	{
		name: 'make_printable',
		title: 'Make a 3D-printable file',
		description:
			'Use this when someone wants to 3D-print a model. Turn a model into a closed, watertight solid at a real height in millimetres and return an STL (any slicer), a colour 3MF and a printability report ' +
			'(watertight, volume, score, what was repaired). Real weapons and weapon parts are refused.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['glb_url'],
			properties: {
				glb_url: GLB_URL,
				height_mm: { type: 'number', minimum: 10, maximum: 300, description: 'Printed height in millimetres. Default 100.' },
				title: { type: 'string', maxLength: 120, description: 'Optional: what the model is.' },
			},
		},
		annotations: WRITE,
		handler: makePrintable,
	},
	{
		name: 'make_poster',
		title: 'Make marketing posters',
		description:
			`Use this when someone needs still images of a model for a post, a channel or a product page. Render a model as PNG posters at the sizes each channel uses: ${Object.entries(POSTER_FORMATS).map(([k, v]) => `${k} (${v.width}x${v.height})`).join(', ')}. ` +
			'Default: slack, x, instagram_square and product_page (on white).',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['glb_url'],
			properties: {
				glb_url: GLB_URL,
				formats: { type: 'array', minItems: 1, maxItems: Object.keys(POSTER_FORMATS).length, items: { type: 'string', enum: Object.keys(POSTER_FORMATS) } },
				background: { type: 'string', pattern: '^(#[0-9a-fA-F]{6}|transparent)$', description: 'Optional #rrggbb background, or transparent.' },
			},
		},
		annotations: WRITE,
		handler: makePoster,
	},
	{
		name: 'make_turntable',
		title: 'Make a turntable video',
		description:
			`Use this when someone wants a video of a model spinning, to share or post. Render a seamless 360 degree turntable of a model as an MP4 video plus a GIF. It renders in the background: the result gives the file URLs and a job_id for get_job. Aspects: ${Object.entries(TURNTABLE_ASPECTS).map(([k, v]) => `${k} (${v.width}x${v.height})`).join(', ')}. ` +
			`Length ${TURNTABLE_SECONDS.min} to ${TURNTABLE_SECONDS.max} seconds.`,
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['glb_url'],
			properties: {
				glb_url: GLB_URL,
				aspect: { type: 'string', enum: Object.keys(TURNTABLE_ASPECTS), description: 'Default square.' },
				seconds: { type: 'integer', minimum: TURNTABLE_SECONDS.min, maximum: TURNTABLE_SECONDS.max, description: `Default ${TURNTABLE_SECONDS.default}.` },
				background: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Optional #rrggbb background.' },
			},
		},
		annotations: WRITE,
		handler: makeTurntableTool,
	},
	{
		name: 'ar_link',
		title: 'Get an AR link',
		description:
			'Use this when someone wants to see a model in their own space on a phone, or to put a View in AR button on a product page. One link that opens the model in augmented reality: iOS Quick Look on iPhone and iPad, Android Scene Viewer on Android, and the 3D viewer on a computer. ' +
			'Also returns a paste-ready model-viewer snippet with a "View in your space" button for product pages.',
		inputSchema: { type: 'object', additionalProperties: false, required: ['glb_url'], properties: { glb_url: GLB_URL, title: { type: 'string', maxLength: 80 } } },
		annotations: READ,
		handler: arLink,
	},
	{
		name: 'list_my_models',
		title: 'List this workspace\'s models',
		description: 'Use this when someone asks for a model made earlier, or what the workspace has made so far. The workspace\'s most recent finished models, newest first, each with its viewer, AR and GLB links. Only this workspace\'s own models are listed.',
		inputSchema: { type: 'object', additionalProperties: false, properties: { limit: { type: 'integer', minimum: 1, maximum: 48, description: 'Default 12.' } } },
		annotations: READ,
		handler: listMyModels,
	},
	{
		name: 'get_photo_upload_url',
		title: 'Get a photo upload link',
		description:
			'Use this before create_model when the photos are attachments in the thread rather than public https links. Turn a photo attached in the thread into a public link create_model can use: returns a one-time upload URL (PUT the bytes within 5 minutes) and the public_url to pass in photo_urls. ' +
			'Uploaded photos are deleted once the model is made.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['content_type', 'size_bytes'],
			properties: {
				content_type: { type: 'string', enum: UPLOAD_TYPES },
				size_bytes: { type: 'integer', minimum: 1, maximum: MAX_UPLOAD_BYTES },
			},
		},
		annotations: WRITE,
		handler: getPhotoUploadUrl,
	},
];

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

/** The descriptors tools/list serves. */
export const TEAMS_CATALOG = DEFS.map(({ handler: _h, ...rest }) => rest);
/** { name: { handler, validate } } */
export const TEAMS_TOOLS = Object.fromEntries(DEFS.map((d) => [d.name, { handler: d.handler, validate: ajv.compile(d.inputSchema) }]));
export const TEAMS_TOOL_NAMES = DEFS.map((d) => d.name);
