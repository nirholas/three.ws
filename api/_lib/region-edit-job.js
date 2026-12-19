// The job behind "Edit a part" (Forge G7): rebuild one region of a model from
// an instruction and keep the rest byte for byte, saved as a new version.
//
// Shared by the REST endpoint (api/forge-region-edit.js, the Forge page) and
// the MCP tool regenerate_region (api/_mcp3d/tools/studio.js, polled through
// generation_status), so the two can never drift.
//
// The steps, one per poll so no request holds a connection for the whole job:
//
//   reference   draw the replacement part. With Grok: render the region alone
//               from the front and the two sides that show it best, then ask
//               Grok to redraw it per the instruction (editXaiImage). Without
//               Grok: the text-to-image ladder draws it from the words.
//               Grok runs on the caller's own saved xAI key (BYOK), or on the
//               platform key for admins only while Grok is tested in house;
//               no other caller spends the platform key (chooseRegionDrawer).
//   generating  one ordinary /api/forge image-to-3D job from that drawing, on
//               the caller's own credentials, so it is gated, charged and
//               attributed exactly like any generation. Polled once per step.
//   fitting     cut the region out, fit the part into its box and join it as
//               node edited_<n> (api/_lib/glb-region-replace.js), validate and
//               store the GLB, and append the version to the lineage.
//
// Job handle: a signed token (re1.<payload>.<sig>), HMAC-SHA256 with the
// server JWT_SECRET under its own domain prefix, carrying the owner and the
// job id. The state lives in object storage beside the result:
//
//   forge/region-edit/<owner>/<job>/state.json   the job, with its stage
//   forge/region-edit/<owner>/<job>/edited.glb   the finished model
//
// Two polls landing on two instances never run a step twice: a poll takes a
// lease by rewriting state.json with If-Match on the version it read, and
// only the winner works. A lease left by an instance that died expires.

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { env } from './env.js';
import { putObject, cdnUrl } from './r2.js';
import { readJsonObject, writeJsonObject } from './pano-scene-job.js';
import { fetchSafePublicUrlPinned, MaxBytesExceededError } from './ssrf-guard.js';
import { persistImageBytes } from './image-persist.js';
import { renderGlbToPng } from './render-glb.js';
import { editXaiImage, xaiImageConfigured } from './xai-image.js';
import { loadOwnerGrokKey } from './agent-grok-key.js';
import { isAdminUser } from './admin.js';
import { sql } from './db.js';
import { textToImage } from '../_mcp3d/text-to-image.js';
import { refundFailedGeneration } from './forge-charge-ledger.js';
import { viewerUrl } from '../_mcp-studio/forge-client.js';
import {
	RegionEditError,
	readGlb,
	regionGlb,
	regionViews,
	replaceRegion,
	normalizeSelection,
	serializeSelection,
	selectionFaceCount,
	selectionFromBox,
	selectionFromPartName,
} from './glb-region-replace.js';
import { seedLineage, appendVersion, buildLineageChain, branchFrom } from '../../mcp-server/src/tools/_lineage.js';

const TOKEN_PREFIX = 're1';
const SIGNING_DOMAIN = 'three.ws/region-edit/v1:';
const STATE_VERSION = 1;

export const MAX_SOURCE_GLB_BYTES = 64 * 1024 * 1024;
export const INSTRUCTION_MAX = 500;
const FETCH_TIMEOUT_MS = 30_000;
const SUBMIT_TIMEOUT_MS = Number(process.env.FORGE_REGION_SUBMIT_MS) || 60_000;
const POLL_TIMEOUT_MS = 20_000;
// How long a step may hold its lease before another poll may take it over.
const LEASE_MS = { reference: 150_000, generating: 90_000, fitting: 90_000 };
// A job the generator never finishes is called failed after this long.
const JOB_DEADLINE_MS = 30 * 60 * 1000;

export const STAGES = Object.freeze([
	{ id: 'reference', label: 'Drawing the new part' },
	{ id: 'generating', label: 'Building the part in 3D' },
	{ id: 'fitting', label: 'Fitting it into your model' },
]);

