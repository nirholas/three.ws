// Hugging Face provider for avatar reconstruction.
//
// Calls HF Space Gradio /call/<api_name> endpoints for image-to-3D inference.
// Why "HF Spaces" instead of HF Inference Endpoints: image-to-3D model families
// (Hunyuan3D, TRELLIS, InstantMesh) need GPUs and aren't served on the
// serverless Inference API. Spaces give free GPU access — at the cost of
// queue waits and frequent cold-start / runtime failures.
//
// Failover: HF Spaces are unreliable (the headline Space goes down with
// "No @spaces.GPU function detected" or hits the queue, etc). We try a chain
// of Spaces in order and return the first GLB we get. Each Space has its own
// /call API name + payload builder so the chain can include different model
// families (Hunyuan3D, TRELLIS, etc).
//
// Submit is BLOCKING: Gradio queue state lives in the server-side event_id
// with no reconnect; once /call/<api>/<event_id> SSE is consumed, the result
// is gone. The reconstruct endpoint's maxDuration is 300s in the route table
// (vercel.json, read by server/index.mjs; the name is legacy) to absorb queue
// wait + processing.
//
// status() echoes the resultGlbUrl back from a packed extJobId so the
// regenerate-status poll loop materializes the avatar without re-hitting HF.
//
// Env:
//   HF_TOKEN                      — required; huggingface.co/settings/tokens
//                                   (read-only OK; public Spaces don't need write)
//   HF_RECONSTRUCT_SPACES         — comma-separated chain of Space slugs to try
//                                   in order. Format: "owner/name[:api_name]"
//                                   Default: a hand-curated chain of currently
//                                   working textured-GLB Spaces.
//   HF_RECONSTRUCT_SPACE          — legacy single-target alias; converted into
//                                   a 1-element chain if HF_RECONSTRUCT_SPACES
//                                   is unset.
//   HF_RECONSTRUCT_API_NAME       — legacy single-API alias.

import { randomUUID } from 'node:crypto';
import { fetchUpstream } from '../_lib/upstream-fetch.js';
import { foldSeed, HUNYUAN_SPACE_SEED_MAX } from '../_lib/forge-seed.js';
import { markLaneUnhealthy, HF_QUOTA_COOLDOWN_SECONDS } from '../_lib/forge-lane-health.js';
import { noteFreeQuotaReset, HF_QUOTA_RESET_KEY } from '../_lib/forge-capacity.js';
import { markProviderCooldown, clearProviderCooldown, providersInCooldown } from '../_lib/provider-health.js';

const HF_INFERENCE_TIMEOUT_MS = 280_000; // leave headroom for response framing
// Per-call deadlines. The SSE read is bounded by HF_INFERENCE_TIMEOUT_MS in
// consumeSseUntilComplete; its fetch deadline sits above that as a backstop
// (the signal covers the body read too, so it must not be shorter). The
// enqueue and the GLB download are single attempts: the outer Space chain and
// candidate loop already decide what to retry.
const HF_ENQUEUE_TIMEOUT_MS = 60_000;
const HF_SSE_TIMEOUT_MS = HF_INFERENCE_TIMEOUT_MS + 10_000;
const HF_GLB_DOWNLOAD_TIMEOUT_MS = 120_000;

// A reconstructed GLB is served from the Space's ephemeral gradio /tmp path,
// which is purged minutes (sometimes seconds) after the run. Every consumer of
// this provider — the forge image lane and the avatar reconstruct poll — fetches
// the result URL *later*, by which point the temp file can already be gone,
// surfacing as a client-side 404 in model-viewer's loader. So the instant the
// SSE completes (when the temp file is freshest) we pull the bytes and re-host
// them to durable object storage, returning that URL instead. This is fail-soft:
// a deployment without object storage configured keeps the raw Space URL exactly
// as before, so nothing regresses where there's nowhere durable to put it.
const REHOST_MAX_GLB_BYTES = 64 * 1024 * 1024; // 64 MB ceiling, matching reconstruct-finalize
const REHOST_MAX_ATTEMPTS = 3;
const REHOST_RETRY_BASE_MS = 350;

