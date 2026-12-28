// Vertex AI image-generation client for the 3D forge pipeline.
//
// Turns a text prompt into a reference image that the image-to-3D backend
// (TRELLIS / Hunyuan3D / TripoSR) reconstructs into a textured GLB. The
// reference image drives 3D quality, so this lane's output quality directly
// affects the paid product.
//
// Why route this through Vertex when GCP credits are set:
//   - The $100k GCP credit pool makes it effectively free for the operator
//     (raw list price ~$0.02–0.04/image vs ~$0.003 on Replicate).
//   - Single dependency (GCP) instead of two third-party API keys.
//
// ── Model landscape (verified against Vertex docs, 2026-07) ────────────────
// Google is RETIRING the entire Imagen `:predict` family. The old defaults here
// are dead or dying:
//   - imagen-3.0-generate-001 / -002, imagen-3.0-capability-001 (edit):
//       shut down ~2026-06-30 (already past) — these 404 now.
//   - imagen-4.0-generate-001 / -fast / -ultra: deprecated, discontinued
//       2026-06-30…2026-08-17. A dead end even where still callable.
// The replacement is the Gemini image family, which uses the `:generateContent`
// API shape (not `:predict`) and still bills to GCP credits. Its first Flash
// Image id was itself deprecated (Gemini API shutdown 2026-10-02), so the model id now lives in api/_lib/image-model.js: the
// successor is the default and the retired id is a fallback tried only when
// Vertex answers that the primary is not served.
//
// This client supports BOTH shapes and routes on the model id:
//   - id starts with "gemini" → `:generateContent` (default, live)
//   - id starts with "imagen" → legacy `:predict` (for an explicit override
//       while any Imagen endpoint is still callable)
//
// ── Env vars ───────────────────────────────────────────────────────────────
//   GOOGLE_CLOUD_PROJECT       — GCP project id (required)
//   GOOGLE_CLOUD_LOCATION      — region (default: us-central1). Set to "global"
//                                for models only served on the global endpoint.
//   GCP_SERVICE_ACCOUNT_JSON   — service-account key JSON (via gcp-auth.js)
//   VERTEX_IMAGEN_MODEL        : override the generation model
//                                (default: IMAGE_MODEL_PRIMARY in image-model.js)
//   VERTEX_IMAGEN_EDIT_MODEL   : override the edit model (same default)
//   VERTEX_IMAGEN_LOCATION     : location for the image models only (falls back
//                                to GOOGLE_CLOUD_LOCATION). Some preview image
//                                models are served only from "global", not
//                                regionally; set it here if the configured
//                                model requires that.
//   VERTEX_IMAGE_SIZE          — requested output resolution, "1K"/"2K"/"4K"
//                                (default: 2K). Models that reject the knob get
//                                one retry without it.
//
// Output: a base64 image returned inline as a data: URI. The caller
// (text-to-image.js) uploads it to R2/S3 before handing it to the 3D backend.
// Every returned image is decoded and checked first (image-validate.js): a 200
// carrying a thumbnail, a flat frame or non-image bytes fails like any error.
//
// Breaker: generateImage and editImage run through the shared Vertex image
// breaker (api/_lib/vertex-image-breaker.js). Each failure is classified
// (billing, permission, quota, model not found, safety, outage, timeout, token)
// and cools the lane per class; while it is cooled both calls throw
// code 'provider_cooling' at once with no token mint and no network call, and
// after the window exactly one request probes. A safety block never cools.

import { getGcpAccessToken } from '../_lib/gcp-auth.js';
import { gcpCredentialsAvailable, vertexImageConfigured } from '../_lib/gcp-credentials.js';
import { imageModelChain, isModelNotFound } from '../_lib/image-model.js';
import { validateGeneratedImage } from '../_lib/image-validate.js';
import {
  vertexBreakerGate,
  recordVertexSuccess,
  recordVertexFailure,
  classifyVertexFailure,
  statedRetrySeconds,
  parseRetryAfter,
} from '../_lib/vertex-image-breaker.js';

const DEFAULT_LOCATION = 'us-central1';

// Node's fetch has no default timeout, so a Vertex connection that opens and
// then stalls would pin the request open forever instead of failing over to
// FLUX. The turnaround-view fan-out (text-to-image.js) issues these calls in
// parallel and only waits, so one hung socket there stalls a whole generation.
const VERTEX_TIMEOUT_MS = 90_000;
// The edit lane's source/mask images are ours (R2/S3) in production but the
// argument is caller-supplied, so it gets the short public-fetch budget and a
// hard size ceiling like every other inbound-image path (api/_lib/vision.js).
const SOURCE_IMAGE_TIMEOUT_MS = 8_000;
const MAX_SOURCE_IMAGE_BYTES = 12 * 1024 * 1024;

