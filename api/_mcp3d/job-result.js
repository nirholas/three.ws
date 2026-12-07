// What generation_status on /api/mcp-3d hands an agent about a job: for a
// finished model, the GLB link, a viewer link anyone can open, the format, the
// file size and the engine that made it; for a job still running, when to look
// again; for a handle no backend recognizes, that it is unknown rather than a
// failed generation.

import { env } from '../_lib/env.js';
import { decodeJobToken } from '../_lib/forge-job-token.js';
import { fetchSafePublicUrlPinned } from '../_lib/ssrf-guard.js';

// The engine ids generation jobs present under (tools/studio.js ENGINES). The
// platform reconstruction lanes all present as the one image engine.
const GCP_MODE_ENGINE = Object.freeze({
	reconstruct: 'three-image',
	trellis: 'three-image',
	trellis2: 'three-image',
	pixal3d: 'three-image',
	triposplat: 'three-image',
	modly: 'three-image',
	modly_hunyuan: 'three-image',
	hunyuan: 'three-detail',
});

const BYOK_PROVIDER_ENGINE = Object.freeze({
	meshy: 'three-geometry',
	tripo: 'three-geometry-pro',
	rodin: 'three-sculpt',
	stability: 'three-instant',
});

function gcpMode(handle) {
	if (typeof handle !== 'string' || !handle) return null;
	try {
		const payload = JSON.parse(Buffer.from(handle, 'base64url').toString('utf8'));
		return typeof payload?.mode === 'string' ? payload.mode : null;
	} catch {
		return null;
	}
}

// The engine behind a job id, and for a mesh operation (remesh, stylize, rig,
// segment, texture) the operation instead: those run on the studio's own
// workers, not a generation engine.
export function jobEngine(jobId) {
	const token = decodeJobToken(jobId);
	if (token) {
		if (BYOK_PROVIDER_ENGINE[token.provider]) return { engine: BYOK_PROVIDER_ENGINE[token.provider], operation: null };
		const mode = gcpMode(token.taskId);
		if (mode && !GCP_MODE_ENGINE[mode]) return { engine: null, operation: mode };
		return { engine: GCP_MODE_ENGINE[mode] || 'three-image', operation: null };
	}
	const mode = gcpMode(jobId);
	if (mode && !GCP_MODE_ENGINE[mode]) return { engine: null, operation: mode };
	// A gcp generation mode, or a bare Replicate prediction id (image path).
	return { engine: GCP_MODE_ENGINE[mode] || 'three-image', operation: null };
}

export function viewerUrlFor(glbUrl) {
	return `${env.APP_ORIGIN || 'https://three.ws'}/viewer?src=${encodeURIComponent(glbUrl)}`;
}

const SIZE_PROBE_TIMEOUT_MS = 4_000;

// The GLB's size from a HEAD request, or null when the host does not say or
// does not answer in time. Routed through the pinned SSRF guard: the URL came
// back from a provider, and a status call must never reach a private address.
export async function glbSizeBytes(url) {
	try {
		const res = await fetchSafePublicUrlPinned(
			url,
			{ method: 'HEAD', signal: AbortSignal.timeout(SIZE_PROBE_TIMEOUT_MS) },
			{ allowHttp: false },
		);
		if (!res.ok) return null;
		const n = Number(res.headers.get('content-length'));
		return Number.isFinite(n) && n > 0 ? n : null;
	} catch {
		return null;
	}
}

// The fields every finished GLB result carries.
export async function finishedModelFields(jobId, glbUrl) {
	const { engine, operation } = jobEngine(jobId);
	return {
		glb_url: glbUrl,
		viewer_url: viewerUrlFor(glbUrl),
		format: 'glb',
		size_bytes: await glbSizeBytes(glbUrl),
		engine,
		...(operation ? { operation } : {}),
	};
}

// A poll answer that means "no backend knows this handle", not "the model
// failed": a mistyped, truncated or foreign job id.
export function isUnknownJob(result) {
	if (!result || result.status !== 'failed') return false;
	if (result.code === 'gcp_task_missing') return true;
	return /^(malformed|missing) ext_job_id$/.test(String(result.error || ''));
}

// When to poll a running job again: a tenth of the expected run, inside 5-20 s.
export function nextPollSeconds(etaSeconds) {
	const eta = Number(etaSeconds);
	if (!Number.isFinite(eta) || eta <= 0) return 10;
	return Math.min(20, Math.max(5, Math.round(eta / 10)));
}
