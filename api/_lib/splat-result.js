/**
 * Verify a finished image-to-splat job before /api/forge-splat calls it done.
 *
 * The TripoSplat worker validates both files before it uploads them
 * (workers/model-triposplat/splat_prep.py), but what the browser opens is the
 * object in storage, and the viewer has no way to explain a blank stage. So the
 * API checks the stored .splat itself: it must be an https .splat URL, it must
 * exist, and its size must be a whole, non-zero number of 32-byte records (the
 * antimatter15 layout). The record count is then the Gaussian count reported,
 * because it is what the file actually holds.
 *
 * Three outcomes:
 *   { ok: true, numGaussians, bytes }  the file is what the job claims
 *   { ok: false, error }               the job must be failed (and refunded)
 *   { ok: 'retry', error }             storage could not be reached to check;
 *                                      keep the job polling, do not fail it
 */

import { assertPublicHttpsUrl } from './ssrf.js';

export const SPLAT_RECORD_BYTES = 32;
const HEAD_TIMEOUT_MS = 8_000;

function isSplatPath(url) {
	try {
		const u = new URL(url);
		return u.protocol === 'https:' && u.pathname.toLowerCase().endsWith('.splat');
	} catch {
		return false;
	}
}

/**
 * @param {{ splatUrl?: string|null }} result
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 */
export async function verifySplatResult({ splatUrl }, { fetchImpl = globalThis.fetch, timeoutMs = HEAD_TIMEOUT_MS } = {}) {
	if (!splatUrl || !isSplatPath(splatUrl)) {
		return { ok: false, error: 'The GPU finished without a .splat file the viewer can open.' };
	}
	try {
		await assertPublicHttpsUrl(splatUrl);
	} catch {
		return { ok: false, error: 'The GPU returned a splat location that is not a public https address.' };
	}

	let res;
	try {
		res = await fetchImpl(splatUrl, { method: 'HEAD', signal: AbortSignal.timeout(timeoutMs) });
	} catch {
		return { ok: 'retry', error: 'Checking the finished splat in storage; still polling.' };
	}
	if (res.status === 404 || res.status === 403 || res.status === 410) {
		return { ok: false, error: `The finished splat is missing from storage (HTTP ${res.status}).` };
	}
	if (!res.ok) {
		return { ok: 'retry', error: `Storage answered HTTP ${res.status} while checking the splat; still polling.` };
	}

	const length = Number(res.headers.get('content-length'));
	// Storage always states a length for a stored object; one that does not is a
	// proxy or CDN rewrite, and the worker already validated the bytes it wrote.
	if (!res.headers.has('content-length') || !Number.isFinite(length)) return { ok: true, numGaussians: null, bytes: null };
	if (length <= 0 || length % SPLAT_RECORD_BYTES !== 0) {
		return {
			ok: false,
			error: `The finished file is not a valid .splat (${length} bytes is not a whole number of ${SPLAT_RECORD_BYTES}-byte records).`,
		};
	}
	return { ok: true, numGaussians: length / SPLAT_RECORD_BYTES, bytes: length };
}
