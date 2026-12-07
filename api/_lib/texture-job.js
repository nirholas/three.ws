// What every texture worker job carries between submit and poll, and the check
// its finished result passes before anyone is handed it.
//
// Two surfaces start texture jobs on workers/texture (and workers/texture-
// ultratex, same contract): the Magic Brush gateway (api/studio/retexture-
// region.js, region edits from the editor) and the MCP studio tools
// retexture_model and retexture_region (api/_mcp3d/tools/studio.js). Both hand
// the caller the gcp provider's packed job handle. This module adds to that
// handle what the poll needs to judge the result:
//
//   src   the source mesh URL, downloaded again to compare against,
//   size  the texture size that was requested,
//   t0    when the job was submitted (ms), so a verified result can record how
//         long the worker really took (api/_lib/texture-timing.js).
//
// The gcp provider ignores fields it does not know, so the handle still polls.
// The fields are unsigned on the Magic Brush path; a caller who edits them only
// changes what their own result is compared with, and the source is fetched
// through the same SSRF guard as on submit. The MCP path wraps the handle in a
// signed job token as well.

import { fetchSafePublicUrlPinned } from './ssrf-guard.js';
import { checkTextureResult } from './texture-result-checks.js';

// The texture modes of api/_providers/gcp.js and what the result check calls
// them: a region edit must keep topology and UVs exactly, a full retexture may
// unwrap new UVs but keeps every triangle.
const CHECK_MODE = Object.freeze({ retex: 'full', retex_ultratex: 'full', retex_region: 'region' });

export function isTextureMode(mode) {
	return Object.prototype.hasOwnProperty.call(CHECK_MODE, mode);
}

// Matches the worker's own 128 MB input ceiling (workers/texture/main.py
// fetch_remote_bytes).
const MAX_CHECK_BYTES = 128 * 1024 * 1024;
const CHECK_FETCH_TIMEOUT_MS = 30_000;

function unpack(token) {
	try {
		const job = JSON.parse(Buffer.from(String(token), 'base64url').toString('utf8'));
		return job && typeof job === 'object' ? job : null;
	} catch {
		return null;
	}
}

/** The gcp packed job handle with the check context added. */
export function withTextureCheck(extJobId, { src, size, t0 = Date.now() }) {
	const job = unpack(extJobId);
	if (!job || !isTextureMode(job.mode)) throw new Error('not a gcp texture job handle');
	return Buffer.from(JSON.stringify({ ...job, src, size, t0 }), 'utf8').toString('base64url');
}

/**
 * The check context a handle carries, or null when it carries none (a handle
 * minted before this existed, or not a texture job at all).
 * @returns {{ mode: string, checkMode: 'full'|'region', src: string, size: number, t0: number|null }|null}
 */
export function textureCheckContext(token) {
	const job = unpack(token);
	if (!job || !isTextureMode(job.mode)) return null;
	if (typeof job.src !== 'string' || !Number.isInteger(job.size)) return null;
	return {
		mode: job.mode,
		checkMode: CHECK_MODE[job.mode],
		src: job.src,
		size: job.size,
		t0: Number.isFinite(job.t0) ? job.t0 : null,
	};
}

async function fetchModel(url) {
	const resp = await fetchSafePublicUrlPinned(
		url,
		{ signal: AbortSignal.timeout(CHECK_FETCH_TIMEOUT_MS) },
		{ maxBytes: MAX_CHECK_BYTES },
	);
	if (!resp.ok) throw new Error(`download returned ${resp.status}`);
	return new Uint8Array(await resp.arrayBuffer());
}

/**
 * Downloads the source and the result and runs checkTextureResult.
 * Returns null when the result may be handed over, or the failed status body:
 * { status: 'failed', error, checks }. `unchanged` is the sentence that tells
 * the caller what they still have and how to retry, appended to every failure.
 */
export async function verifyTextureResult(ctx, resultUrl, { unchanged }) {
	if (!ctx) {
		return { status: 'failed', error: `This result cannot be checked, so it was not used. ${unchanged}`, checks: [] };
	}
	let source;
	let result;
	try {
		[source, result] = await Promise.all([fetchModel(ctx.src), fetchModel(resultUrl)]);
	} catch (err) {
		return {
			status: 'failed',
			error: `The texture finished but could not be downloaded to check it (${err.message}). ${unchanged}`,
			checks: [],
		};
	}
	let verdict;
	try {
		verdict = await checkTextureResult({ source, result, mode: ctx.checkMode, textureSize: ctx.size });
	} catch (err) {
		return { status: 'failed', error: `The texture result could not be checked (${err.message}). ${unchanged}`, checks: [] };
	}
	if (verdict.ok) return null;
	return {
		status: 'failed',
		error: `${verdict.failures.map((f) => f.message).join(' ')} ${unchanged}`,
		checks: verdict.failures,
	};
}