// Aspect ratios the legacy Imagen `:predict` API accepts (our format → its enum).
const IMAGEN_ASPECT_MAP = {
  '1:1':  '1:1',
  '4:3':  '4:3',
  '3:4':  '3:4',
  '16:9': '16:9',
  '9:16': '9:16',
};

// Gemini image generation accepts a wider set via generationConfig.imageConfig.
const GEMINI_ASPECTS = new Set([
  '1:1', '3:2', '2:3', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9',
]);

function readEnv(name) {
  if (typeof process !== 'undefined' && process.env?.[name]) return process.env[name];
  return null;
}

// Token minting (service-account JWT→OAuth exchange, caching, metadata-server
// fallback) is shared with the Vertex Claude transport — see api/_lib/gcp-auth.js.

// A model id is a Gemini image model (generateContent shape) unless it's an
// Imagen `:predict` model. Default and unknown ids take the Gemini path.
function isImagenPredictModel(model) {
  return /^imagen/i.test(model);
}

// Vertex's `global` location is served from the un-prefixed host; every regional
// location uses a `${region}-` prefix. Getting this wrong yields a DNS failure.
function aiplatformHost(location) {
  return location === 'global'
    ? 'https://aiplatform.googleapis.com'
    : `https://${location}-aiplatform.googleapis.com`;
}

// Map a fetch/HTTP failure onto the same designed error codes the caller's
// fallback ladder already branches on (rate_limited / provider_unreachable /
// providerStatus), so a broken Vertex call degrades to FLUX cleanly.
// The parsed body and Retry-After header ride along so the breaker can tell a
// billing hold from a permission fault and honour a stated quota reset.
function throwVertexHttpError(res, data, label) {
  const message =
    data?.error?.message || data?.message || `Vertex AI ${label} returned ${res.status}`;
  const err = Object.assign(new Error(message), {
    providerBody: data,
    retryAfterSeconds: parseRetryAfter(res.headers.get('retry-after')),
  });
  if (res.status === 429) {
    throw Object.assign(err, { code: 'rate_limited', retryAfter: statedRetrySeconds(err) || 10 });
  }
  throw Object.assign(err, { providerStatus: res.status });
}

// Mint (or reuse the cached) OAuth token, tagging a failure as the token stage
// so the breaker classifies it as such rather than as a Vertex refusal.
async function mintToken() {
  try {
    return await getGcpAccessToken();
  } catch (err) {
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { vertexStage: 'token' });
  }
}

// Run one generate/edit call through the shared breaker. `ignoreBreaker` is for
// a caller with no lane left behind Vertex: a long shot beats a certain failure.
async function throughBreaker(ignoreBreaker, call) {
  const gate = await vertexBreakerGate({ force: ignoreBreaker });
  if (!gate.allow) {
    const until = gate.state?.until ? new Date(gate.state.until).toISOString() : null;
    const kind = gate.state?.kind || 'unknown';
    throw Object.assign(
      new Error(
        gate.probing
          ? `Vertex AI image lane parked (class=${kind}); another request is probing it`
          : `Vertex AI image lane parked (class=${kind}) until ${until || 'the cooldown ends'}`,
      ),
      { code: 'provider_cooling', vertexFailureKind: kind, retryAt: until, breakerRecorded: true },
    );
  }
  try {
    const out = await call();
    await recordVertexSuccess(gate);
    return out;
  } catch (err) {
    await recordVertexFailure(gate, err);
    throw err;
  }
}

// Decode-check an image the model returned before anyone uses it.
async function checkedImage(b64, mime, model) {
  try {
    await validateGeneratedImage(b64);
  } catch (err) {
    throw Object.assign(err, { vertexAnswered: true });
  }
  return { imageUrl: `data:${mime};base64,${b64}`, model: `vertex-ai/${model}` };
}

