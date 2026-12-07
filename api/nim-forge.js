// Isolated TRELLIS NIM demo API: talks DIRECTLY to a self-hosted Microsoft
// TRELLIS NIM (nvcr.io/nim/microsoft/trellis, large:image) at /v1/infer, which
// accepts real user images and returns the GLB synchronously as
// { artifacts:[{ base64 }] }. It shares no routing, state or env with the
// production /forge pipeline, so a demo call can never affect production
// (tests/api/nim-demo-isolation.test.js). The NIM URL and optional bearer live
// server-side; no answer, result or error names either one.
//
//   GET  /api/nim-forge             -> { configured, reachable, endpoint, detail }
//   POST /api/nim-forge { image }   -> { glb_base64, bytes, ms } (image to 3D)
//   POST /api/nim-forge { prompt }  -> { glb_base64, bytes, ms } (text to 3D)
//
// The page that used to sit on this API (/nim-forge) now redirects to /forge-nim,
// which uses /api/forge-nim. This route stays for API callers.
//
// The hosted NVIDIA preview rejects real images (only its 4 sample example_ids,
// verified live), so this only works against a self-hosted NIM. Point
// NIM_TRELLIS_URL at it.

import { wrap, cors, json, method, readJson, rateLimited } from './_lib/http.js';
import { withRetry, isRetryableError } from './_lib/resilience.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { requireCreator } from './_lib/creator-account.js';
import {
	isGlb,
	NIM_BUSY_STATUSES,
	DEFAULT_WAIT_SECONDS,
	retryAfterSeconds,
	formatWait,
	makeNimRedactor,
	upstreamDetail,
	isTimeout,
	unreachableReason,
} from './_lib/nim-demo.js';

// NIM_TRELLIS_URL only. MODEL_TRELLIS_URL points at our own Cloud Run TRELLIS
// worker (workers/model-trellis/), whose async `/infer` + `/tasks/{id}` API is
// not the NIM contract, so falling back to it reported the demo as configured
// and then 404'd every generation. Read per request so a changed env is seen.
function nimConfig() {
	return {
		url: (process.env.NIM_TRELLIS_URL || '').replace(/\/+$/, ''),
		key: process.env.NIM_TRELLIS_KEY || process.env.NVIDIA_API_KEY || '',
	};
}

// A self-host NIM reconstructs in roughly 15 to 45 s on an L4; give the
// synchronous call generous headroom under the function's max duration.
const INFER_TIMEOUT_MS = 110_000;
const READY_TIMEOUT_MS = 5_000;
const PROMPT_MIN = 3;
const PROMPT_MAX = 1000;
const RECOVERY =
	'This route talks to a single self-hosted NIM. Generate at /forge instead, which runs the full provider ladder.';

// TRELLIS accepts 10 to 50 sampling steps. A self-hosted NIM serves the full window
// (unlike the hosted preview, which only completes at the low end), so the tiers
// scale real fidelity here.
function stepsForTier(tier) {
	switch (tier) {
		case 'high':
			return 50;
		case 'standard':
			return 25;
		case 'draft':
		default:
			return 15;
	}
}

// Normalize every GLB artifact shape a TRELLIS NIM can return into raw bytes:
// { artifacts:[{base64}] } (documented), { data }, a bare base64 string, a CDN
// { url } (fetched here), an object with numeric-string keys, or raw model bytes
// when the gateway ignores Accept.
// Bytes that are not a glTF binary never leave as a result.
function checkedGlb(buf) {
	if (isGlb(buf)) return buf;
	throw Object.assign(new Error('The NIM answered, but what it returned is not a GLB model.'), {
		status: 502,
		code: 'nim_bad_artifact',
	});
}

