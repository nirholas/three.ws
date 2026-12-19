// Server-side GLB rendering with no browser in the path.
// -----------------------------------------------------
// The chromium lane in ./render-glb.js works, and costs a 300 MB browser
// launch, a CDN fetch of the three.js addons, and 3-15s per cold render. This
// lane runs the @three-ws/render software rasterizer in-process instead: same
// framing, same three-light studio rig, same PNG out, in roughly 200-500 ms
// with no subprocess and no external asset fetch.
//
// It is the primary lane. Chromium stays as the failover for the handful of
// models this renderer cannot decode on its own (Draco geometry, KTX2/Basis
// textures), which it reports honestly rather than rendering wrong.
//
// The GLB still arrives through the SSRF-pinned fetchModel path, so a caller
// supplied URL gets exactly the same DNS-pinned, redirect-revalidated,
// byte-capped treatment it got before.

import { AvatarModel, renderFrame, renderFrames, encodePng, encodeApng, parseClipJson } from '@three-ws/render';
import { fetchModel, suppliedModelBytes } from './fetch-model.js';
import { thumbnailPoseClip } from './pose-runtime.js';

// Framing constants shared with the chromium lane so a CPU render and a
// browser render of the same avatar compose identically.
export const CAMERA_YAW_DEG = 26;
export const FRAME_MARGIN = 1.22;

const DEFAULT_MAX_GLB_BYTES = 25 * 1024 * 1024;

// A warm container renders the same avatar repeatedly (OG card, then thumbnail,
// then a clip). Parsing and texture decoding dominate the cost, so keep a few
// decoded models around. Bounded by count and by age: these hold megabytes of
// RGBA mip pyramids and must never become a leak.
const MODEL_CACHE_MAX = 4;
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const _models = new Map();

function cacheGet(key) {
	const hit = _models.get(key);
	if (!hit) return null;
	if (Date.now() - hit.at > MODEL_CACHE_TTL_MS) {
		_models.delete(key);
		return null;
	}
	// Refresh insertion order so the LRU eviction below is actually an LRU.
	_models.delete(key);
	_models.set(key, hit);
	return hit.model;
}

function cachePut(key, model) {
	_models.set(key, { model, at: Date.now() });
	while (_models.size > MODEL_CACHE_MAX) {
		const oldest = _models.keys().next().value;
		_models.delete(oldest);
	}
}

// A cached model is shared by every request for the same GLB, and posing it is
// a mutation: a still poses the skeleton, renders, then puts it back, while an
// animated render plays a clip across a frame loop. Interleaving two of those on
// one model would render one request's pose in the other's frame, so each
// render takes the model for its whole duration.
const _modelQueues = new WeakMap();

function withModel(model, work) {
	const previous = _modelQueues.get(model) || Promise.resolve();
	const run = previous.then(work);
	_modelQueues.set(model, run.catch(() => {}));
	return run;
}

/**
 * Stand a cached model in the thumbnail rest pose (src/thumbnail-pose.js) and
 * frame it around that pose. Returns the undo, which puts both the skeleton and
 * the bind-pose framing back, since the model outlives this render in the cache.
 */
async function standInRestPose(model) {
	const { applyThumbnailPose } = await import('../../src/thumbnail-pose.js');
	const bindBounds = model.bounds;
	const result = await applyThumbnailPose(model.scene, await thumbnailPoseClip());
	if (result.posed) model.updateBounds();
	return {
		posed: result.posed,
		mode: result.mode,
		restore() {
			result.restore();
			model.scene.updateMatrixWorld(true);
			model.bounds = bindBounds;
		},
	};
}

/** Drop every cached model. Exported for tests and for memory-pressure handlers. */
export function clearModelCache() {
	_models.clear();
}

/**
 * Errors this renderer raises when a model needs a decoder it does not ship.
 * The caller uses this to decide between failing and falling back to chromium.
 */