// ── token ───────────────────────────────────────────────────────────────────

function sign(payload) {
	return createHmac('sha256', env.JWT_SECRET).update(SIGNING_DOMAIN + payload).digest('base64url');
}

export function encodeRegionJobToken({ owner, jobId }) {
	const payload = Buffer.from(JSON.stringify({ u: owner, j: jobId }), 'utf8').toString('base64url');
	return `${TOKEN_PREFIX}.${payload}.${sign(payload)}`;
}

export const isRegionJobToken = (s) => typeof s === 'string' && s.startsWith(`${TOKEN_PREFIX}.`);

/** { owner, jobId } for a token this server signed, else null. */
export function decodeRegionJobToken(token) {
	if (typeof token !== 'string' || token.length > 1024) return null;
	const parts = token.split('.');
	if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) return null;
	try {
		const expected = Buffer.from(sign(parts[1]), 'utf8');
		const actual = Buffer.from(parts[2], 'utf8');
		if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
		const obj = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
		if (typeof obj?.u !== 'string' || typeof obj?.j !== 'string') return null;
		return { owner: obj.u, jobId: obj.j };
	} catch {
		return null;
	}
}

function ownerSegment(owner) {
	return String(owner || 'platform').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 128) || 'user';
}

const prefixOf = (owner, jobId) => `forge/region-edit/${ownerSegment(owner)}/${jobId}/`;
const stateKey = (owner, jobId) => `${prefixOf(owner, jobId)}state.json`;
export const chargeKeyFor = (jobId) => `tool:region:${jobId}`;

// ── inputs ──────────────────────────────────────────────────────────────────

/** Fetch a public GLB through the pinned SSRF guard, refusing anything that is not one. */
export async function fetchGlbBytes(url) {
	let resp;
	try {
		resp = await fetchSafePublicUrlPinned(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }, { maxBytes: MAX_SOURCE_GLB_BYTES });
	} catch (err) {
		if (err instanceof MaxBytesExceededError) {
			throw new RegionEditError(`The model is larger than ${MAX_SOURCE_GLB_BYTES / 1048576} MB.`, { code: 'source_too_large', status: 413 });
		}
		throw new RegionEditError(`The model could not be downloaded: ${err.message}`, { code: 'fetch_failed', status: 502 });
	}
	if (!resp.ok) {
		throw new RegionEditError(`The model's address answered ${resp.status}.`, { code: 'fetch_failed', status: resp.status === 404 ? 404 : 502 });
	}
	const bytes = Buffer.from(await resp.arrayBuffer());
	if (bytes.length < 12 || bytes.toString('latin1', 0, 4) !== 'glTF') {
		throw new RegionEditError('That address does not hold a binary glTF (.glb) model.', { code: 'unsupported_media_type', status: 415 });
	}
	return bytes;
}

function totalFaces(doc) {
	let n = 0;
	for (const mesh of doc.getRoot().listMeshes()) {
		for (const prim of mesh.listPrimitives()) {
			if (prim.getMode() !== 4) continue;
			const idx = prim.getIndices();
			n += Math.floor((idx ? idx.getCount() : prim.getAttribute('POSITION')?.getCount() || 0) / 3);
		}
	}
	return n;
}

/**
 * Resolve what the caller picked against the model itself, so a bad pick is a
 * 400 now rather than a failed job later. Exactly one of face_ids, part_name
 * or bbox. Returns { selection, faces, how }.
 */
