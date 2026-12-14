/**
 * /api/reality-capture: scanner point clouds to a streamable COPC file and a floor plan.
 *
 *   POST /api/reality-capture
 *     { action: "upload-session", filename, size }
 *         -> { upload_url, gs_uri }       resumable GCS upload; the browser PUTs the scan in chunks
 *     { action: "ingest", source, in_srs?, out_srs?, denoise?, voxel? }
 *         -> { copc_url, gs_uri, num_points, bounds, srs, bytes, seconds }
 *     { action: "extract", source, up?, pixel_m? }
 *         -> { up_axis, floor, ceiling, wall_planes, raster, floor_footprint }
 *
 * `source` is a public https URL or a gs:// URI returned by upload-session. All
 * work runs in workers/pointcloud-ingest (PDAL and Open3D on CPU Cloud Run),
 * reached with GCP_POINTCLOUD_INGEST_URL and the shared GCP_RECONSTRUCTION_KEY.
 * Needs an account and shares the per-account generation budget. Unconfigured
 * deployments answer 503 and the page keeps the viewer and sample scans working.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { requireCreator } from './_lib/creator-account.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';

const WORKER_TIMEOUT_MS = { 'upload-session': 30_000, ingest: 15 * 60_000, extract: 10 * 60_000 };
const GS_RE = /^gs:\/\/[a-z0-9][a-z0-9._-]{2,62}\/pointclouds\/[A-Za-z0-9._\/-]{1,512}$/;

const num = (v, lo, hi, dflt) => {
	const n = Number(v);
	return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

function workerConfig() {
	const base = String(process.env.GCP_POINTCLOUD_INGEST_URL || '').trim().replace(/\/+$/, '');
	const key = String(process.env.GCP_RECONSTRUCTION_KEY || '').trim();
	return base && key ? { base, key } : null;
}

async function callWorker(cfg, path, payload, timeoutMs) {
	const r = await fetch(`${cfg.base}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
		body: JSON.stringify(payload),
		signal: AbortSignal.timeout(timeoutMs),
	});
	const text = await r.text();
	let body;
	try {
		body = JSON.parse(text);
	} catch {
		body = { error: 'worker_error', message: 'The point cloud worker returned an unreadable response.' };
	}
	return { status: r.status, body };
}

async function resolveSource(raw) {
	const source = typeof raw === 'string' ? raw.trim() : '';
	if (!source) return { error: 'missing_source', message: 'Pass source: a public https URL or the gs:// URI from upload-session.' };
	if (source.startsWith('gs://')) {
		return GS_RE.test(source) ? { source } : { error: 'invalid_source', message: 'gs:// sources must be files uploaded through upload-session.' };
	}
	try {
		return { source: await assertPublicHttpsUrl(source) };
	} catch (err) {
		return { error: 'invalid_source', message: err instanceof SsrfError ? `source rejected: ${err.message}` : 'source must be a public https URL.' };
	}
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;

	const who = await requireCreator(req, res, { action: 'process a point cloud' });
	if (!who) return;
	const rateKey = who.user ? `user:${who.user.id}` : clientIp(req);
	const rl = await limits.mcp3dGenerate(rateKey);
	if (!rl.success) return rateLimited(res, rl, 'Point cloud limit reached. Try again shortly.', { limit: 'tool_hourly' });
	// Charged only once the limiter admitted the request; handed back when it is
	// turned away or fails before doing work, and when its job fails later.
	refundUnlessServed(res, () => limits.mcp3dGenerateRefund(rateKey));

	const body = await readJson(req, 8_000).catch(() => null);
	const action = body?.action;
	if (typeof action !== 'string' || !Object.hasOwn(WORKER_TIMEOUT_MS, action)) {
		return json(res, 400, { error: 'invalid_action', message: 'action must be upload-session, ingest or extract.' });
	}

	const cfg = workerConfig();
	if (!cfg) {
		return json(res, 503, {
			error: 'unconfigured',
			message: 'Point cloud processing is offline on this deployment. You can still open a COPC or PLY file from your computer or a URL in the viewer.',
			hint: 'Set GCP_POINTCLOUD_INGEST_URL to the workers/pointcloud-ingest Cloud Run URL (GCP_RECONSTRUCTION_KEY is shared).',
		});
	}

	let payload;
	if (action === 'upload-session') {
		const filename = String(body.filename || '').slice(0, 200);
		const size = Math.floor(Number(body.size));
		if (!filename || !Number.isFinite(size) || size <= 0) {
			return json(res, 400, { error: 'invalid_upload', message: 'Pass filename and size (bytes) of the scan.' });
		}
		payload = { filename, size, origin: String(req.headers.origin || '').slice(0, 200) };
	} else {
		const src = await resolveSource(body.source);
		if (src.error) return json(res, 400, src);
		if (action === 'ingest') {
			payload = {
				source: src.source,
				in_srs: typeof body.in_srs === 'string' ? body.in_srs.slice(0, 100) : undefined,
				out_srs: typeof body.out_srs === 'string' ? body.out_srs.slice(0, 100) : undefined,
				denoise: body.denoise !== false,
				voxel: num(body.voxel, 0, 5, 0),
			};
		} else {
			payload = {
				source: src.source,
				up: ['auto', 'x', 'y', 'z'].includes(body.up) ? body.up : 'auto',
				pixel_m: num(body.pixel_m, 0.01, 0.2, 0.02),
			};
		}
	}

	try {
		const r = await callWorker(cfg, `/${action}`, payload, WORKER_TIMEOUT_MS[action]);
		return json(res, r.status, r.body);
	} catch (err) {
		const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
		return json(res, timeout ? 504 : 502, {
			error: timeout ? 'worker_timeout' : 'worker_unreachable',
			message: timeout ? 'The scan took too long to process. Crop it to one floor or raise pixel_m, then try again.' : 'The point cloud worker could not be reached. Try again in a minute.',
		});
	}
});