export function isUnsupportedModelError(err) {
	return /draco|ktx2|basis|external decoder/i.test(err?.message || '');
}

function backdropToBackground(background, backdrop) {
	if (backdrop && (backdrop.inner || backdrop.outer)) {
		return { inner: backdrop.inner || backdrop.outer, outer: backdrop.outer || backdrop.inner };
	}
	if (!background || background === 'transparent') return 'transparent';
	return background;
}

async function loadCached(glbUrl, { maxBytes, animationUrl, glbBytes = null }) {
	// Caller-held bytes have no stable URL to key on, and the caller (a thumbnail
	// backfill, one render per model) never asks for the same model twice, so
	// they load uncached.
	if (glbBytes) {
		const bytes = suppliedModelBytes(glbBytes, { maxBytes });
		return AvatarModel.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
	}
	const key = `${glbUrl}|${animationUrl || ''}`;
	const cached = cacheGet(key);
	if (cached) return cached;

	const { bytes } = await fetchModel(glbUrl, { maxBytes });
	const model = await AvatarModel.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

	if (animationUrl) {
		const clip = await fetchModel(animationUrl, { maxBytes });
		const { loadModel } = await import('@three-ws/render');
		const source = clip.bytes.buffer.slice(clip.bytes.byteOffset, clip.bytes.byteOffset + clip.bytes.byteLength);
		const extra = await loadModel(source, { textures: false });
		model.addClips(extra.animations);
	}

	cachePut(key, model);
	return model;
}

/**
 * Retarget a serialized AnimationClip onto a cached model, once. The model
 * cache outlives a request, so re-adding the same clip on every call would
 * stack duplicates on the mixer.
 *
 * Retargeting runs through the platform's own animation engine
 * (src/animation-retarget.js, the same one the browser viewer uses), so a
 * server render and a client render of the same clip land in the same pose:
 * canonical bone mapping, A-pose/T-pose rest correction, hip-height scaling
 * and a coverage gate. @three-ws/render carries a simpler name-matching
 * retargeter of its own for standalone use; it is the fallback here, never
 * the first choice.
 *
 * Returns the playable clip name, or null when the rig cannot take the clip
 * (a non-humanoid body, or too few matching bones). A null is not an error:
 * the caller renders a turntable of the model's own pose instead, which is a
 * real render, not a failure page.
 */
async function ensureClip(model, clipJson) {
	if (!clipJson) return null;
	const clip = parseClipJson(clipJson);
	if (model.clipNames.includes(clip.name)) return clip.name;

	try {
		const { retargetClipToObject } = await import('../../src/animation-retarget.js');
		const result = retargetClipToObject(clip, model.scene);
		if (result?.clip) {
			return model.addClips([result.clip], { retarget: false }) > 0 ? result.clip.name : null;
		}
	} catch (err) {
		console.warn('[render] platform retarget unavailable, using the built-in:', err?.message || err);
	}

	return model.addClips([clip]) > 0 ? clip.name : null;
}

/**
 * Render a GLB to a PNG buffer on the CPU.
 * Signature-compatible with renderGlbToPng in ./render-glb.js.
 *
 * @param {object} opts
 * @param {string} opts.glbUrl publicly reachable URL of the .glb
 * @param {Uint8Array} [opts.glbBytes] the model itself in place of glbUrl (same byte cap)
 * @param {number} [opts.width=1200]
 * @param {number} [opts.height=630]
 * @param {string} [opts.background='#0a0a0a'] 'transparent' or a hex colour
 * @param {{inner:string,outer:string}} [opts.backdrop] radial stage, wins over background
 * @param {'full'|'bust'|'head'} [opts.focus='full']
 * @param {number} [opts.yaw=26] camera degrees around the model, 0 = front
 * @param {number} [opts.pitch=6] camera degrees above the horizon
 * @param {number} [opts.fov] vertical field of view; the renderer's 30 when omitted
 * @param {string} [opts.animationUrl] GLB of clips to retarget onto the rig
 * @param {string|number} [opts.clip] clip to pose, by name or index
 * @param {number} [opts.time=0] seconds into the clip
 * @param {'rest'|'bind'} [opts.pose='rest'] with no clip, 'rest' stands a
 *   humanoid in the thumbnail rest pose (never a T-pose); 'bind' renders the
 *   skeleton exactly as authored. Non-humanoid models render as authored either way.
 * @param {(r:{posed:boolean,mode:string}) => void} [opts.onPose] told how the
 *   still was posed, so a caller can tell a posed humanoid from a prop
 * @returns {Promise<Buffer>} PNG buffer
 */