export async function resolveRegionInput(glbBytes, { faceIds, partName, bbox }) {
	const given = [faceIds !== undefined, partName !== undefined, bbox !== undefined].filter(Boolean).length;
	if (given !== 1) throw new RegionEditError('Name the region one way: face_ids, part_name or bbox.', { code: 'invalid_region' });
	const doc = await readGlb(glbBytes);
	let selection;
	let how;
	if (faceIds !== undefined) {
		selection = normalizeSelection(faceIds);
		how = { kind: 'faces' };
	} else if (partName !== undefined) {
		selection = selectionFromPartName(doc, partName);
		how = { kind: 'part', part_name: String(partName).trim().slice(0, 64) };
	} else {
		selection = selectionFromBox(doc, bbox);
		how = { kind: 'bbox', bbox };
	}
	// Validates every node, primitive and face index against this model.
	regionViews(doc, selection);
	const faces = selectionFaceCount(selection);
	if (faces >= totalFaces(doc)) {
		throw new RegionEditError('That selection is the whole model. Select one part to rebuild, or generate a new model instead.', {
			code: 'whole_model',
		});
	}
	return { selection, faces, how };
}

export function cleanInstruction(raw) {
	const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
	if (text.length < 3) throw new RegionEditError('Describe the change in a few words, for example "make the handle a curved wooden grip".', { code: 'missing_instruction' });
	if (text.length > INSTRUCTION_MAX) throw new RegionEditError(`Keep the change under ${INSTRUCTION_MAX} characters.`, { code: 'instruction_too_long' });
	return text;
}