// The operator's NIM is trusted to point at its own artifact URL (it may be an
// internal address), but the response is still bounded by the same timeout and
// checked as a GLB.
async function extractGlb(res) {
	const ct = (res.headers.get('content-type') || '').toLowerCase();
	if (ct.includes('json')) {
		const data = await res.json().catch(() => null);
		const a0 = data?.artifacts?.[0];
		if (typeof a0 === 'string' && a0 && !a0.startsWith('http')) return checkedGlb(Buffer.from(a0, 'base64'));
		const inline = a0?.base64 ?? a0?.data ?? (typeof data?.output === 'string' ? data.output : null);
		if (typeof inline === 'string' && inline && !inline.startsWith('http')) return checkedGlb(Buffer.from(inline, 'base64'));
		const url = a0?.url ?? (typeof inline === 'string' && inline.startsWith('http') ? inline : null);
		if (url) {
			const r = await fetch(url, { signal: AbortSignal.timeout(INFER_TIMEOUT_MS) });
			if (r.ok) return checkedGlb(Buffer.from(await r.arrayBuffer()));
			throw Object.assign(new Error(`The NIM's artifact link answered ${r.status}.`), { status: 502, code: 'nim_no_glb' });
		}
		const arts = data?.artifacts;
		if (arts && typeof arts === 'object' && !Array.isArray(arts)) {
			const v = arts['0'] ?? Object.values(arts)[0];
			const b64 = v?.base64 ?? (typeof v === 'string' && !v.startsWith('http') ? v : null);
			if (b64) return checkedGlb(Buffer.from(b64, 'base64'));
		}
		throw Object.assign(new Error('The NIM answered without a GLB artifact in its response.'), {
			status: 502,
			code: 'nim_no_glb',
		});
	}
	if (ct.includes('gltf') || ct.includes('octet-stream') || ct.startsWith('model/') || ct.includes('binary')) {
		return checkedGlb(Buffer.from(await res.arrayBuffer()));
	}
	throw Object.assign(new Error('The NIM answered with something other than a model.'), {
		status: 502,
		code: 'nim_no_glb',
	});
}