export async function renderGlbToPngCpu({
	glbUrl,
	glbBytes = null,
	width = 1200,
	height = 630,
	background = '#0a0a0a',
	backdrop = null,
	maxBytes = DEFAULT_MAX_GLB_BYTES,
	focus = 'full',
	preset = 'studio',
	yaw = CAMERA_YAW_DEG,
	pitch = 6,
	fov,
	supersample = 2,
	animationUrl = null,
	clip = null,
	clipJson = null,
	time = 0,
	pose = 'rest',
	onPose = null,
} = {}) {
	if (!glbBytes && (!glbUrl || typeof glbUrl !== 'string')) {
		throw Object.assign(new Error('glbUrl required'), { status: 400, code: 'invalid_args' });
	}
	const model = await loadCached(glbUrl, { maxBytes, animationUrl, glbBytes });
	const frameOptions = {
		width,
		height,
		supersample,
		preset,
		focus,
		yaw,
		pitch,
		fov,
		margin: FRAME_MARGIN,
		background: backdropToBackground(background, backdrop),
	};
	return withModel(model, async () => {
		const posed = clipJson ? await ensureClip(model, clipJson) : clip;
		if (posed !== null && posed !== undefined) {
			model.play(posed);
			model.setTime(time);
			return encodePng(renderFrame(model, frameOptions));
		}
		// No clip asked for: this is a poster. Drop whatever clip an earlier
		// animated render left on the cached model, then stand it at rest.
		model.play(null);
		model.setTime(0);
		const rest = pose === 'bind' ? null : await standInRestPose(model);
		try {
			onPose?.({ posed: Boolean(rest?.posed), mode: rest ? rest.mode : 'bind' });
			return encodePng(renderFrame(model, frameOptions));
		} finally {
			rest?.restore();
		}
	});
}

/**
 * Render a clip to its raw frame list. Shared by the APNG and GIF encoders so
 * both draw exactly the same frames.
 */
async function renderClipFrames({
	glbUrl,
	width,
	height,
	background,
	backdrop,
	maxBytes,
	focus,
	preset,
	yaw,
	pitch,
	supersample,
	animationUrl,
	clip,
	clipJson,
	frames,
	fps,
	spin,
	startTime,
	minSpin,
}) {
	if (!glbUrl || typeof glbUrl !== 'string') {
		throw Object.assign(new Error('glbUrl required'), { status: 400, code: 'invalid_args' });
	}
	const model = await loadCached(glbUrl, { maxBytes, animationUrl });
	return withModel(model, async () => {
		const playable = clipJson ? await ensureClip(model, clipJson) : clip;
		return renderFrames(model, {
			width,
			height,
			supersample,
			preset,
			focus,
			yaw,
			pitch,
			margin: FRAME_MARGIN,
			background: backdropToBackground(background, backdrop),
			frames,
			fps,
			startTime,
			// A rig that cannot take the clip still animates: the turntable carries
			// the loop, so the answer is a moving avatar rather than an error.
			// minSpin 0 is for a caller that renders one turntable in chunks and
			// passes each chunk's exact share of the turn (the teams MP4).
			spin: playable ? spin : Math.max(spin, minSpin),
			clip: playable,
		});
	});
}