// Ordered failover chain. We try each entry in order until one returns a GLB.
// Each entry is { space, api, builder } where builder shapes the Gradio
// payload from the selfie photos. Add new Spaces as they come online; keep
// the most reliable / highest-quality at the top.
//
// Verified targets (2026-06, probed live against each Space's Gradio /info):
//   tencent/Hunyuan3D-2     — textured GLB via /generation_all (highest quality;
//                             flaky GPU/queue, recovers)
//   tencent/Hunyuan3D-2.1   — successor; same /generation_all shape
//   stabilityai/TripoSR     — fast feed-forward via /generate; takes
//                             [image, mc_resolution] and returns [OBJ, GLB].
//                             Reliable terminal fallback — keep it last so the
//                             chain always has a Space that actually returns a GLB.
//
// JeffreyXiang/TRELLIS was removed: the Space host now 404s (taken down), so
// listing it only burned a failover hop. Re-add a working TRELLIS Space here (or
// via HF_RECONSTRUCT_SPACES) if one comes back online.
//
// Re-probed live 2026-12-18 after 48 h of zero successful forges in production:
//   tencent/Hunyuan3D-2 /generation_all  — BROKEN on the Space: the texture step
//       raises "name 'texgen_worker' is not defined" after ~25 s of GPU, which
//       Gradio reports as `data: null` (it looked like a quota error).
//   tencent/Hunyuan3D-2 /shape_generation — WORKS: same 13 args, returns an
//       untextured mesh in ~13 s. It leads the chain until /generation_all is fixed.
//   tencent/Hunyuan3D-2.1 — asks ZeroGPU for 270 s, which only HF PRO accounts
//       may request; a free token fails instantly. Its /generation_all also takes
//       12 args (no caption), see buildersFor. Dropped from the default chain.
//   stabilityai/TripoSR — RUNTIME_ERROR. Kept last: it fails fast (enqueue 503)
//       and serves again the moment the Space is rebuilt.
//   tencent/Hunyuan3D-2mini-Turbo /shape_generation - WORKS (probed 2026-12-21):
//       same 13 args at 5 steps, an untextured mesh in ~5 s. It sits behind
//       Hunyuan3D-2 and asks for less GPU time, so it can still run when what is
//       left of the daily quota no longer covers the first Space.
//   trellis-community/TRELLIS — runs, but on Gradio 5 (/gradio_api/call) with
//       per-session state; not wired yet.
const HF_FAILOVER_CHAIN = [
	{ space: 'tencent/Hunyuan3D-2',             api: 'shape_generation', builder: 'hunyuan' },
	{ space: 'tencent/Hunyuan3D-2mini-Turbo',   api: 'shape_generation', builder: 'hunyuanTurbo' },
	{ space: 'stabilityai/TripoSR',             api: 'generate',         builder: 'triposr' },
];

function readEnv(name) {
	if (typeof process !== 'undefined' && process.env && process.env[name]) return process.env[name];
	return null;
}

function packExtJobId(payload) {
	return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}
function unpackExtJobId(extJobId) {
	try {
		return JSON.parse(Buffer.from(extJobId, 'base64url').toString('utf8'));
	} catch {
		return null;
	}
}

// Gradio 5 moved every API route under this prefix; Gradio 4 serves them at the root.
const GRADIO_5_PREFIX = '/gradio_api';

function spaceBaseUrl(slug) {
	// HF subdomain: lowercase, all non-alphanumeric chars → hyphens.
	// e.g. tencent/Hunyuan3D-2.1 → tencent-hunyuan3d-2-1.hf.space
	const host = slug.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
	return `https://${host}.hf.space`;
}

// Gradio file-component input. data: URIs and http(s) URLs both work; the
// Space's preprocessor will fetch URLs server-side.
function toFileData(imageUrl) {
	if (!imageUrl) return null;
	return {
		path: imageUrl,
		url: imageUrl,
		meta: { _type: 'gradio.FileData' },
	};
}