// The caller's version history, kept only when it is a well-formed chain of
// http(s) models, as forge-iterate.js does; otherwise a fresh one from this model.
function resolveLineage(raw, glbUrl, prompt) {
	const fresh = seedLineage({ glbUrl, prompt: prompt || null });
	if (!Array.isArray(raw) || raw.length === 0) return fresh;
	const rows = raw.slice(0, 200).map((v, i) => ({
		index: Number.isInteger(v?.index) ? v.index : i,
		parentIndex: v?.parentIndex ?? (i > 0 ? i - 1 : null),
		glbUrl: typeof v?.glbUrl === 'string' ? v.glbUrl.slice(0, 2048) : null,
		viewerUrl: typeof v?.viewerUrl === 'string' ? v.viewerUrl.slice(0, 2048) : null,
		prompt: typeof v?.prompt === 'string' ? v.prompt.slice(0, 1000) : null,
		instruction: typeof v?.instruction === 'string' ? v.instruction.slice(0, 1000) : null,
		refKind: typeof v?.refKind === 'string' ? v.refKind.slice(0, 32) : i === 0 ? 'origin' : 'text',
		...(v?.inputs && typeof v.inputs === 'object' ? { inputs: v.inputs } : {}),
	}));
	const ok = buildLineageChain(rows).ok && rows.every((v) => /^https?:\/\//i.test(v.glbUrl || ''));
	return ok ? rows : fresh;
}

function safeInputs(v) {
	try {
		const s = JSON.stringify(v);
		return s.length <= 4000 ? JSON.parse(s) : null;
	} catch {
		return null;
	}
}

// ── create ──────────────────────────────────────────────────────────────────

/**
 * Record a new job and return its token. The caller has already resolved the
 * region (resolveRegionInput) and charged what it charges.
 */
/**
 * Who draws the new part for this caller, decided when the job starts.
 *   grok-byok      the caller saved their own Grok key: it pays for the call
 *   grok           an admin, on the platform key (in-house testing only)
 *   text-to-image  everyone else: the keyless ladder, never the platform key
 * The key itself is never written to the job's state; a BYOK job reads it
 * again when it draws.
 * @param {string|null} userId the signed-in caller, null for none
 * @returns {Promise<'grok-byok'|'grok'|'text-to-image'>}
 */
export async function chooseRegionDrawer(userId) {
	if (!userId) return 'text-to-image';
	if (await loadOwnerGrokKey(userId)) return 'grok-byok';
	if (xaiImageConfigured()) {
		const [user] = await sql`select id, wallet_address, is_admin from users where id = ${userId}`;
		if (await isAdminUser(user)) return 'grok';
	}
	return 'text-to-image';
}

export async function createRegionJob({ owner, glbUrl, selection, faces, how, instruction, parentLineage, parentIndex, parentPrompt, drawer = 'text-to-image' }) {
	const jobId = randomUUID();
	const lineage = resolveLineage(
		Array.isArray(parentLineage) ? parentLineage.map((v) => ({ ...v, inputs: v?.inputs ? safeInputs(v.inputs) : undefined })) : null,
		glbUrl,
		parentPrompt,
	);
	let parent = lineage.length - 1;
	if (Number.isInteger(parentIndex)) {
		try {
			parent = branchFrom(lineage, parentIndex);
		} catch {
			parent = lineage.length - 1;
		}
	}
	// The edit applies to the version it starts from, when that version is the
	// model sent; a mismatch means the page's history is stale, so start fresh.
	const base = lineage[parent]?.glbUrl === glbUrl ? { lineage, parent } : { lineage: seedLineage({ glbUrl, prompt: parentPrompt || null }), parent: 0 };
	const now = Date.now();
	const state = {
		v: STATE_VERSION,
		owner,
		drawer,
		job_id: jobId,
		created_at: now,
		updated_at: now,
		status: 'queued',
		stage: 'reference',
		glb_url: glbUrl,
		instruction,
		selection: serializeSelection(selection),
		how,
		replaced_faces: faces,
		parent_prompt: base.lineage[base.parent]?.prompt || parentPrompt || null,
		lineage: base.lineage,
		parent_index: base.parent,
		crops: [],
		reference_url: null,
		reference_source: null,
		forge_job_id: null,
		forge_status: null,
		forge_backend: null,
		creation_id: null,
		part_glb_url: null,
		wait_until: 0,
		working_until: 0,
		result: null,
		error: null,
	};
	const etag = await writeJsonObject(stateKey(owner, jobId), state, { ifNoneMatch: true });
	if (!etag) throw new RegionEditError('The job could not be recorded. Try again.', { code: 'state_conflict', status: 503 });
	return { token: encodeRegionJobToken({ owner, jobId }), jobId, state };
}

// ── steps ───────────────────────────────────────────────────────────────────

function partLabel(state) {
	return state.how?.kind === 'part' && state.how.part_name ? state.how.part_name.replace(/[_-]+/g, ' ') : 'part';
}

function referencePrompt(state) {
	return (
		`Redraw only the ${partLabel(state)} shown here with this change: ${state.instruction}. ` +
		'Show that one part alone, whole and isolated on a plain white background, at the same scale and from the same viewpoint as the first image, with no other objects.'
	);
}

function ladderPrompt(state) {
	return `${state.instruction}, a single ${partLabel(state)} on its own, whole object, centered, plain white background, front view, even studio lighting`;
}

// The Grok credential for this job's drawing, or null to draw from the words.
async function grokFor(state, ctx) {
	if (state.drawer === 'grok-byok') {
		const apiKey = await loadOwnerGrokKey(state.owner);
		if (apiKey) return { apiKey };
		ctx.notes.push('Your saved Grok key is no longer on your account, so the part was drawn from your words.');
		return null;
	}
	if (state.drawer === 'grok' && xaiImageConfigured()) return {};
	return null;
}

async function stepReference(state, ctx) {
	const grok = await grokFor(state, ctx);
	if (grok) {
		const source = await fetchGlbBytes(state.glb_url);
		const selection = normalizeSelection(state.selection);
		const region = await regionGlb(source, selection);
		const views = regionViews(await readGlb(source), selection);
		const crops = [];
		for (const view of views) {
			const png = await renderGlbToPng({
				glbBytes: region,
				width: 768,
				height: 768,
				background: '#ffffff',
				pose: 'bind',
				yaw: view.azimuth,
				pitch: view.elevation,
				fov: 30,
			});
			crops.push(await persistImageBytes(png));
		}
		try {
			const drawn = await editXaiImage(referencePrompt(state), crops, {
				...grok,
				track: { tool: 'forge-region-edit', userId: state.owner },
			});
			const url = await persistImageBytes(drawn.bytes, { generated: true });
			return { ...state, crops, reference_url: url, reference_source: grok.apiKey ? 'grok-byok' : 'grok', stage: 'generating', status: 'running' };
		} catch (err) {
			// Moderation is an answer about the request itself: no other drawer
			// should be asked to draw it.
			if (err?.kind === 'refused') {
				throw new RegionEditError('Grok declined to draw that change. Describe it differently and try again.', { code: 'refused', status: 422 });
			}
			ctx.notes.push(`Grok could not draw the part (${err?.kind || 'error'}), so it was drawn from your words instead.`);
			const drawn = await textToImage(ladderPrompt(state), { aspectRatio: '1:1' });
			return { ...state, crops, reference_url: drawn.imageUrl, reference_source: drawn.model || 'text-to-image', stage: 'generating', status: 'running' };
		}
	}
	const drawn = await textToImage(ladderPrompt(state), { aspectRatio: '1:1' });
	return { ...state, reference_url: drawn.imageUrl, reference_source: drawn.model || 'text-to-image', stage: 'generating', status: 'running' };
}

async function forgeFetch(url, init, timeoutMs) {
	try {
		return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
	} catch (err) {
		if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return null;
		throw new RegionEditError(`The 3D generator is unreachable: ${err?.message || err}`, { code: 'provider_error', status: 502 });
	}
}

async function stepGenerating(state, ctx) {
	const now = ctx.now();
	if (!state.forge_job_id) {
		const res = await forgeFetch(
			`${ctx.base}/api/forge`,
			{
				method: 'POST',
				headers: { 'content-type': 'application/json', 'idempotency-key': `region:${state.job_id}`, ...ctx.forgeHeaders },
				body: JSON.stringify({ image_urls: [state.reference_url], prompt: `${state.instruction} (a single ${partLabel(state)})`.slice(0, 1000) }),
			},
			SUBMIT_TIMEOUT_MS,
		);
		// The generator holds a busy submit open; the same idempotency key on
		// the next poll collects the job this one started, if it did.
		if (!res) return { ...state, wait_until: now + 10_000, forge_status: 'busy' };
		const data = await res.json().catch(() => ({}));
		if (res.status === 401) throw new RegionEditError('Sign in to edit a part of a model.', { code: 'sign_in_required', status: 401 });
		if (res.status === 429 || (res.status === 409 && data?.error === 'idempotency_in_progress')) {
			if (data?.error === 'subject_quota_exceeded' || data?.limit === 'daily' || data?.error === 'quota_exceeded') {
				throw new RegionEditError(data?.message || "You have used today's generations.", { code: 'quota_exceeded', status: 429 });
			}
			const wait = Math.min(600, Math.max(5, Number(data?.retry_after) || 20));
			return { ...state, wait_until: now + wait * 1000, forge_status: 'busy' };
		}
		if (res.status === 503) throw new RegionEditError(data?.message || '3D generation is not available on this deployment right now.', { code: 'not_configured', status: 503 });
		if (data?.status === 'done' && data?.glb_url) {
			return { ...state, forge_job_id: data.job_id || 'sync', forge_status: 'done', forge_backend: data.backend || null, creation_id: data.creation_id ?? null, part_glb_url: data.glb_url, stage: 'fitting', wait_until: 0 };
		}
		if (!res.ok || !data?.job_id) {
			throw new RegionEditError(data?.message || `The 3D generator answered ${res.status}.`, { code: data?.error || 'provider_error', status: 502 });
		}
		return { ...state, forge_job_id: data.job_id, forge_status: data.status || 'queued', forge_backend: data.backend || null, creation_id: data.creation_id ?? null, wait_until: 0 };
	}
	const res = await forgeFetch(
		`${ctx.base}/api/forge?job=${encodeURIComponent(state.forge_job_id)}`,
		{ headers: { accept: 'application/json', ...ctx.forgeHeaders } },
		POLL_TIMEOUT_MS,
	);
	if (!res) return state;
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		if (res.status >= 500 || res.status === 429) return { ...state, wait_until: now + 5_000 };
		throw new RegionEditError(data?.message || `The 3D generator could not report the part (${res.status}).`, { code: 'provider_error', status: 502 });
	}
	if (data.status === 'failed') {
		throw new RegionEditError(`The 3D generator could not build the part: ${data.error || 'no reason given'}.`, { code: 'generation_failed', status: 502 });
	}
	if (data.status === 'done' && data.glb_url) {
		return { ...state, forge_status: 'done', forge_backend: data.backend || state.forge_backend, creation_id: data.creation_id ?? state.creation_id, part_glb_url: data.glb_url, stage: 'fitting' };
	}
	return { ...state, forge_status: data.status || state.forge_status, forge_progress: Number.isFinite(data.progress) ? data.progress : null };
}