const CLIP_DEFAULTS = {
	width: 384,
	height: 384,
	background: 'transparent',
	backdrop: null,
	maxBytes: DEFAULT_MAX_GLB_BYTES,
	focus: 'full',
	preset: 'studio',
	yaw: CAMERA_YAW_DEG,
	pitch: 6,
	supersample: 2,
	animationUrl: null,
	clip: null,
	clipJson: null,
	frames: 24,
	fps: 20,
	spin: 0,
	startTime: 0,
	minSpin: 360,
};

/** Caller options over the defaults; an explicit undefined keeps the default. */
function clipOptions(options) {
	const given = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined));
	return { ...CLIP_DEFAULTS, ...given };
}

/**
 * Render a clip or a turntable to raw RGBA frames ({ data, width, height }),
 * for an encoder outside this module (the teams studio's MP4 turntables,
 * api/_mcp-studio/teams/turntable.js). Same options and defaults as the APNG
 * and GIF encoders below.
 *
 * @returns {Promise<{ data: Uint8Array|Uint8ClampedArray, width: number, height: number }[]>}
 */
export async function renderGlbFramesCpu(options = {}) {
	return renderClipFrames(clipOptions(options));
}

/**
 * Render an animated clip to an APNG buffer. Chromium never offered this: a
 * frame loop through a headless browser costs a paint round-trip per frame,
 * while the CPU lane reuses one decoded model across the whole sequence.
 *
 * @returns {Promise<Buffer>} animated PNG buffer
 */
export async function renderGlbToApngCpu(options = {}) {
	const opts = clipOptions(options);
	const rendered = await renderClipFrames(opts);
	return encodeApng(rendered, { fps: opts.fps });
}

/**
 * gifenc's encoder functions, however the module was loaded. gifenc 1.0.3 has
 * no "exports" map: Node ESM takes its CommonJS `main`, an esbuild bundle whose
 * export names cjs-module-lexer cannot see, so `await import('gifenc')` there
 * is only `{ default }` and the named functions are undefined ("GIFEncoder is
 * not a function"). Vite and vitest pick its ESM `module` build instead, which
 * has the named exports, so this only failed in production. Taking whichever
 * namespace carries the functions works under both.
 */
async function loadGifenc() {
	const mod = await import('gifenc');
	return typeof mod.GIFEncoder === 'function' ? mod : mod.default;
}

/**
 * Render the same clip to an animated GIF. GIF is the format design tools
 * accept as moving media where they refuse an APNG (Canva takes it as a video
 * asset, Adobe Express through addAnimatedImage). Each frame gets its own
 * 256-colour palette; a transparent background is kept as one-bit alpha, the
 * most GIF can express.
 *
 * @returns {Promise<Buffer>} GIF89a buffer, looping forever
 */
export async function renderGlbToGifCpu(options = {}) {
	const opts = clipOptions(options);
	const rendered = await renderClipFrames(opts);
	const { GIFEncoder, quantize, applyPalette } = await loadGifenc();
	const gif = GIFEncoder();
	// GIF delays are in hundredths of a second, so 1000/fps rounds to the
	// nearest 10 ms: the encoder cannot express anything finer.
	const delay = Math.max(20, Math.round(1000 / opts.fps / 10) * 10);
	const transparent = opts.background === 'transparent';
	for (const frame of rendered) {
		const { data, width, height } = frame;
		const palette = quantize(data, 256, transparent ? { format: 'rgba4444', oneBitAlpha: true } : {});
		const index = applyPalette(data, palette, transparent ? 'rgba4444' : 'rgb565');
		const transparentIndex = transparent ? palette.findIndex((c) => c[3] === 0) : -1;
		gif.writeFrame(index, width, height, {
			palette,
			delay,
			repeat: 0,
			dispose: transparent ? 2 : -1,
			transparent: transparentIndex >= 0,
			transparentIndex: Math.max(0, transparentIndex),
		});
	}
	gif.finish();
	return Buffer.from(gif.bytes());
}