function withTimeout(promise, ms, message) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(message)), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Walk a Gradio output tree for the first GLB-looking file and return every
// address that file might be reachable at, in order of reliability. The Space
// returns outputs like:
//   [ { path: "/tmp/x.glb", url: "https://...hf.space/file=/tmp/x.glb", ... },
//     { ...white-mesh file...}, "Output text", {...stats...}, 1234 ]
// We want the *first* file: it's the textured mesh from /generation_all.
//
// Multiple candidates exist because a FileData's self-reported `url` is not
// trustworthy: Spaces behind HF's replica router stamp it with a stale proxy
// prefix (observed live on stabilityai/TripoSR: url ".../ca/file=/tmp/...glb"
// 404s while ".../file=/tmp/...glb" serves the same file). Building the URL
// from `path` with the canonical /file= route (Gradio ≤4) is the proven-good
// form, so it goes first; the reported url and the Gradio 5 /gradio_api/file=
// route follow as fallbacks.
function extractFirstGlbCandidates(data, spaceUrl, prefix = '') {
	const fromFileData = (node) => {
		const path = typeof node.path === 'string' && /\.glb($|\?)/i.test(node.path) ? node.path : null;
		const url = typeof node.url === 'string' && /\.glb($|\?)/i.test(node.url) ? node.url : null;
		if (!path && !url) return null;
		const candidates = [];
		if (path) {
			if (/^https?:\/\//i.test(path)) candidates.push(path);
			else {
				const rel = path.startsWith('/') ? path : `/${path}`;
				const routes = prefix ? [prefix, ''] : ['', GRADIO_5_PREFIX];
				candidates.push(...routes.map((route) => `${spaceUrl}${route}/file=${rel}`));
			}
		}
		if (url && /^https?:\/\//i.test(url)) candidates.push(url);
		return candidates.length ? candidates : null;
	};
	const visit = (node) => {
		if (!node) return null;
		if (typeof node === 'string') {
			if (/^https?:\/\/.+\.glb($|\?)/i.test(node)) return [node];
			return null;
		}
		if (Array.isArray(node)) {
			for (const child of node) {
				const found = visit(child);
				if (found) return found;
			}
			return null;
		}
		if (typeof node === 'object') {
			const direct = fromFileData(node);
			if (direct) return direct;
			for (const v of Object.values(node)) {
				const found = visit(v);
				if (found) return found;
			}
		}
		return null;
	};
	return visit(data);
}

// Build the 13-arg payload for tencent/Hunyuan3D-2 /generation_all.
//
// Parameters in order:
//   caption(str), image(file), mv_front, mv_back, mv_left, mv_right,
//   steps(int), guidance_scale(float), seed(int), octree_resolution(int),
//   check_box_rembg(bool), num_chunks(int), randomize_seed(bool)
//
// We default to the Space's own defaults so users get a baseline-quality
// result; selfie callers can override via params.steps / params.seed / etc.
function buildHunyuanPayload({ photos, params }) {
	const [frontal, left, right] = photos;
	// The Space's seed slider runs 0..1e7 (gradio_app.py MAX_SEED) and
	// randomize_seed defaults on, which replaces the seed with a random one. A
	// caller seed is therefore folded into the slider range (fixed mapping, see
	// api/_lib/forge-seed.js) and randomize is turned off so the seed is used.
	const callerSeed = Number(params?.seed);
	const hasSeed = params?.seed !== undefined && params?.seed !== null && Number.isInteger(callerSeed) && callerSeed >= 0;
	return [
		params?.caption ?? '',
		toFileData(params?.image || frontal),
		toFileData(frontal),
		null, // mv_back — we don't capture a back photo in the selfie flow
		toFileData(left),
		toFileData(right),
		Number(params?.steps ?? 30),
		Number(params?.guidance_scale ?? 5.0),
		hasSeed ? foldSeed(callerSeed, HUNYUAN_SPACE_SEED_MAX) : 1234,
		Number(params?.octree_resolution ?? 256),
		params?.check_box_rembg !== false,
		Number(params?.num_chunks ?? 8000),
		hasSeed ? params?.randomize_seed === true : params?.randomize_seed !== false,
	];
}

const NO_DETAIL_MESSAGE = 'Space error event with no detail';

function isQuotaText(text) {
	return /quota|runs limit/i.test(String(text || ''));
}

/**
 * Seconds until a ZeroGPU quota comes back, from "Try again in 3:12:00" (or
 * "1 day, 0:20:00"). Null when the message states no usable time.
 */
export function quotaResetSeconds(text) {
	const m = /try again in (?:(\d+) days?,? )?(\d+):(\d{2}):(\d{2})/i.exec(String(text || ''));
	if (!m) return null;
	const seconds = Number(m[1] || 0) * 86_400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
	return seconds > 0 ? seconds : null;
}

// Stream SSE response and resolve with the parsed `complete` payload.
// Throws on `error` event or when the stream ends without `complete`.
async function consumeSseUntilComplete(response) {
	if (!response.ok || !response.body) {
		const body = await response.text().catch(() => '');
		throw Object.assign(
			new Error(`huggingface /call stream not available: ${response.status} ${body.slice(0, 200)}`),
			{ code: 'provider_error', status: 502 },
		);
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder('utf-8');
	let buffer = '';
	let pendingEvent = null;
	let result = null;
	let errorMessage = null;
	let noDetail = false;

	const drain = (async () => {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let nlIdx;
			while ((nlIdx = buffer.indexOf('\n')) >= 0) {
				const line = buffer.slice(0, nlIdx).replace(/\r$/, '');
				buffer = buffer.slice(nlIdx + 1);
				if (line === '') {
					pendingEvent = null;
					continue;
				}
				if (line.startsWith('event:')) {
					pendingEvent = line.slice(6).trim();
					continue;
				}
				if (line.startsWith('data:')) {
					const dataStr = line.slice(5).trim();
					if (pendingEvent === 'complete') {
						try { result = JSON.parse(dataStr); } catch { result = dataStr; }
						return;
					}
					if (pendingEvent === 'error') {
						// Gradio 4's /call route sends `data: null` for every failure: the
						// reason exists only on the queue route (askQueueForReason).
						noDetail = !dataStr || dataStr === 'null' || dataStr === '""';
						errorMessage = noDetail ? NO_DETAIL_MESSAGE : dataStr;
						return;
					}
					// heartbeat / generating / unknown: ignore
				}
			}
		}
	})();

	try {
		await withTimeout(drain, HF_INFERENCE_TIMEOUT_MS, 'huggingface SSE stream timed out');
	} catch (err) {
		try { await reader.cancel(); } catch (_) {}
		throw Object.assign(
			new Error(err?.message || 'huggingface stream timed out'),
			{ code: 'provider_timeout', status: 504 },
		);
	}

	if (errorMessage) {
		throw Object.assign(new Error(`huggingface inference failed: ${errorMessage}`), {
			code: 'provider_error',
			status: 502,
			// Quota is scoped to the *identity* making the call: an exhausted account
			// fails while the same request succeeds anonymously on per-IP quota.
			quotaLike: isQuotaText(errorMessage),
			noDetail,
		});
	}
	if (result === null) {
		throw Object.assign(new Error('huggingface stream closed without complete event'), {
			code: 'provider_error',
			status: 502,
		});
	}
	return result;
}

// Resolve the failover chain from env, falling back to the curated default.
//
// Precedence (first present wins):
//   HF_RECONSTRUCT_SPACES — comma-separated "owner/name[:api]" pairs
//   HF_RECONSTRUCT_SPACE  — legacy single-Space alias (uses HF_RECONSTRUCT_API_NAME or 'generation_all')
//   HF_FAILOVER_CHAIN     — curated default chain (this module)
function resolveChain() {
	const chainCsv = readEnv('HF_RECONSTRUCT_SPACES');
	if (chainCsv) {
		return chainCsv
			.split(',')
			.map((entry) => entry.trim())
			.filter(Boolean)
			.map((entry) => {
				const [space, api] = entry.split(':');
				return {
					space,
					api: api || 'generation_all',
					builder: builderForSpace(space, api),
				};
			});
	}
	const legacySpace = readEnv('HF_RECONSTRUCT_SPACE');
	if (legacySpace) {
		const api = readEnv('HF_RECONSTRUCT_API_NAME') || 'generation_all';
		return [{ space: legacySpace, api, builder: builderForSpace(legacySpace, api) }];
	}
	return HF_FAILOVER_CHAIN;
}

// Pick the payload builder for an env-supplied "owner/name[:api]" entry from its
// Gradio api_name. /generation_all and /shape_generation are Hunyuan3D's 13-arg
// shape; /generate is TripoSR's [image, mc_resolution]; /generate_glb is
// microsoft/TRELLIS.2, which asks for 360 s of GPU and so needs an HF PRO token
// (add it with HF_RECONSTRUCT_SPACES). Do not add it before a live run succeeds:
// on 2026-12-21 two PRO runs ended after 1 s in "error: null", and the Space's
// own users report failures since its 2026-12-02 update. Anything else
// (single-image endpoints) gets the bare one-file payload.
function builderForApi(api) {
	if (!api || api === 'generation_all' || api === 'shape_generation') return 'hunyuan';
	if (api === 'generate') return 'triposr';
	if (api === 'generate_glb') return 'trellis2';
	return 'single';
}

// Hunyuan3D-2.1 dropped the leading caption argument (12 args, verified against
// its /info 2026-12-18); sending the 2.0 shape shifts every argument by one.
function builderForSpace(space, api) {
	const builder = builderForApi(api);
	if (builder === 'hunyuan' && /hunyuan3d-2\.1$/i.test(space || '')) return 'hunyuan21';
	if (builder === 'hunyuan' && /turbo$/i.test(space || '')) return 'hunyuanTurbo';
	return builder;
}

// Per-Space payload builders. Map our normalized {photos, params} into the
// argument list that Space's Gradio endpoint expects.
const BUILDERS = {
	hunyuan: ({ photos, params }) => buildHunyuanPayload({ photos, params }),
	// The Turbo model is step-distilled: 5 steps is its own default.
	hunyuanTurbo: ({ photos, params }) => buildHunyuanPayload({ photos, params: { ...params, steps: params?.steps ?? 5 } }),
	hunyuan21: ({ photos, params }) => buildHunyuanPayload({ photos, params }).slice(1),
	single: ({ photos }) => [toFileData(photos[0])],
	// stabilityai/TripoSR /generate: (prepared image, marching-cubes resolution)
	// → [OBJ, GLB]. PREPARE below supplies the prepared image.
	triposr: ({ photos, params }) => [toFileData(photos[0]), Number(params?.mc_resolution ?? 256)],
	// The Space's own defaults (its /info, 2026-12-21): resolution, three sampler
	// stages of [guidance, rescale, steps, rescale_t], triangle target, texture size.
	trellis2: ({ photos, params }) => [
		toFileData(photos[0]),
		Number.isInteger(params?.seed) && params.seed >= 0 ? foldSeed(params.seed, TRELLIS2_SPACE_SEED_MAX) : 0,
		'1024',
		7.5, 0.7, 12, 5,
		7.5, 0.5, 12, 3,
		1, 0, 12, 3,
		300000,
		2048,
	],
};
const TRELLIS2_SPACE_SEED_MAX = 2147483647;

// A Space step that must run on the photo before the build. TripoSR only reads
// an object cut out and centred on grey; a raw photo comes back as a mangled mesh.
// TRELLIS.2's /generate_glb runs the model with its own preparation switched off.
const PREPARE = {
	triposr: { api: 'preprocess', payload: (photo) => [toFileData(photo), true, 0.85] },
	trellis2: { api: 'preprocess_image', payload: (photo) => [toFileData(photo)] },
};

// Object storage is configured only when every S3 var the bucket helpers read is
// present. Matches forge-store's gate so a partially-configured deployment skips
// re-hosting (and keeps the raw Space URL) instead of throwing mid-run.
function r2Configured() {
	return Boolean(
		readEnv('S3_ENDPOINT') &&
		readEnv('S3_BUCKET') &&
		readEnv('S3_PUBLIC_DOMAIN') &&
		readEnv('S3_ACCESS_KEY_ID') &&
		readEnv('S3_SECRET_ACCESS_KEY'),
	);
}

// Pull the freshly-produced GLB and re-host it to durable storage, returning the
// public URL. The HF bearer token is forwarded so private Spaces' file endpoints
// authorize the read; public Spaces ignore it.
//
// Two terminal outcomes, deliberately distinct:
//   • Storage unconfigured → return null. There is nowhere durable to put the
//     mesh, so the caller keeps the raw Space URL exactly as before. Nothing
//     regresses on storage-less deployments.
//   • Storage configured but the rehost can't complete (the temp file already
//     404'd, the fetch errored after retries, the body was empty/oversize, or
//     the upload failed) → THROW. Returning the raw gradio /tmp URL here would
//     be worse than failing: that URL is ephemeral and *will* 404 when a later
//     consumer (the forge poll, materializeCreation, model-viewer's loader)
//     fetches it — the exact "materializeCreation failed: ...glb 404" this
//     function exists to prevent. Throwing lets the failover loop regenerate on
//     the next Space, and if the chain is exhausted the caller surfaces a
//     designed error instead of a doomed URL.
async function rehostGlbToR2(glbUrls, token) {
	if (!r2Configured()) return null;

	const candidates = Array.isArray(glbUrls) ? glbUrls : [glbUrls];
	let buf = null;
	let lastErr = null;
	candidateLoop:
	for (const glbUrl of candidates) {
		for (let attempt = 1; attempt <= REHOST_MAX_ATTEMPTS; attempt++) {
			try {
				const resp = await fetchUpstream(glbUrl, { headers: spaceAuthHeaders(token) }, { timeoutMs: HF_GLB_DOWNLOAD_TIMEOUT_MS, attempts: 1, okWhen: () => true });
				if (!resp.ok) {
					lastErr = Object.assign(new Error(`GLB fetch ${resp.status}`), { status: resp.status });
					// 404/410 on this address = wrong route or the temp file is gone;
					// retrying the same URL can't recover it, but another candidate
					// address for the same file still might (a stale proxy-prefixed
					// `url` 404s while the canonical /file= route serves the bytes).
					if (resp.status === 404 || resp.status === 410) continue candidateLoop;
				} else {
					const bytes = Buffer.from(await resp.arrayBuffer());
					if (bytes.length === 0) { lastErr = new Error('GLB body was empty'); break candidateLoop; }
					if (bytes.length > REHOST_MAX_GLB_BYTES) {
						lastErr = new Error(`GLB too large: ${bytes.length} bytes`);
						break candidateLoop;
					}
					buf = bytes;
					break candidateLoop;
				}
			} catch (err) {
				lastErr = err;
			}
			if (attempt < REHOST_MAX_ATTEMPTS) {
				await new Promise((r) => setTimeout(r, REHOST_RETRY_BASE_MS * attempt));
			}
		}
	}
	if (!buf) {
		throw Object.assign(
			new Error(`GLB rehost failed: ${lastErr?.message || 'unknown error'}`),
			{ code: 'rehost_failed', status: lastErr?.status, cause: lastErr },
		);
	}

	const { putObject, cdnUrl } = await import('../_lib/r2.js');
	const key = `hf-recon/${randomUUID()}.glb`;
	await putObject({
		key,
		body: buf,
		contentType: 'model/gltf-binary',
		metadata: { source: 'huggingface-reconstruct' },
	});
	return cdnUrl(key);
}

// Authorization header set for a Space call. Anonymous calls (token=null) must
// omit the header entirely — "Bearer null" is an invalid credential, not anon.
function spaceAuthHeaders(token) {
	return token ? { authorization: `Bearer ${token}` } : {};
}

// A refusal that arrives this fast never reached a GPU: it is a quota or an
// input refusal. A later one with no reason is the Space crashing mid-run, and
// asking the same Space again would only spend the same GPU time twice.
const FAST_REFUSAL_MS = 5_000;

// Try one Space end-to-end with the platform HF token. A fast refusal that gave
// no reason is asked once more through the queue route, which states it (or
// serves the model, when the refusal was a blip). A quota refusal, or one whose
// reason stays unknown, gets one anonymous try: public Spaces meter anonymous
// callers per IP, a separate allowance from the account's (observed live
// 2026-07-16). Throws with a tagged error containing the Space slug so the
// failover loop can decide whether to advance.
async function runOnSpace({ token, target, photos, params }) {
	const started = Date.now();
	let refusal;
	try {
		return await attemptOnSpace({ token, target, photos, params });
	} catch (err) {
		refusal = err;
	}
	if (refusal.noDetail) {
		if (Date.now() - started > FAST_REFUSAL_MS) throw refusal;
		const second = await askQueueForReason({ token, target, photos, params, step: refusal.step });
		if (second.result) return second.result;
		if (second.err) refusal = second.err;
	}
	if (!token || !(refusal.quotaLike || refusal.noDetail)) throw refusal;
	console.warn(`[hf] ${target.space} refused the platform token (${refusal.message}); retrying anonymously on per-IP quota`);
	try {
		return await attemptOnSpace({ token: null, target, photos, params });
	} catch (err) {
		// The account's refusal is the informative one: the anonymous allowance is
		// two minutes a day, so its own failure says little about the lane.
		throw refusal.quotaLike ? refusal : err;
	}
}

// The refused step (`step`: its api name and exact input), same account, over
// Gradio's queue route: POST /queue/join, then
// the /queue/data stream, whose process_completed message carries the error text
// /call drops. Resolves { result } or { err }; both null when the route itself
// could not be used, so the caller keeps the refusal it already has.
async function askQueueForReason({ token, target, photos, params, step }) {
	const { space } = target;
	if (!step) return {};
	const { api, payload } = step;
	const spaceUrl = spaceBaseUrl(space);
	const headers = { ...spaceAuthHeaders(token), 'content-type': 'application/json' };
	const once = { attempts: 1, okWhen: () => true };
	let done = null;
	let prefix = '';
	try {
		const config = await (await fetchUpstream(`${spaceUrl}/config`, { headers: spaceAuthHeaders(token) }, { ...once, timeoutMs: 15_000 })).json();
		const deps = Array.isArray(config?.dependencies) ? config.dependencies : [];
		const at = deps.findIndex((d) => d?.api_name === api);
		if (at < 0) return {};
		prefix = typeof config.api_prefix === 'string' ? config.api_prefix : '';
		const session = randomUUID().replace(/-/g, '').slice(0, 12);
		const joined = await fetchUpstream(
			`${spaceUrl}${prefix}/queue/join`,
			{ method: 'POST', headers, body: JSON.stringify({ data: payload, fn_index: deps[at].id ?? at, session_hash: session, event_data: null, trigger_id: null }) },
			{ ...once, timeoutMs: HF_ENQUEUE_TIMEOUT_MS },
		);
		if (!joined.ok) return {};
		const stream = await fetchUpstream(
			`${spaceUrl}${prefix}/queue/data?session_hash=${session}`,
			{ headers: { ...spaceAuthHeaders(token), accept: 'text/event-stream' } },
			{ ...once, timeoutMs: HF_SSE_TIMEOUT_MS },
		);
		done = await readQueueCompletion(stream);
	} catch (err) {
		console.warn(`[hf] ${space} queue route unavailable: ${err?.message || err}`);
		return {};
	}
	if (!done) return {};
	if (done.success) {
		try {
			// Only the preparation was refused, and it works now: run the build.
			if (api !== target.api) return { result: await attemptOnSpace({ token, target, photos, params }) };
			return { result: await deliverOutput({ output: done.output?.data, spaceUrl, space, api, token, prefix }) };
		} catch (err) {
			return { err };
		}
	}
	const reason = typeof done.output?.error === 'string' && done.output.error ? done.output.error : null;
	if (!reason) return {};
	return {
		err: Object.assign(new Error(`huggingface inference failed: ${reason.slice(0, 300)}`), {
			code: 'provider_error',
			status: 502,
			quotaLike: isQuotaText(reason),
			quotaResetSeconds: quotaResetSeconds(reason),
			spaceSlug: space,
			apiName: api,
		}),
	};
}

async function readQueueCompletion(stream) {
	if (!stream.ok || !stream.body) return null;
	const decoder = new TextDecoder('utf-8');
	let buffer = '';
	for await (const chunk of stream.body) {
		buffer += decoder.decode(chunk, { stream: true });
		let end;
		while ((end = buffer.indexOf('\n\n')) >= 0) {
			const line = buffer.slice(0, end).replace(/^data: ?/, '');
			buffer = buffer.slice(end + 2);
			let message = null;
			try {
				message = JSON.parse(line);
			} catch {
				continue;
			}
			if (message?.msg === 'process_completed') return message;
		}
	}
	return null;
}

async function enqueueOnSpace({ url, payload, token }) {
	try {
		return await fetchUpstream(url, {
			method: 'POST',
			headers: { ...spaceAuthHeaders(token), 'content-type': 'application/json' },
			body: JSON.stringify({ data: payload }),
		}, { timeoutMs: HF_ENQUEUE_TIMEOUT_MS, attempts: 1, okWhen: () => true });
	} catch (err) {
		throw Object.assign(new Error(`enqueue failed: ${err?.message}`), { code: 'provider_unreachable', status: 502 });
	}
}

// One Gradio API call: POST to enqueue, then read its SSE until it completes.
// Returns the output and the route prefix this Space's Gradio version uses.
async function callSpace({ spaceUrl, api, payload, token }) {
	let prefix = '';
	let queueRes = await enqueueOnSpace({ url: `${spaceUrl}/call/${api}`, payload, token });
	if (queueRes.status === 404) {
		prefix = GRADIO_5_PREFIX;
		queueRes = await enqueueOnSpace({ url: `${spaceUrl}${prefix}/call/${api}`, payload, token });
	}
	if (!queueRes.ok) {
		const body = await queueRes.text().catch(() => '');
		throw Object.assign(new Error(`enqueue ${queueRes.status}: ${body.slice(0, 200)}`), {
			code: 'provider_error',
			status: 502,
			providerStatus: queueRes.status,
			// 402 is credits used up and 429 a drained ZeroGPU quota or a rate
			// limit. Neither recovers within minutes, and the anonymous retry in
			// runOnSpace can still succeed on per-IP quota.
			quotaLike: queueRes.status === 402 || queueRes.status === 429,
		});
	}
	const eventId = (await queueRes.json().catch(() => ({})))?.event_id;
	if (!eventId) throw Object.assign(new Error('no event_id returned'), { code: 'provider_error', status: 502 });

	let streamRes;
	try {
		streamRes = await fetchUpstream(`${spaceUrl}${prefix}/call/${api}/${eventId}`, {
			headers: { ...spaceAuthHeaders(token), accept: 'text/event-stream' },
		}, { timeoutMs: HF_SSE_TIMEOUT_MS, attempts: 1, okWhen: () => true });
	} catch (err) {
		throw Object.assign(new Error(`SSE GET failed: ${err?.message}`), { code: 'provider_unreachable', status: 502 });
	}
	const output = await consumeSseUntilComplete(streamRes).catch((err) => {
		throw Object.assign(err, { step: { api, payload } });
	});
	return { output, prefix };
}

// Run the Space's own preparation step on the photo when its build needs one.
async function preparePhotos({ spaceUrl, builder, photos, token }) {
	const prepare = PREPARE[builder];
	if (!prepare) return photos;
	const { output } = await callSpace({ spaceUrl, api: prepare.api, payload: prepare.payload(photos[0]), token });
	const path = output?.[0]?.path;
	if (!path) throw Object.assign(new Error('photo preparation returned no image'), { code: 'provider_error', status: 502 });
	// Its reported url is wrong behind HF's router; the path is what Gradio reads.
	return [path];
}

async function attemptOnSpace({ token, target, photos, params }) {
	const { space, api, builder } = target;
	const spaceUrl = spaceBaseUrl(space);
	const tag = (err) => Object.assign(err, { spaceSlug: space, apiName: api });

	const images = await preparePhotos({ spaceUrl, builder, photos, token }).catch((err) => {
		throw tag(err);
	});

	const payload = (BUILDERS[builder] || BUILDERS.single)({ photos: images, params });
	const { output, prefix } = await callSpace({ spaceUrl, api, payload, token }).catch((err) => {
		throw tag(err);
	});

	return deliverOutput({ output, spaceUrl, space, api, token, prefix });
}

// Turn a finished Space output into a URL that lasts.
async function deliverOutput({ output, spaceUrl, space, api, token, prefix = '' }) {
	const tag = (err) => Object.assign(err, { spaceSlug: space, apiName: api });
	const glbCandidates = extractFirstGlbCandidates(output, spaceUrl, prefix);
	if (!glbCandidates) {
		throw tag(Object.assign(new Error('no GLB in output'), { code: 'provider_error', status: 502 }));
	}

	// Re-host the ephemeral gradio temp file to durable storage right now, while
	// it's freshest, so no consumer ever re-fetches the expiring Space URL. When
	// storage is configured this returns a durable URL or throws (the asset is
	// already gone / unwritable). A throw is tagged as this Space's failure so the
	// failover loop advances to the next Space and regenerates rather than handing
	// back a URL that will 404 downstream. When storage is unconfigured it returns
	// null and we keep the raw URL — the only option where there's nowhere durable.
	let durableUrl;
	try {
		durableUrl = await rehostGlbToR2(glbCandidates, token);
	} catch (err) {
		throw tag(Object.assign(
			new Error(`GLB produced but not persistable: ${err?.message}`),
			{ code: 'rehost_failed', status: err?.status || 502, cause: err },
		));
	}

	return { resultGlbUrl: durableUrl || glbCandidates[0], space, api };
}

// A Space that stops answering costs each caller the full enqueue timeout (26 of
// the 32 lane failures in the day before 2026-12-21). One caller finds out; for
// the next two minutes everyone else tries the other Spaces first. It is moved to
// the back, never dropped, so a request still has every Space to fall back on.
const SPACE_STALL_SECONDS = 120;
const spaceStallKey = (space) => `forge-hf-space:${space}`;

async function stalledSpacesLast(chain) {
	const stalled = await providersInCooldown(chain.map((t) => spaceStallKey(t.space))).catch(() => new Map());
	const isStalled = (t) => stalled.has(spaceStallKey(t.space));
	return [...chain.filter((t) => !isStalled(t)), ...chain.filter(isStalled)];
}

export function createRegenProvider() {
	const token = readEnv('HF_TOKEN');
	if (!token) {
		throw Object.assign(new Error('HF_TOKEN env var is required for the huggingface provider'), {
			code: 'provider_unconfigured',
			status: 501,
		});
	}

	const chain = resolveChain();
	if (chain.length === 0) {
		throw Object.assign(new Error('huggingface failover chain is empty'), {
			code: 'provider_unconfigured',
			status: 501,
		});
	}

	return {
		async submit(request) {
			if (request.mode !== 'reconstruct') {
				throw Object.assign(
					new Error(`huggingface provider only supports mode "reconstruct" (got "${request.mode}")`),
					{ code: 'mode_unconfigured', status: 501 },
				);
			}

			const photos = Array.isArray(request.params?.images) ? request.params.images : [];
			if (photos.length === 0) {
				throw Object.assign(new Error('huggingface provider needs at least one input image'), {
					code: 'invalid_input',
					status: 400,
				});
			}

			// Try each Space in order. Capture per-Space errors so the final
			// failure message tells the operator which Spaces were tried and
			// why each failed — debugging "Avatar engine not available" without
			// this is painful.
			const failures = [];
			for (const target of await stalledSpacesLast(chain)) {
				try {
					const { resultGlbUrl, space, api } = await runOnSpace({
						token,
						target,
						photos,
						params: request.params,
					});
					// A finished job proves the GPU time is back. The reset time a Space
					// stated earlier can be hours out, and while it stands every refusal
					// tells people to come back then.
					await clearProviderCooldown(HF_QUOTA_RESET_KEY).catch(() => {});
					return {
						extJobId: packExtJobId({ resultGlbUrl, space, api, fellBackFrom: failures.map((f) => f.space) }),
						eta: 0,
						rawStatus: 'completed',
						providerNote: failures.length
							? `succeeded on ${space} after ${failures.length} failover(s): ${failures.map((f) => `${f.space} (${f.message})`).join('; ')}`
							: undefined,
					};
				} catch (err) {
					if (err.code === 'provider_unreachable') await markProviderCooldown(spaceStallKey(target.space), SPACE_STALL_SECONDS, 'unreachable').catch(() => {});
					failures.push({
						space: err.spaceSlug || target.space,
						api: err.apiName || target.api,
						message: err.message || 'unknown error',
						status: err.status,
						quotaLike: Boolean(err.quotaLike),
						quotaResetSeconds: err.quotaResetSeconds ?? null,
						// A Space that is not running answers 5xx at the door (or not at all).
						reachable: err.code !== 'provider_unreachable' && !(err.providerStatus >= 500),
					});
					// Continue to next Space.
				}
			}

			const summary = failures
				.map((f) => `${f.space} → ${f.message}`)
				.join(' | ');
			// Out of GPU quota is a long outage, not a blip, and it belongs to the
			// account, so every ZeroGPU Space in the chain shares it: pause the lane
			// for the quota window (the handler's own shorter pause cannot shorten it)
			// and remember when the time comes back, so callers are told the truth. A
			// Space that is down for its own reasons does not change that.
			const live = failures.filter((f) => f.reachable);
			const quotaExhausted = live.length > 0 && live.every((f) => f.quotaLike);
			const resets = live.map((f) => f.quotaResetSeconds).filter((n) => n > 0);
			const resetSeconds = quotaExhausted && resets.length ? Math.min(...resets) : null;
			if (quotaExhausted) {
				await markLaneUnhealthy('huggingface', Math.min(HF_QUOTA_COOLDOWN_SECONDS, resetSeconds ?? HF_QUOTA_COOLDOWN_SECONDS), 'quota');
				await noteFreeQuotaReset(resetSeconds ?? HF_QUOTA_COOLDOWN_SECONDS);
			}
			throw Object.assign(
				new Error(`all ${chain.length} huggingface Space(s) failed: ${summary}`),
				{ code: 'all_providers_failed', status: 502, failures, quotaExhausted, quotaResetSeconds: resetSeconds },
			);
		},

		async status(extJobId) {
			const payload = unpackExtJobId(extJobId);
			if (!payload?.resultGlbUrl) {
				return { status: 'failed', error: 'missing or malformed ext_job_id' };
			}
			return {
				status: 'done',
				rawStatus: 'completed',
				resultGlbUrl: payload.resultGlbUrl,
			};
		},
	};
}