async function stepFitting(state, ctx) {
	const [source, part] = await Promise.all([fetchGlbBytes(state.glb_url), fetchGlbBytes(state.part_glb_url)]);
	const out = await replaceRegion({ sourceBytes: source, partBytes: part, selection: normalizeSelection(state.selection) });
	const { validateBytes } = await import('gltf-validator');
	const report = await validateBytes(out.bytes);
	const numErrors = report?.issues?.numErrors ?? 0;
	if (numErrors > 0) {
		const first = report.issues.messages?.find((m) => m.severity === 0);
		throw new RegionEditError(`The edited model failed glTF validation (${first?.code || `${numErrors} errors`}).`, { code: 'invalid_output', status: 502 });
	}
	const key = `${prefixOf(state.owner, state.job_id)}edited.glb`;
	await putObject({ key, body: Buffer.from(out.bytes), contentType: 'model/gltf-binary', metadata: { source: 'forge-region-edit' } });
	const glbUrl = cdnUrl(key);
	const vUrl = viewerUrl(ctx.base, glbUrl);
	const next = appendVersion(state.lineage, {
		glbUrl,
		viewerUrl: vUrl,
		prompt: state.parent_prompt,
		instruction: state.instruction,
		refKind: 'region',
		parentIndex: state.parent_index,
	});
	next[next.length - 1] = {
		...next[next.length - 1],
		inputs: {
			mode: 'region',
			prompt: state.parent_prompt,
			instruction: state.instruction,
			parentPrompt: state.parent_prompt,
			seed: null,
			backend: state.forge_backend,
			creationId: state.creation_id,
			replacedFaces: out.replacedFaces,
			node: out.nodeName,
			partGlbUrl: state.part_glb_url,
			referenceUrl: state.reference_url,
		},
	};
	return {
		...state,
		status: 'done',
		stage: 'done',
		replaced_faces: out.replacedFaces,
		result: {
			glb_url: glbUrl,
			viewer_url: vUrl,
			node_name: out.nodeName,
			bytes: out.bytes.length,
			lineage: next,
			active_index: next.length - 1,
		},
	};
}