// A 200 with no image part: a safety block (finishReason / promptFeedback) or an
// empty candidate. Either way Vertex served, so it is about this prompt.
function noImageError(label, data) {
  const reason = data?.candidates?.[0]?.finishReason;
  const blockReason = data?.promptFeedback?.blockReason;
  const why = [reason && `finishReason: ${reason}`, blockReason && `blockReason: ${blockReason}`].filter(Boolean).join(', ');
  return Object.assign(new Error(`${label} returned no image data${why ? ` (${why})` : ''}`), {
    providerBody: data,
    vertexAnswered: true,
  });
}

// The imageSize knob is retried away on a 400, but not when the 400 is a
// content refusal: that would only spend a second call on the same verdict.
function isKnobRejection(err) {
  return err?.providerStatus === 400 && classifyVertexFailure(err) !== 'safety';
}

// True when this lane can run: a GCP project, a credential, and the lane not
// switched off with VERTEX_IMAGEN_ENABLED.
export function isConfigured() {
  return vertexImageConfigured();
}

// Thrown before the breaker, so a missing credential is never recorded there as
// a Vertex failure.
function assertCredential() {
  if (gcpCredentialsAvailable()) return;
  throw Object.assign(
    new Error('Vertex AI image lane is not configured (no Google Cloud credential, set GCP_SERVICE_ACCOUNT_JSON)'),
    { code: 'unconfigured' },
  );
}

// Generate an image from a text prompt.
//
// Returns { imageUrl, model } where imageUrl is a data: URI containing the
// base64-encoded image. The caller uploads it to permanent storage.
// Location for the image models specifically. Gemini 3 Pro Image is only
// served from the `global` endpoint while the rest of our Vertex traffic
// (Claude transport, embeddings) stays regional, so the image lane gets its
// own override before falling back to the shared location.
function imageLaneLocation() {
  return (
    readEnv('VERTEX_IMAGEN_LOCATION') ||
    readEnv('GOOGLE_CLOUD_LOCATION_IMAGE') ||
    readEnv('GOOGLE_CLOUD_LOCATION') ||
    DEFAULT_LOCATION
  );
}

// `timeoutMs` lets the paint ladder (text-to-image.js) cap this lane to its
// remaining budget; the module default is the ceiling, never the floor.
export async function generateImage(
  prompt,
  { aspectRatio = '1:1', timeoutMs = VERTEX_TIMEOUT_MS, ignoreBreaker = false } = {},
) {
  const laneTimeoutMs = Math.max(1_000, Math.min(VERTEX_TIMEOUT_MS, Number(timeoutMs) || VERTEX_TIMEOUT_MS));
  const project = readEnv('GOOGLE_CLOUD_PROJECT');
  if (!project) {
    throw Object.assign(
      new Error('Vertex AI image lane is not configured (GOOGLE_CLOUD_PROJECT missing)'),
      { code: 'unconfigured' },
    );
  }
  assertCredential();

  const location = imageLaneLocation();

  return throughBreaker(ignoreBreaker, async () => {
    const token = await mintToken();
    return withModelFallback(imageModelChain('VERTEX_IMAGEN_MODEL'), (model) =>
      isImagenPredictModel(model)
        ? generateViaImagenPredict({ prompt, aspectRatio, project, location, model, token, timeoutMs: laneTimeoutMs })
        : generateViaGemini({ prompt, aspectRatio, project, location, model, token, timeoutMs: laneTimeoutMs }),
    );
  });
}

// Run `call` on each model id in turn, moving on ONLY when Vertex says the id
// is not served (404 / model not found). A 429, a 403 billing hold or a safety
// block is a real answer from a model that exists and surfaces unchanged.
async function withModelFallback(chain, call) {
  for (let i = 0; i < chain.length; i++) {
    try {
      return await call(chain[i]);
    } catch (err) {
      if (i === chain.length - 1 || !isModelNotFound(err?.providerStatus, err?.message)) throw err;
      console.warn(`[vertex-imagen] ${chain[i]} not served (${err.providerStatus}), trying ${chain[i + 1]}`);
    }
  }
  throw new Error('Vertex image lane: empty model chain');
}