// Whether the configured NIM answers its ready check, in plain words. Never
// names the address: the raw network error carries it, so only a fixed phrase
// for the error code is used.
async function readiness({ url, key }) {
	try {
		const r = await fetch(`${url}/v1/health/ready`, {
			headers: key ? { authorization: `Bearer ${key}` } : {},
			signal: AbortSignal.timeout(READY_TIMEOUT_MS),
		});
		if (r.ok) return { reachable: true, detail: null };
		return { reachable: false, detail: `The NIM is not ready yet (its ready check answered ${r.status}).` };
	} catch (err) {
		return {
			reachable: false,
			detail: isTimeout(err)
				? 'The NIM did not answer its ready check within 5 seconds.'
				: `The NIM is unreachable: ${unreachableReason(err)}.`,
		};
	}
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	const nim = nimConfig();

	// Status: configured says the deployment names a NIM; reachable says it
	// answered its ready check just now. Never reveals the URL or key.
	if (req.method === 'GET') {
		if (!nim.url) {
			return json(res, 200, {
				configured: false,
				reachable: false,
				endpoint: '/v1/infer',
				detail: 'No self-hosted TRELLIS NIM is configured on this deployment.',
			});
		}
		return json(res, 200, { configured: true, endpoint: '/v1/infer', ...(await readiness(nim)) });
	}
	if (!method(req, res, ['GET', 'POST'])) return;

	// Each call drives a real self-hosted GPU TRELLIS inference, so it needs an
	// account and is metered per account before touching the upstream. Mirrors the
	// sibling /api/forge-nim gate and limiter (limits.forgeNim, 30/hr).
	const who = await requireCreator(req, res, { action: 'make a 3D model' });
	if (!who) return;
	const rl = await limits.forgeNim(who.user ? `user:${who.user.id}` : clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	if (!nim.url) {
		return json(res, 503, {
			error: 'unconfigured',
			message:
				'Self-hosted TRELLIS NIM is not configured. Set NIM_TRELLIS_URL to your NIM base URL.',
		});
	}

	// Up to ~12 MB so a base64 image comfortably fits; the page downscales before
	// upload, so real payloads are far smaller.
	const body = await readJson(req, 12_000_000).catch(() => null);
	if (!body) return json(res, 400, { error: 'bad_request', message: 'JSON body required.' });

	const image = typeof body.image === 'string' ? body.image.trim() : '';
	const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
	const tier = typeof body.tier === 'string' ? body.tier : 'standard';
	const seed = Number.isInteger(body.seed) ? body.seed : 0;
	const steps = stepsForTier(tier);

	if (!image && !prompt) {
		return json(res, 400, { error: 'bad_request', message: 'Provide an image (data-uri) or a prompt.' });
	}
	if (!image && (prompt.length < PROMPT_MIN || prompt.length > PROMPT_MAX)) {
		return json(res, 400, {
			error: 'bad_prompt',
			message: `Describe the object in ${PROMPT_MIN} to ${PROMPT_MAX} characters.`,
		});
	}
	if (image && !/^data:image\/[a-z0-9.+-]+;base64,/i.test(image)) {
		return json(res, 400, { error: 'bad_image', message: 'image must be a base64 data-uri.' });
	}

	// slat_cfg_scale governs how strictly the structured-latent diffusion adheres
	// to the input. TRELLIS defaults to 3.0, which makes reconstructions look
	// smooth and cartoonish (the model invents toy-like detail). Raising it to 5.0
	// keeps the output faithful to the real texture/shape in the source photo.
	const SLAT_CFG = 5.0;
	const SS_CFG = 7.5;
	const payload = image
		? { mode: 'image', image, ss_sampling_steps: steps, slat_sampling_steps: steps, ss_cfg_scale: SS_CFG, slat_cfg_scale: SLAT_CFG, output_format: 'glb', seed }
		: { mode: 'text', prompt, ss_sampling_steps: steps, slat_sampling_steps: steps, ss_cfg_scale: SS_CFG, slat_cfg_scale: SLAT_CFG, output_format: 'glb', seed };

	const url = `${nim.url}/v1/infer`;
	const headers = { 'content-type': 'application/json', accept: 'application/json' };
	if (nim.key) headers.authorization = `Bearer ${nim.key}`;

	const t0 = Date.now();
	let upstream;
	try {
		// This route talks to ONE NIM by design (it is the self-host lane's own
		// page, and its contract is synchronous: caller waits, GLB comes back).
		// There is no sibling lane to fail over to without changing that contract,
		// so the recovery here is one bounded retry for a connection that never
		// opened, and an explicit pointer to the multi-lane /forge for the rest. A
		// timeout is not resent: that would hold the caller for another two minutes
		// on a NIM that just showed it cannot finish in time.
		upstream = await withRetry(
			() => fetch(url, {
				method: 'POST',
				headers,
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(INFER_TIMEOUT_MS),
			}),
			{ attempts: 2, label: 'nim-forge', shouldRetry: (err) => !isTimeout(err) && isRetryableError(err) },
		);
	} catch (err) {
		// The raw error is never echoed: Node puts the host, port and URL in it.
		if (isTimeout(err)) {
			res.setHeader('retry-after', String(DEFAULT_WAIT_SECONDS));
			return json(res, 504, {
				error: 'nim_timeout',
				retry_after: DEFAULT_WAIT_SECONDS,
				message: `The NIM did not finish within ${INFER_TIMEOUT_MS / 1000} seconds. Try again in ${formatWait(DEFAULT_WAIT_SECONDS)}.`,
				recovery: RECOVERY,
			});
		}
		return json(res, 502, {
			error: 'nim_unreachable',
			message: `Could not reach the NIM: ${unreachableReason(err)}.`,
			recovery: RECOVERY,
		});
	}

	if (!upstream.ok) {
		if (NIM_BUSY_STATUSES.has(upstream.status)) {
			const wait = retryAfterSeconds(upstream.headers.get('retry-after'));
			res.setHeader('retry-after', String(wait));
			return json(res, 503, {
				error: 'nim_busy',
				upstream_status: upstream.status,
				retry_after: wait,
				message: `The NIM is busy with other work right now. Try again in ${formatWait(wait)}.`,
				recovery: RECOVERY,
			});
		}
		if (upstream.status === 401 || upstream.status === 403) {
			return json(res, 502, {
				error: 'nim_auth',
				upstream_status: upstream.status,
				message: "The NIM refused this deployment's credential. The operator needs to check NIM_TRELLIS_KEY or the gateway in front of the NIM.",
				recovery: RECOVERY,
			});
		}
		const detail = await upstreamDetail(upstream, makeNimRedactor(nim));
		return json(res, 502, {
			error: 'nim_error',
			upstream_status: upstream.status,
			message: detail || `The NIM refused the request (${upstream.status}).`,
			recovery: RECOVERY,
		});
	}

	let glb;
	try {
		glb = await extractGlb(upstream);
	} catch (err) {
		return json(res, err.status || 502, { error: err.code || 'nim_no_glb', message: err.message, recovery: RECOVERY });
	}

	return json(res, 200, {
		glb_base64: glb.toString('base64'),
		bytes: glb.length,
		ms: Date.now() - t0,
		mode: image ? 'image_to_3d' : 'text_to_3d',
		steps,
	});
});

// Self-host reconstruction is synchronous and can run tens of seconds; give the
// function room beyond the default so a real generation completes inline.
export const config = { maxDuration: 300 };