const STEPS = { reference: stepReference, generating: stepGenerating, fitting: stepFitting };

const HINTS = {
	reference: 'Nothing could draw the new part just now. Try again in a minute, or describe the change more plainly.',
	generating: 'The 3D generator did not finish the part. Try again; a simpler description or a bigger selection often helps.',
	fitting: 'The part was made but could not be fitted into the model. Try selecting a slightly larger region.',
	refused: 'Describe the change without anything a safety filter would refuse.',
	quota_exceeded: 'Your generation allowance is used up for now. It refills over time.',
	sign_in_required: 'Sign in again, then retry.',
};

function failState(state, err) {
	const code = err?.code || 'region_edit_failed';
	return {
		...state,
		status: 'failed',
		error: {
			code,
			stage: state.stage,
			message: String(err?.message || 'The edit failed.').slice(0, 500),
			hint: HINTS[code] || HINTS[state.stage] || 'Try again.',
		},
	};
}

// ── view ────────────────────────────────────────────────────────────────────

/** The public view of a job, as both the REST endpoint and generation_status show it. */
export function viewOf(token, state, now = Date.now()) {
	const at = STAGES.findIndex((s) => s.id === state.stage);
	const stages = STAGES.map((s, i) => ({
		id: s.id,
		label: s.label,
		state:
			state.status === 'done' || (at >= 0 && i < at)
				? 'done'
				: i === at
					? state.status === 'failed'
						? 'failed'
						: 'active'
					: 'pending',
	}));
	const waitS = state.wait_until > now ? Math.ceil((state.wait_until - now) / 1000) : 0;
	return {
		job_id: token,
		status: state.status,
		stage: state.stage,
		stages,
		instruction: state.instruction,
		region: { ...state.how, faces: state.replaced_faces },
		crops: state.crops || [],
		reference_url: state.reference_url,
		reference_source: state.reference_source,
		forge: state.forge_job_id ? { job_id: state.forge_job_id, status: state.forge_status, progress: state.forge_progress ?? null } : null,
		notes: state.notes || [],
		retry_after: waitS || null,
		poll_after: state.status === 'done' || state.status === 'failed' ? null : Math.max(2, waitS || (state.stage === 'generating' ? 4 : 2)),
		result: state.result,
		error: state.error,
		created_at: new Date(state.created_at).toISOString(),
		updated_at: new Date(state.updated_at).toISOString(),
	};
}