// ── Gemini image (generateContent) — the live default path ──────────────────
async function generateViaGemini({ prompt, aspectRatio, project, location, model, token, timeoutMs }) {
  const aspect = GEMINI_ASPECTS.has(aspectRatio) ? aspectRatio : '1:1';
  const endpoint =
    `${aiplatformHost(location)}/v1/projects/${project}` +
    `/locations/${location}/publishers/google/models/${model}:generateContent`;

  // Reference-image resolution is the cheapest photoreal lever in the whole
  // chain: the texture painter and multi-view fusion can never recover detail
  // the reference never had. Default to 2K (the model's max) and let
  // VERTEX_IMAGE_SIZE dial it back; credits absorb the price difference.
  const imageSize = (readEnv('VERTEX_IMAGE_SIZE') || '2K').toUpperCase();

  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: aspect, imageSize },
    },
  };

  let data;
  try {
    data = await postJson(endpoint, body, token, 'image generation', timeoutMs);
  } catch (err) {
    // Older Gemini image models reject imageSize with INVALID_ARGUMENT. Retry
    // once without it rather than failing the lane over an optional knob.
    if (!isKnobRejection(err)) throw err;
    delete body.generationConfig.imageConfig.imageSize;
    data = await postJson(endpoint, body, token, 'image generation', timeoutMs);
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p?.inlineData?.data);
  const b64 = imgPart?.inlineData?.data;
  // A safety block returns candidates with no image part and a finishReason.
  if (!b64) throw noImageError('Vertex Gemini', data);
  return checkedImage(b64, imgPart.inlineData.mimeType || 'image/png', model);
}

// ── Imagen (predict) — legacy path for an explicit imagen-* override ─────────
async function generateViaImagenPredict({ prompt, aspectRatio, project, location, model, token, timeoutMs }) {
  const aspectEnum = IMAGEN_ASPECT_MAP[aspectRatio] || '1:1';
  const endpoint =
    `${aiplatformHost(location)}/v1/projects/${project}` +
    `/locations/${location}/publishers/google/models/${model}:predict`;

  const body = {
    instances: [{ prompt }],
    parameters: {
      sampleCount: 1,
      aspectRatio: aspectEnum,
      addWatermark: false,
      safetySetting: 'block_some',
      personGeneration: 'allow_adult',
    },
  };

  const data = await postJson(endpoint, body, token, 'image generation', timeoutMs);
  const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
  if (!b64) throw noImageError('Vertex AI', data);
  return checkedImage(b64, 'image/png', model);
}

// POST a JSON body to Vertex and return the parsed response. Throws a designed
// error (rate_limited / provider_unreachable / providerStatus) on any failure so
// the caller's fallback ladder can branch on it.
async function postJson(endpoint, body, token, label, timeoutMs = VERTEX_TIMEOUT_MS) {
  const laneTimeoutMs = Math.max(1_000, Math.min(VERTEX_TIMEOUT_MS, Number(timeoutMs) || VERTEX_TIMEOUT_MS));
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(laneTimeoutMs),
    });
  } catch (err) {
    // A blown VERTEX_TIMEOUT_MS aborts the fetch and lands here too, so a stalled
    // socket degrades to the same fallback path as a refused connection.
    const detail = err?.name === 'TimeoutError' ? `no response in ${laneTimeoutMs}ms` : err?.message;
    throw Object.assign(
      new Error(`Vertex AI ${label} unreachable: ${detail}`),
      { code: 'provider_unreachable' },
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throwVertexHttpError(res, data, label);
  return data;
}

// Edit an existing image. Routes the same way as generation: a Gemini model
// takes an image + instruction via generateContent; an explicit imagen-* edit
// model takes the legacy `:predict` inpainting/product shape.
//
// Returns { imageUrl, model }.
export async function editImage(imageUrl, prompt, { maskUrl = null, ignoreBreaker = false } = {}) {
  const project = readEnv('GOOGLE_CLOUD_PROJECT');
  if (!project) {
    throw Object.assign(
      new Error('Vertex AI image lane is not configured (GOOGLE_CLOUD_PROJECT missing)'),
      { code: 'unconfigured' },
    );
  }
  assertCredential();

  const location = imageLaneLocation();
  // The caller's source image is decoded before the breaker: a bad source is the
  // caller's fault and must neither spend nor release the probe.
  const source = await imageToInlineData(imageUrl);

  return throughBreaker(ignoreBreaker, async () => {
    const token = await mintToken();
    return withModelFallback(imageModelChain('VERTEX_IMAGEN_EDIT_MODEL'), (model) =>
      isImagenPredictModel(model)
        ? editViaImagenPredict({ source, prompt, maskUrl, project, location, model, token })
        : editViaGemini({ source, prompt, project, location, model, token }),
    );
  });
}

// Vertex rejects an inlineData part whose mimeType disagrees with the bytes, and
// only accepts image/*. A CDN answering application/octet-stream or a mangled
// data: header falls back to PNG, which is what this lane's own output always is.
function normalizeImageMime(value) {
  const mime = String(value || '').split(';')[0].trim().toLowerCase();
  return mime.startsWith('image/') ? mime : 'image/png';
}

// Decode a caller-supplied image (data: URI or public URL) into the inline
// base64 + real mime type the edit models want.
async function imageToInlineData(imageUrl) {
  if (typeof imageUrl !== 'string' || !imageUrl) {
    throw Object.assign(
      new Error('editImage needs a base64 data: URI or a public image URL'),
      { code: 'bad_source_image' },
    );
  }

  if (imageUrl.startsWith('data:')) {
    const comma = imageUrl.indexOf(',');
    const header = comma === -1 ? '' : imageUrl.slice('data:'.length, comma);
    const data = comma === -1 ? '' : imageUrl.slice(comma + 1);
    // A percent-encoded (non-base64) data: URI would previously ride through as
    // if it were base64 and make Vertex reject the whole call with an opaque 400.
    if (!header.includes(';base64') || !data) {
      throw Object.assign(
        new Error('editImage source data: URI must be base64-encoded'),
        { code: 'bad_source_image' },
      );
    }
    return { data, mimeType: normalizeImageMime(header) };
  }

  // SSRF-guarded fetch (redirect hops re-validated): the source URL is
  // caller-supplied and the response is render-only input to the edit model.
  const { fetchSafePublicUrl } = await import('../_lib/ssrf-guard.js');
  const res = await fetchSafePublicUrl(imageUrl, {
    signal: AbortSignal.timeout(SOURCE_IMAGE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`cannot fetch image for editing (upstream ${res.status})`);
  // Reject on the advertised length first so an oversize body is never buffered.
  if (Number(res.headers.get('content-length') || 0) > MAX_SOURCE_IMAGE_BYTES) {
    throw Object.assign(new Error('image for editing exceeds the size cap'), { code: 'source_image_too_large' });
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_SOURCE_IMAGE_BYTES) {
    throw Object.assign(new Error('image for editing exceeds the size cap'), { code: 'source_image_too_large' });
  }
  return {
    data: buf.toString('base64'),
    mimeType: normalizeImageMime(res.headers.get('content-type')),
  };
}

async function editViaGemini({ source, prompt, project, location, model, token }) {
  const endpoint =
    `${aiplatformHost(location)}/v1/projects/${project}` +
    `/locations/${location}/publishers/google/models/${model}:generateContent`;
  const body = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          { inlineData: { mimeType: source.mimeType, data: source.data } },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ['IMAGE'],
      // Keep multi-view fusion frames at the same 2K bar as the primary
      // reference (see generateViaGemini); retry below strips it for models
      // that reject the knob.
      imageConfig: { imageSize: (readEnv('VERTEX_IMAGE_SIZE') || '2K').toUpperCase() },
    },
  };
  let data;
  try {
    data = await postJson(endpoint, body, token, 'edit');
  } catch (err) {
    if (!isKnobRejection(err)) throw err;
    delete body.generationConfig.imageConfig;
    data = await postJson(endpoint, body, token, 'edit');
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = parts.find((p) => p?.inlineData?.data);
  const b64 = imgPart?.inlineData?.data;
  if (!b64) throw noImageError('Vertex Gemini edit', data);
  return checkedImage(b64, imgPart.inlineData.mimeType || 'image/png', model);
}

async function editViaImagenPredict({ source, prompt, maskUrl, project, location, model, token }) {
  const endpoint =
    `${aiplatformHost(location)}/v1/projects/${project}` +
    `/locations/${location}/publishers/google/models/${model}:predict`;

  const instance = {
    prompt,
    image: { bytesBase64Encoded: source.data },
    editConfig: { editMode: maskUrl ? 'inpainting-insert' : 'product-image' },
  };
  if (maskUrl) {
    // Same guarded decoder as the source image: the mask URL is caller-supplied
    // too, so it gets the SSRF check, the status check and the size cap rather
    // than a bare fetch whose error body would base64 straight into the request.
    const mask = await imageToInlineData(maskUrl);
    instance.mask = { image: { bytesBase64Encoded: mask.data } };
  }

  const body = {
    instances: [instance],
    parameters: { sampleCount: 1, safetySetting: 'block_some' },
  };
  const data = await postJson(endpoint, body, token, 'edit');
  const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
  if (!b64) throw noImageError('Vertex AI edit', data);
  return checkedImage(b64, 'image/png', model);
}