// ── advance ─────────────────────────────────────────────────────────────────

/**
 * Read a job and, when nobody else is working on it and nothing asks it to
 * wait, run its next step. Always answers the job's current view.
 *
 * @param {string} token
 * @param {{ owner: string, base: string, forgeHeaders: object, now?: () => number }} ctx
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function advanceRegionJob(token, { owner, base, forgeHeaders, now = Date.now }) {
	const job = decodeRegionJobToken(token);
	if (!job) return { status: 400, body: { error: 'invalid_job', message: 'That job id is not one this server issued.' } };
	if (job.owner !== owner) return { status: 404, body: { error: 'unknown_job', message: 'No region edit with that id belongs to you.' } };
	const key = stateKey(job.owner, job.jobId);
	const read = await readJsonObject(key);
	if (!read) return { status: 404, body: { error: 'unknown_job', message: 'No region edit with that id exists.' } };
	let state = read.data;
	const t = now();
	const idle = state.status !== 'done' && state.status !== 'failed' && !(state.working_until > t) && !(state.wait_until > t);
	if (!idle) return { status: 200, body: viewOf(token, state, t) };

	if (t - state.created_at > JOB_DEADLINE_MS) {
		state = failState(state, new RegionEditError('The edit took longer than 30 minutes and was stopped.', { code: 'timeout' }));
		const etag = await writeJsonObject(key, { ...state, updated_at: t }, { ifMatch: read.etag });
		if (etag) await refundFailedGeneration(chargeKeyFor(job.jobId), state.error.message);
		return { status: 200, body: viewOf(token, etag ? state : (await readJsonObject(key))?.data || state, t) };
	}

	const leased = { ...state, status: 'running', working_until: t + (LEASE_MS[state.stage] || 60_000) };
	const leaseTag = await writeJsonObject(key, leased, { ifMatch: read.etag });
	if (!leaseTag) {
		const again = await readJsonObject(key);
		return { status: 200, body: viewOf(token, again?.data || state, t) };
	}

	const ctx = { base, forgeHeaders: forgeHeaders || {}, now, notes: [] };
	let next;
	try {
		next = await STEPS[state.stage](leased, ctx);
	} catch (err) {
		if (!(err instanceof RegionEditError)) console.error('[forge-region-edit] step failed', state.stage, err);
		next = failState(leased, err);
	}
	next = { ...next, working_until: 0, updated_at: now(), notes: [...(state.notes || []), ...ctx.notes].slice(-5) };
	const saved = await writeJsonObject(key, next, { ifMatch: leaseTag });
	if (!saved) {
		const again = await readJsonObject(key);
		return { status: 200, body: viewOf(token, again?.data || next, now()) };
	}
	if (next.status === 'failed') await refundFailedGeneration(chargeKeyFor(job.jobId), next.error.message);
	return { status: 200, body: viewOf(token, next, now()) };
}
