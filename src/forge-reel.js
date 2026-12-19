/**
 * Forge Reel: turn a forged model into shareable media without leaving the page.
 *
 * A text-to-3D site normally hands back a GLB and stops there. That is the
 * wrong last mile: almost nobody's next step is "open Blender", it is "show
 * someone". Cinema mode already gave /forge a clean fullscreen turntable, but
 * it still assumed the user owned a screen recorder, knew how to crop it, and
 * would accept whatever framerate their capture tool felt like.
 *
 * This module removes that detour. It renders its own cinematic pass over the
 * model and hands back three real files:
 *
 *   - a looping video: frame-exact H.264 MP4 through WebCodecs wherever the
 *     browser has an encoder, a real-time MediaRecorder take where it does not
 *     (see chooseReelEncoder), and the two stills alone where neither exists
 *   - a hero still on the reel's backdrop
 *   - the same hero frame as a transparent PNG cutout, for decks and sites
 *
 * Everything runs client side: no upload, no queue, no worker, no server cost.
 *
 * Why its own renderer rather than recording the page's <model-viewer>: that
 * component runs one shared WebGL canvas across every viewer on the page and
 * moves it between shadow roots as visibility changes, so a canvas stream taken
 * from it can silently carry zero frames while still reporting a clean
 * recording. Owning the canvas also means the output resolution is exactly what
 * the user picked instead of whatever the layout and pixel ratio happened to
 * be, the shot is paced to a fixed timestep so a slow machine produces the same
 * video as a fast one, and the page underneath never gets hijacked mid-take.
 * The look is not a reimplementation either: lighting, tone mapping and the
 * ground shadow all come from src/shared/cinematic-render.js, the same module
 * behind /irl and the avatar viewers.
 *
 * The pure pieces (shot tracks, the sampler, framing maths, codec choice,
 * filenames) are exported and covered by tests/forge-reel.test.js and
 * tests/forge-reel-presets.test.js. renderReelVideo renders one camera move to
 * a video with no dialog, for callers with their own UI (the Forge Workflows
 * Video node). The mount is DOM guarded so importing this file in Node is safe.
 */

import { t as ft } from './forge-i18n.js';
import { createModelStage, sampleTrack, fitRadius } from './shared/model-stage.js';
import { renderSpecFrame, fitTrack } from './shared/spec-sheet.js';

// The track sampler and framing maths live with the shared stage; re-exported
// so the reel's public surface (and tests/forge-reel.test.js) is unchanged.
export { sampleTrack, fitRadius };

/** Frames per second the reel is rendered and encoded at. */
export const REEL_FPS = 30;

/**
 * Bitrate for the real-time MediaRecorder fallback, scaled to the frame: about
 * a quarter of a bit per pixel per frame keeps a dark model on a dark backdrop
 * free of banding (7 Mbps at 720p) while a 12 second take stays small enough
 * for chat apps with upload caps. The WebCodecs path uses mediabunny's
 * per-codec QUALITY_HIGH instead, which already accounts for codec efficiency.
 */
export function recorderBitrate(width, height, fps = REEL_FPS) {
	return Math.round(Math.max(1, width * height * fps * 0.25) / 100_000) * 100_000 || 1_000_000;
}

/**
 * Output sizes in real pixels.
 *
 * These are the encoded dimensions, full stop. The preview inside the dialog is
 * scaled with CSS, which changes what the user sees and not what gets written.
 */
export const REEL_ASPECTS = [
	{ id: 'wide', label: '16:9', hint: 'Landscape, for sites and decks', width: 1280, height: 720 },
	{ id: 'square', label: '1:1', hint: 'Square, for link previews', width: 1000, height: 1000 },
	{ id: 'tall', label: '9:16', hint: 'Vertical, for phone video', width: 720, height: 1280 },
];

/** Reel lengths offered. Short is the default: most people rewatch, few wait. */
export const REEL_DURATIONS = [4, 8, 12];

/**
 * Camera tracks.
 *
 * A keyframe is `{ t, theta, phi, radius, fov }`:
 *   t       0..1 position along the reel
 *   theta   yaw in degrees, allowed to exceed 360 so a spin reads as a spin
 *   phi     polar angle in degrees (90 is eye level, smaller looks down)
 *   radius  multiple of the model's own framed distance, so scale is irrelevant
 *   fov     multiple of the base field of view
 *
 * `ease` names the curve used to reach that keyframe from the previous one.
 * `heroT` marks the moment the stills are taken: the frame the shot was built
 * to arrive at. `loop` marks a shot whose last keyframe is its first again, so
 * the video repeats without a seam (see reelFrameT).
 */
export const REEL_PRESETS = [
	{
		id: 'turntable',
		label: 'Turntable',
		blurb: 'One clean revolution. Loops seamlessly, reads as a product shot.',
		heroT: 0.12,
		loop: true,
		track: [
			{ t: 0, theta: 0, phi: 78, radius: 1, fov: 1, ease: 'linear' },
			{ t: 1, theta: 360, phi: 78, radius: 1, fov: 1, ease: 'linear' },
		],
	},
	{
		id: 'hero',
		label: 'Hero push',
		blurb: 'Opens wide, pushes in, settles on a three-quarter hero angle.',
		heroT: 1,
		track: [
			{ t: 0, theta: -58, phi: 88, radius: 1.55, fov: 1.14, ease: 'linear' },
			{ t: 0.55, theta: -16, phi: 72, radius: 1.02, fov: 1, ease: 'out' },
			{ t: 1, theta: 16, phi: 68, radius: 0.95, fov: 0.95, ease: 'inout' },
		],
	},
	{
		id: 'spec',
		label: 'Spec sheet',
		blurb: 'Wireframe first, then the surface sweeps in, with the real face count, texture maps and source image on screen.',
		heroT: 0.82,
		minDuration: 8,
		overlay: 'spec',
		track: [
			{ t: 0, theta: -42, phi: 80, radius: 1.12, fov: 1, ease: 'linear' },
			{ t: 0.5, theta: 18, phi: 74, radius: 1.02, fov: 1, ease: 'inout' },
			{ t: 1, theta: 78, phi: 70, radius: 0.98, fov: 0.97, ease: 'inout' },
		],
	},
	{
		id: 'reveal',
		label: 'Low reveal',
		blurb: 'Rises from below the horizon into the hero angle. Good for props.',
		heroT: 1,
		track: [
			{ t: 0, theta: 200, phi: 104, radius: 1.4, fov: 1.1, ease: 'linear' },
			{ t: 0.55, theta: 300, phi: 84, radius: 1.08, fov: 1, ease: 'out' },
			{ t: 1, theta: 382, phi: 70, radius: 1, fov: 0.96, ease: 'inout' },
		],
	},
	{
		id: 'orbit_rise',
		get label() {
			return ft('forge.reel.orbit_rise_label', 'Orbit and rise');
		},
		get blurb() {
			return ft('forge.reel.orbit_rise_blurb', 'One full orbit that climbs from eye level to a high three-quarter view.');
		},
		// Constant speed like the turntable: an eased full turn in 4 s peaks at
		// three times that rate mid-shot, which reads as a whip, not an orbit.
		heroT: 1,
		track: [
			{ t: 0, theta: 0, phi: 88, radius: 1.06, fov: 1, ease: 'linear' },
			{ t: 1, theta: 360, phi: 54, radius: 1.02, fov: 0.98, ease: 'linear' },
		],
	},
	{
		id: 'push_in',
		get label() {
			return ft('forge.reel.push_in_label', 'Push in');
		},
		get blurb() {
			return ft('forge.reel.push_in_blurb', 'A straight dolly from a wide establishing frame to a close three-quarter view.');
		},
		heroT: 1,
		track: [
			{ t: 0, theta: 28, phi: 80, radius: 1.7, fov: 1.08, ease: 'linear' },
			{ t: 1, theta: 28, phi: 77, radius: 0.9, fov: 0.96, ease: 'inout' },
		],
	},
];

/** HUD and wireframe colour for the spec sheet shot. */
export const SPEC_ACCENT = '#5cc8ff';

/**
 * The reel length to use for a preset: a preset that needs time to tell its
 * story (the spec sheet's wire, sweep and surface beats) raises a shorter pick
 * to its minimum rather than cramming three beats into four seconds.
 */
export function durationFor(preset, seconds) {
	const min = Number(preset?.minDuration) || 0;
	const pick = Number(seconds) || REEL_DURATIONS[0];
	if (pick >= min) return pick;
	return REEL_DURATIONS.find((d) => d >= min) || REEL_DURATIONS[REEL_DURATIONS.length - 1];
}

/**
 * How many frames a reel contains.
 *
 * The reel is rendered frame by frame rather than "for N seconds", so a slow
 * machine produces the same file as a fast one instead of a shorter, jerkier
 * take. At least two frames, or there is no motion to encode.
 */
export function reelFrameCount(seconds, fps = REEL_FPS) {
	return Math.max(2, Math.round((Number(seconds) || 0) * fps));
}

/**
 * Where along the shot frame `i` of `frames` sits.
 *
 * A looping shot ends one step before t=1, because t=1 is the same picture as
 * t=0 and showing it twice stutters every time the video repeats. A shot that
 * settles somewhere (Hero push, Low reveal) ends exactly on t=1, so its last
 * frame is the arrival it was built for.
 */
export function reelFrameT(preset, i, frames) {
	const n = Math.max(2, frames | 0);
	const t = preset?.loop ? i / n : i / (n - 1);
	return Math.min(1, Math.max(0, t));
}

// How much of the frame the model fills at the widest moment of a move.
export const REEL_FILL = 0.78;
const FRAMING_SAMPLES = 24;

/**
 * One distance scale for a whole move, from the model's real on-screen box.
 *
 * The stage's sphere fit is safe but loose: a long, flat model fills a third
 * of the frame. This samples the move, asks the stage how far the camera must
 * be for the model to fill `fill` of the frame at each moment, and returns the
 * largest of those ratios. Every keyframe then scales by the same amount
 * (scaleTrack), so the widest view fills the frame without cropping, a
 * turntable keeps one constant distance, and a push still pushes.
 * Fitting each keyframe on its own (fitTrack, for the spec sheet) would frame
 * only the angles that have keyframes and flatten a push into a hold.
 *
 * @returns {number} the multiplier, or 1 when the stage cannot measure
 */
export function framingScale(stage, track, { fill = REEL_FILL, samples = FRAMING_SAMPLES } = {}) {
	if (typeof stage?.fitSample !== 'function') return 1;
	let scale = 0;
	for (let i = 0; i <= samples; i++) {
		const sample = sampleTrack(track, i / samples);
		const fitted = stage.fitSample(sample, { fillX: fill, fillY: fill });
		const ratio = fitted.radius / sample.radius;
		if (Number.isFinite(ratio) && ratio > scale) scale = ratio;
	}
	return scale > 0 ? scale : 1;
}

/** The move with every keyframe's distance multiplied by `scale`. */
export function scaleTrack(track, scale) {
	if (scale === 1) return track;
	return track.map((kf) => ({ ...kf, radius: kf.radius * scale }));
}

/** Aspect label as it goes in a filename: 16:9 becomes 16x9. */
export function aspectTag(aspect) {
	return String(aspect?.label || aspect?.id || 'reel').replace(/:/g, 'x');
}

/**
 * Frame-exact formats, best first, for browsers with WebCodecs.
 *
 * Every frame is encoded with the timestamp the shot gives it, so the file is
 * exactly the chosen length at exactly REEL_FPS on any machine, and the MP4 is
 * written with its index up front (fast start) instead of the fragmented layout
 * MediaRecorder produces. H.264 first because it plays everywhere: phones,
 * slide tools, QuickTime and every upload form. HEVC next (Apple devices), then
 * VP9 and AV1, still in MP4 because MP4 is what upload forms accept. VP8 has no
 * MP4 mapping, so it is the one codec written as WebM.
 */
export const REEL_WEBCODECS_PLAN = [
	{ container: 'mp4', codec: 'avc', label: 'MP4 (H.264)' },
	{ container: 'mp4', codec: 'hevc', label: 'MP4 (HEVC)' },
	{ container: 'mp4', codec: 'vp9', label: 'MP4 (VP9)' },
	{ container: 'mp4', codec: 'av1', label: 'MP4 (AV1)' },
	{ container: 'webm', codec: 'vp8', label: 'WebM (VP8)' },
];

/** The codecs worth probing: every codec the plan above can use. */
export const REEL_PROBE_CODECS = [...new Set(REEL_WEBCODECS_PLAN.map((p) => p.codec))];

/**
 * Decide how this browser records the reel.
 *
 *   encodable         WebCodecs codecs that can encode at the reel's size
 *                     (probed by probeEncodableCodecs)
 *   recorderSupports  MediaRecorder.isTypeSupported, or undefined without one
 *
 * Returns `{ path: 'webcodecs', container, codec, ext, label }` when a frame
 * exact encoder exists, `{ path: 'recorder', mime, ext, label }` for the
 * real-time MediaRecorder fallback (Safari before 16.4, Firefox before 130),
 * or `{ path: 'stills' }` when the browser cannot encode video at all.
 */
export function chooseReelEncoder({ encodable = [], recorderSupports } = {}) {
	const can = new Set(Array.isArray(encodable) ? encodable : []);
	const exact = REEL_WEBCODECS_PLAN.find((p) => can.has(p.codec));
	if (exact) return { path: 'webcodecs', ...exact, ext: exact.container };
	const format = pickVideoFormat(recorderSupports);
	if (format) return { path: 'recorder', mime: format.mime, ext: format.ext, label: format.ext === 'mp4' ? 'MP4' : 'WebM' };
	return { path: 'stills' };
}

/**
 * Candidate recording formats, best first.
 *
 * MP4 is preferred because it drops straight into a slide, a phone, or a post
 * without conversion. Chrome gained MP4 recording only recently and Safari
 * spells its codecs differently, so VP9 WebM stays as the universal floor.
 *
 * avc3 comes before avc1. avc1 writes the H.264 parameter sets once into the
 * file header, so Chrome's muxer warns on every recording that they must not
 * change; avc3 repeats them in the stream, which every player decodes.
 */
export const REEL_MIME_CANDIDATES = [
	{ mime: 'video/mp4;codecs=avc3.42E01E', ext: 'mp4' },
	{ mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
	{ mime: 'video/mp4', ext: 'mp4' },
	{ mime: 'video/webm;codecs=vp9', ext: 'webm' },
	{ mime: 'video/webm;codecs=vp8', ext: 'webm' },
	{ mime: 'video/webm', ext: 'webm' },
];

/**
 * Pick the first candidate the browser will actually encode.
 *
 * `isSupported` is injected so the choice is testable without a MediaRecorder.
 * Returns null when nothing is supported, which is a real state: the caller
 * falls back to stills instead of pretending a recording happened.
 */
export function pickVideoFormat(isSupported, candidates = REEL_MIME_CANDIDATES) {
	if (typeof isSupported !== 'function') return null;
	for (const candidate of candidates) {
		try {
			if (isSupported(candidate.mime)) return candidate;
		} catch {
			// A browser that throws on an unknown codec string is saying "no".
		}
	}
	return null;
}

/**
 * Drive a real-time (MediaRecorder) take: draw the shot against the wall clock.
 *
 * A recorder stamps each frame with the moment it was captured, so the shot has
 * to be timed by the clock, not by a frame counter. Each pass works out which
 * frame is due from the elapsed time and draws it if it has not been drawn yet:
 * a device faster than realtime draws every frame, a slower one skips frames
 * and still finishes on time, so the file is always the length the user chose.
 * It waits for a display frame after every pass, which is what lets the canvas
 * stream capture the draw and keeps the page (and its progress bar) responsive.
 *
 * Used only where WebCodecs is missing; renderWebCodecs() is frame exact.
 */
export async function runPacedFrames({ frames, fps = REEL_FPS, now, waitFrame, draw, isCancelled = () => false, onFrame }) {
	const startedAt = now();
	let last = -1;
	let drawn = 0;
	while (!isCancelled()) {
		const due = Math.floor(((now() - startedAt) * fps) / 1000);
		if (due >= frames) break;
		if (due !== last) {
			last = due;
			draw(due / frames, due);
			drawn++;
			onFrame?.(due, frames);
		}
		await waitFrame();
	}
	return { drawn };
}

/**
 * Build the download filename for one reel artefact.
 *
 * Keeps the model's own name so a folder of downloads stays sorted next to the
 * GLB it came from, and strips anything a filesystem would object to.
 */
export function reelFilename(base, presetId, kind, ext) {
	const safe =
		String(base || 'forge')
			.replace(/\.[a-z0-9]+$/i, '')
			.replace(/[^\w.-]+/g, '-')
			.replace(/-{2,}/g, '-')
			.replace(/^-|-$/g, '')
			.slice(0, 64) || 'forge';
	return `${safe}-${presetId}-${kind}.${ext}`;
}

/** Human file size for the result panel. Bytes are never the useful unit here. */
export function formatBytes(bytes) {
	const n = Number(bytes) || 0;
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
	return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

// ---------------------------------------------------------------------------
// Encoding, shared by the Reel dialog and the headless render below
// ---------------------------------------------------------------------------

/**
 * Frame-exact encode through WebCodecs (mediabunny drives VideoEncoder and
 * writes the container). Every frame carries the timestamp the shot gives it,
 * so the file is the chosen length at exactly REEL_FPS no matter how fast the
 * machine renders, and the MP4 index goes up front so phones and upload forms
 * can read it without downloading the whole file first.
 *
 * `draw(i)` puts frame i on `canvas`. Resolves the file as a Blob, or null when
 * `isCancelled` turned true part way.
 */
async function encodeWebCodecs({ canvas, plan, frames, draw, isCancelled = () => false, onFrame, onFinishing }) {
	const { Output, BufferTarget, CanvasSource, Mp4OutputFormat, WebMOutputFormat, QUALITY_HIGH } = await import('mediabunny');
	const output = new Output({
		format: plan.container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
		target: new BufferTarget(),
	});
	const source = new CanvasSource(canvas, {
		codec: plan.codec,
		bitrate: QUALITY_HIGH,
		keyFrameInterval: 2,
		latencyMode: 'quality',
	});
	output.addVideoTrack(source, { frameRate: REEL_FPS });

	const dt = 1 / REEL_FPS;
	try {
		await output.start();
		for (let i = 0; i < frames && !isCancelled(); i++) {
			draw(i);
			await source.add(i * dt, dt);
			onFrame?.(i + 1, frames);
			await yieldToPage();
		}
		if (isCancelled()) {
			await output.cancel();
			return null;
		}
		onFinishing?.();
		await output.finalize();
	} catch (err) {
		await output.cancel().catch(() => {});
		throw err;
	}
	const mime = (await output.getMimeType()).split(';')[0];
	return new Blob([output.target.buffer], { type: mime });
}

/**
 * Real-time fallback for browsers without WebCodecs (Safari before 16.4,
 * Firefox before 130): stream the canvas into MediaRecorder, timed by the wall
 * clock through runPacedFrames so the take keeps its length. Resolves a Blob,
 * or null when cancelled or when the recorder handed over nothing.
 */
async function encodeRecorder({ canvas, plan, frames, width, height, draw, isCancelled = () => false, onFrame }) {
	const stream = canvas.captureStream(0);
	const track = stream.getVideoTracks()[0];
	const recorder = new MediaRecorder(stream, {
		mimeType: plan.mime,
		videoBitsPerSecond: recorderBitrate(width, height),
	});
	const chunks = [];
	recorder.ondataavailable = (event) => {
		if (event.data && event.data.size > 0) chunks.push(event.data);
	};
	const finished = new Promise((resolve) => {
		recorder.onstop = () => resolve();
	});

	// The opening frame is on the canvas before the recorder starts, so the
	// first frame of the file is the shot, never a blank canvas.
	draw(0);
	await nextFrame();

	recorder.start(250);
	await runPacedFrames({
		frames,
		now: () => performance.now(),
		waitFrame: nextFrame,
		isCancelled,
		draw: (_t, i) => {
			draw(i);
			track.requestFrame?.();
		},
		onFrame: (i) => onFrame?.(i + 1, frames),
	});

	// Flush before tearing the stream down. Killing the tracks first drops
	// whatever the encoder had not handed over yet, which reads as a
	// successful recording that produced no file.
	recorder.stop();
	await finished;
	for (const t of stream.getTracks()) t.stop();

	if (isCancelled() || chunks.length === 0) return null;
	return new Blob(chunks, { type: plan.mime.split(';')[0] });
}

/** A Reel render that could not produce a video, with a code the caller can act on. */
export class ReelRenderError extends Error {
	constructor(code, message, options) {
		super(message, options);
		this.name = 'ReelRenderError';
		this.code = code;
	}
}

/**
 * Render one camera move of a model to a video file in this browser, with no
 * dialog: the same stage, encoder choice and frame-exact pacing as the Reel
 * dialog, for callers that own their own UI (the Forge Workflows Video node).
 *
 * @param {object} opts
 * @param {string} opts.modelUrl   GLB URL the browser can read (https, same-origin or blob:)
 * @param {string} [opts.presetId] a REEL_PRESETS id without an overlay
 * @param {number} [opts.seconds]  clip length; any whole number of seconds renders
 * @param {string} [opts.aspectId] a REEL_ASPECTS id
 * @param {AbortSignal} [opts.signal]
 * @param {(p: { phase: 'stage'|'frames'|'finishing', frame?: number, frames?: number }) => void} [opts.onProgress]
 * @returns {Promise<{ blob: Blob, mime: string, ext: string, label: string, path: string, fellBack: boolean, frames: number, seconds: number, width: number, height: number }>}
 */
export async function renderReelVideo({ modelUrl, presetId = 'turntable', seconds = REEL_DURATIONS[0], aspectId = 'wide', signal, onProgress } = {}) {
	const preset = REEL_PRESETS.find((p) => p.id === presetId && !p.overlay);
	if (!preset) throw new ReelRenderError('preset', ft('forge.reel.error_preset', 'There is no "{{preset}}" camera move.', { preset: presetId }));
	const aspect = REEL_ASPECTS.find((a) => a.id === aspectId) || REEL_ASPECTS[0];
	const cancelled = () => Boolean(signal?.aborted);
	const abortError = () => new DOMException('Cancelled', 'AbortError');

	onProgress?.({ phase: 'stage' });
	const planned = probeEncodableCodecs(aspect).then((encodable) => chooseReelEncoder({ encodable, recorderSupports: recorderSupport() }));
	let stage;
	try {
		stage = await createModelStage(modelUrl, aspect);
	} catch (err) {
		throw new ReelRenderError('load', ft('forge.reel.error_load', 'The model could not be loaded for rendering: {{reason}}.', { reason: err?.message || 'unreadable GLB' }), { cause: err });
	}
	try {
		const plan = await planned;
		if (cancelled()) throw abortError();
		if (plan.path === 'stills') {
			throw new ReelRenderError('no_encoder', ft(
					'forge.reel.error_no_encoder',
					'This browser cannot encode video. Open the workflow in a current Chrome, Edge, Safari or Firefox to render the clip.',
				));
		}
		const length = durationFor(preset, seconds);
		const frames = reelFrameCount(length);
		stage.setBackdrop(true);
		const track = scaleTrack(preset.track, framingScale(stage, preset.track));
		const draw = (i) => {
			stage.setCamera(sampleTrack(track, reelFrameT(preset, i, frames)));
			stage.render();
		};
		const onFrame = (frame) => onProgress?.({ phase: 'frames', frame, frames });
		const recordWith = (recorderPlan) =>
			encodeRecorder({ canvas: stage.canvas, plan: recorderPlan, frames, width: aspect.width, height: aspect.height, draw, isCancelled: cancelled, onFrame });

		let used = plan;
		let fellBack = false;
		let blob;
		if (plan.path === 'webcodecs') {
			try {
				blob = await encodeWebCodecs({ canvas: stage.canvas, plan, frames, draw, isCancelled: cancelled, onFrame, onFinishing: () => onProgress?.({ phase: 'finishing' }) });
			} catch (err) {
				if (cancelled()) throw abortError();
				const fallback = chooseReelEncoder({ recorderSupports: recorderSupport() });
				if (fallback.path !== 'recorder') {
					throw new ReelRenderError('encode', ft('forge.reel.error_encode', 'The video encoder failed on this machine: {{reason}}.', { reason: err?.message || 'unknown error' }), { cause: err });
				}
				used = fallback;
				fellBack = true;
				blob = await recordWith(fallback);
			}
		} else {
			blob = await recordWith(plan);
		}
		if (cancelled()) throw abortError();
		if (!blob || blob.size === 0) {
			throw new ReelRenderError('encode', ft(
					'forge.reel.error_no_frames',
					'The video encoder produced no frames on this machine. A current Chrome, Edge, Safari or Firefox records the video reliably.',
				));
		}
		return { blob, mime: blob.type, ext: used.ext, label: used.label, path: used.path, fellBack, frames, seconds: length, width: aspect.width, height: aspect.height };
	} finally {
		stage.dispose();
	}
}

// ---------------------------------------------------------------------------
// Mount
// ---------------------------------------------------------------------------

function mountForgeReel() {
	const viewer = document.getElementById('viewer');
	const download = document.getElementById('download');
	const cinema = document.getElementById('cinema');
	const resultPanel = document.getElementById('state-result');
	if (!viewer || !resultPanel || !download) return;

	injectStyles();

	const trigger = document.createElement('button');
	trigger.type = 'button';
	trigger.className = 'btn btn--ghost reel-trigger';
	trigger.id = 'reel-open';
	trigger.title = 'Reel: render a cinematic video and stills of this model (R)';
	trigger.setAttribute('aria-haspopup', 'dialog');
	trigger.innerHTML = `${ICON_REEL}Reel`;
	if (cinema && cinema.parentNode) cinema.parentNode.insertBefore(trigger, cinema);
	else download.parentNode.insertBefore(trigger, download);

	const dialog = document.createElement('div');
	dialog.className = 'reel-dialog';
	dialog.setAttribute('role', 'dialog');
	dialog.setAttribute('aria-modal', 'true');
	dialog.setAttribute('aria-label', 'Render a reel of this model');
	dialog.hidden = true;
	dialog.innerHTML = dialogMarkup();
	document.body.appendChild(dialog);

	const el = {
		panel: dialog.querySelector('.reel-panel'),
		close: dialog.querySelector('.reel-close'),
		setup: dialog.querySelector('.reel-setup'),
		presets: dialog.querySelector('.reel-presets'),
		aspects: dialog.querySelector('.reel-aspects'),
		durations: dialog.querySelector('.reel-durations'),
		start: dialog.querySelector('.reel-start'),
		summary: dialog.querySelector('.reel-summary'),
		working: dialog.querySelector('.reel-working'),
		workingTitle: dialog.querySelector('.reel-working-title'),
		stage: dialog.querySelector('.reel-stage'),
		bar: dialog.querySelector('.reel-bar-fill'),
		barTrack: dialog.querySelector('.reel-bar'),
		clock: dialog.querySelector('.reel-clock'),
		cancel: dialog.querySelector('.reel-cancel'),
		done: dialog.querySelector('.reel-done'),
		video: dialog.querySelector('.reel-video'),
		files: dialog.querySelector('.reel-files'),
		again: [...dialog.querySelectorAll('.reel-again')],
		error: dialog.querySelector('.reel-error-panel'),
		errorText: dialog.querySelector('.reel-error-text'),
	};

	const choice = { preset: REEL_PRESETS[0], aspect: REEL_ASPECTS[0], duration: REEL_DURATIONS[0] };
	// What Forge told us about the model on screen: the engine that made it and
	// the single image it was rebuilt from. Keyed by GLB URL so a gallery model
	// opened later never inherits a previous generation's source image.
	let provenance = null;
	document.addEventListener('forge:model-ready', (event) => {
		const d = event.detail || {};
		provenance = d.glbUrl ? { glbUrl: d.glbUrl, engine: d.engine || null, source: d.source || null } : null;
	});
	let busy = false;
	let cancelled = false;
	let lastFocus = null;
	let stage = null;
	let stageUrl = null;
	const artefacts = [];
	// The spec sheet composites the HUD over the stage on this 2D canvas.
	let composite = null;
	let spec = null;

	// Encoder plans per output size (see encoderPlan) and the summary line's
	// latest request. Declared before the first syncSummary() below, which
	// reads them during mount.
	const plans = new Map();
	const resolvedPlans = new Map();
	let summaryTicket = 0;

	buildChoiceRow(el.presets, REEL_PRESETS, 'preset');
	buildChoiceRow(el.aspects, REEL_ASPECTS, 'aspect');
	buildDurationRow(el.durations);
	syncSummary();

	function buildChoiceRow(host, items, kind) {
		for (const item of items) {
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'reel-chip';
			b.dataset.id = item.id;
			b.setAttribute('aria-pressed', String(item.id === choice[kind].id));
			b.innerHTML = `<span class="reel-chip-label">${escapeHtml(item.label)}</span><span class="reel-chip-hint">${escapeHtml(item.blurb || item.hint || '')}</span>`;
			b.addEventListener('click', () => {
				choice[kind] = item;
				for (const sib of host.querySelectorAll('.reel-chip')) {
					sib.setAttribute('aria-pressed', String(sib.dataset.id === item.id));
				}
				if (kind === 'preset') syncDurations();
				syncSummary();
			});
			host.appendChild(b);
		}
	}

	function buildDurationRow(host) {
		for (const seconds of REEL_DURATIONS) {
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'reel-chip is-compact';
			b.dataset.id = String(seconds);
			b.setAttribute('aria-pressed', String(seconds === choice.duration));
			b.innerHTML = `<span class="reel-chip-label">${seconds}s</span>`;
			b.addEventListener('click', () => {
				choice.duration = seconds;
				syncDurations();
				syncSummary();
			});
			host.appendChild(b);
		}
	}

	// Lengths shorter than the chosen shot's minimum are disabled, and a pick
	// below it is raised, so the chips always show the length that will render.
	function syncDurations() {
		const min = Number(choice.preset.minDuration) || 0;
		choice.duration = durationFor(choice.preset, choice.duration);
		for (const chip of el.durations.querySelectorAll('.reel-chip')) {
			const seconds = Number(chip.dataset.id);
			chip.disabled = seconds < min;
			chip.title = chip.disabled ? `${choice.preset.label} needs at least ${min}s` : '';
			chip.setAttribute('aria-pressed', String(seconds === choice.duration));
		}
	}

	// How this browser will record, per output size. Probing WebCodecs is
	// async (the encoder is asked about the exact size), so each size is asked
	// once and the answer kept for the rest of the visit.
	function encoderPlan(aspect = choice.aspect) {
		const key = `${aspect.width}x${aspect.height}`;
		if (!plans.has(key)) {
			const plan = probeEncodableCodecs(aspect).then((encodable) => {
				const chosen = chooseReelEncoder({ encodable, recorderSupports: recorderSupport() });
				resolvedPlans.set(key, chosen);
				return chosen;
			});
			plans.set(key, plan);
		}
		return plans.get(key);
	}

	function syncSummary() {
		const ticket = ++summaryTicket;
		const aspect = choice.aspect;
		const known = resolvedPlans.get(`${aspect.width}x${aspect.height}`);
		if (known) {
			el.summary.textContent = summaryText(known);
			return;
		}
		el.summary.textContent = `${aspect.width} by ${aspect.height}. Checking which video formats this browser can encode.`;
		encoderPlan(aspect).then((plan) => {
			if (ticket === summaryTicket) el.summary.textContent = summaryText(plan);
		});
	}

	function summaryText(plan) {
		const { width, height } = choice.aspect;
		const seconds = durationFor(choice.preset, choice.duration);
		if (plan.path === 'webcodecs') {
			return `${width} by ${height} ${plan.label}, ${seconds}s at ${REEL_FPS}fps, every frame exact, plus two PNG stills.`;
		}
		if (plan.path === 'recorder') {
			return `${width} by ${height} ${plan.label}, ${seconds}s at ${REEL_FPS}fps, recorded in real time, plus two PNG stills. Keep this tab in front while it records.`;
		}
		return 'This browser cannot encode video, so Reel will render the two PNG stills only.';
	}

	// ---- open / close -----------------------------------------------------

	function open() {
		if (busy) return;
		lastFocus = document.activeElement;
		resetArtefacts();
		showStep('setup');
		dialog.hidden = false;
		requestAnimationFrame(() => dialog.classList.add('is-open'));
		syncSummary();
		el.start.focus();
		document.addEventListener('keydown', onDialogKey, true);
	}

	function close() {
		if (busy) {
			cancelled = true;
			return;
		}
		dialog.classList.remove('is-open');
		document.removeEventListener('keydown', onDialogKey, true);
		const hide = () => {
			dialog.hidden = true;
		};
		if (prefersReducedMotion()) hide();
		else setTimeout(hide, 180);
		if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
	}

	function onDialogKey(event) {
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
			return;
		}
		if (event.key !== 'Tab' || dialog.hidden) return;
		const focusables = [...el.panel.querySelectorAll(FOCUSABLE)].filter(
			(node) => !node.disabled && node.offsetParent !== null,
		);
		if (focusables.length === 0) return;
		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}

	function showStep(step) {
		el.setup.hidden = step !== 'setup';
		el.working.hidden = step !== 'working';
		el.done.hidden = step !== 'done';
		el.error.hidden = step !== 'error';
	}

	function resetArtefacts() {
		for (const a of artefacts.splice(0)) URL.revokeObjectURL(a.url);
		el.files.textContent = '';
		el.video.removeAttribute('src');
		el.video.hidden = false;
	}

	trigger.addEventListener('click', open);
	el.close.addEventListener('click', close);
	for (const button of el.again) button.addEventListener('click', () => showStep('setup'));
	el.cancel.addEventListener('click', () => {
		cancelled = true;
	});
	dialog.addEventListener('click', (event) => {
		if (event.target === dialog) close();
	});
	el.start.addEventListener('click', () => {
		run().catch(fail);
	});

	// `R` mirrors cinema mode's `F`. Ignored while typing, and only while a
	// result is actually on screen.
	document.addEventListener('keydown', (event) => {
		if (event.key !== 'r' && event.key !== 'R') return;
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		if (isTypingTarget(event.target)) return;
		if (resultPanel.classList.contains('is-hidden')) return;
		if (!dialog.hidden) return;
		event.preventDefault();
		open();
	});

	// ---- the render --------------------------------------------------------

	async function run() {
		const modelUrl = viewer.getAttribute('src');
		if (!modelUrl) {
			fail(new Error('No model is loaded in the viewer yet'));
			return;
		}

		busy = true;
		cancelled = false;
		trigger.disabled = true;
		resetArtefacts();
		showStep('working');
		setPhase('Preparing the stage', true);

		try {
			const [plan] = await Promise.all([encoderPlan(), ensureStage(modelUrl)]);
			if (cancelled) return void abandon();
			await prepareSpec(modelUrl);
			if (cancelled) return void abandon();

			const outcome = await renderBestVideo(plan);
			if (cancelled) return void abandon();
			if (outcome.video) addArtefact('Video', outcome.video.blob, outcome.video.filename);

			setPhase('Capturing stills', true);
			for (const still of await renderStills()) {
				addArtefact(still.label, still.blob, still.filename);
			}

			if (cancelled && artefacts.length === 0) return void abandon();
			present(plan, outcome);
		} finally {
			busy = false;
			trigger.disabled = false;
		}
	}

	/**
	 * Render the video by the best path this browser has, falling back one
	 * rung when an encoder that claimed support fails mid-take (a GPU encoder
	 * that refuses the stream, a driver that drops frames). The fallback is
	 * reported in the result so the note can say what happened.
	 */
	async function renderBestVideo(plan) {
		if (plan.path === 'webcodecs') {
			try {
				return { video: await renderWebCodecs(plan), fellBack: false };
			} catch (err) {
				if (cancelled) return { video: null, fellBack: false };
				const fallback = chooseReelEncoder({ recorderSupports: recorderSupport() });
				if (fallback.path !== 'recorder') return { video: null, fellBack: true, error: err };
				return { video: await renderRecorder(fallback), fellBack: true, error: err };
			}
		}
		if (plan.path === 'recorder') return { video: await renderRecorder(plan), fellBack: false };
		return { video: null, fellBack: false };
	}

	function abandon() {
		resetArtefacts();
		showStep('setup');
	}

	function fail(err) {
		busy = false;
		trigger.disabled = false;
		showStep('error');
		el.errorText.textContent = `${err?.message || err}. Your model and its GLB download are untouched; try a shorter reel or a smaller aspect.`;
	}

	/**
	 * Build the stage once per model, and resize it per aspect afterwards.
	 *
	 * Re-parsing a multi-megabyte GLB for every take would be the single
	 * slowest thing this feature does, so the parsed scene is kept for as long
	 * as the viewer is showing the same model.
	 */
	async function ensureStage(modelUrl) {
		if (stage && stageUrl === modelUrl) {
			stage.resize(choice.aspect.width, choice.aspect.height);
			return;
		}
		stage?.dispose();
		stage = await createModelStage(modelUrl, choice.aspect);
		stageUrl = modelUrl;
		el.stage.textContent = '';
		el.stage.appendChild(stage.canvas);
	}

	/**
	 * Spec sheet setup: read the mesh's real numbers and load the source image.
	 * Plain shots clear it, so the stage canvas is recorded directly.
	 */
	async function prepareSpec(modelUrl) {
		if (choice.preset.overlay !== 'spec') {
			spec = null;
			el.stage.replaceChildren(stage.canvas);
			return;
		}
		const known = provenance && provenance.glbUrl === modelUrl ? provenance : null;
		const source = known?.source?.url ? await loadSourceImage(known.source.url) : null;
		spec = {
			track: fitTrack(stage, choice.preset.track),
			stats: stage.inspect(),
			engine: known?.engine || null,
			source: source ? { image: source, kind: known.source.kind } : null,
		};
		composite = composite || document.createElement('canvas');
		composite.width = choice.aspect.width;
		composite.height = choice.aspect.height;
		el.stage.replaceChildren(composite);
	}

	function outputCanvas() {
		return spec ? composite : stage.canvas;
	}

	// The chosen move framed to this model at this aspect, measured once per
	// preset, aspect and stage rather than on every frame.
	let framed = { key: '', stage: null, track: null };
	function framedTrack() {
		const key = `${choice.preset.id}|${choice.aspect.id}`;
		if (framed.key !== key || framed.stage !== stage) {
			framed = { key, stage, track: scaleTrack(choice.preset.track, framingScale(stage, choice.preset.track)) };
		}
		return framed.track;
	}

	// One frame of the shot at time t, drawn onto the canvas being recorded.
	function drawFrame(t, { backdrop = true } = {}) {
		if (!spec) {
			stage.setBackdrop(backdrop);
			stage.setCamera(sampleTrack(framedTrack(), t));
			stage.render();
			return;
		}
		renderSpecFrame(stage, composite.getContext('2d'), t, {
			...spec,
			accent: SPEC_ACCENT,
			backdrop,
		});
	}

	/** The dialog's frame-exact take (encodeWebCodecs), with its progress bar. */
	async function renderWebCodecs(plan) {
		setPhase('Rendering the reel', false);
		const frames = reelFrameCount(durationFor(choice.preset, choice.duration));
		const blob = await encodeWebCodecs({
			canvas: outputCanvas(),
			plan,
			frames,
			draw: (i) => drawFrame(reelFrameT(choice.preset, i, frames)),
			isCancelled: () => cancelled,
			onFrame: (n, total) => setProgress(n / total, `frame ${n} of ${total}`),
			onFinishing: () => setPhase('Finishing the file', true),
		});
		if (!blob) return null;
		return { blob, filename: reelFilename(baseName(), choice.preset.id, aspectTag(choice.aspect), plan.ext) };
	}

	/** The dialog's real-time take (encodeRecorder) for browsers without WebCodecs. */
	async function renderRecorder(plan) {
		setPhase('Recording the reel', false);
		const frames = reelFrameCount(durationFor(choice.preset, choice.duration));
		const blob = await encodeRecorder({
			canvas: outputCanvas(),
			plan,
			frames,
			width: choice.aspect.width,
			height: choice.aspect.height,
			draw: (i) => drawFrame(reelFrameT(choice.preset, i, frames)),
			isCancelled: () => cancelled,
			onFrame: (n, total) => setProgress(n / total, `frame ${n} of ${total}`),
		});
		if (!blob) return null;
		return { blob, filename: reelFilename(baseName(), choice.preset.id, aspectTag(choice.aspect), plan.ext) };
	}

	/**
	 * Two stills from the shot's own hero frame.
	 *
	 * The cutout is rendered rather than cropped: the same camera with the
	 * backdrop removed and the clear alpha at zero, so the transparency follows
	 * the silhouette exactly instead of a rectangle around it.
	 */
	async function renderStills() {
		const out = [];
		const hero = sampleTrack(spec?.track || framedTrack(), choice.preset.heroT);

		drawFrame(choice.preset.heroT);
		const onBackdrop = await canvasBlob(outputCanvas());
		if (onBackdrop) {
			out.push({
				label: `Hero still ${choice.aspect.label}`,
				blob: onBackdrop,
				filename: reelFilename(baseName(), choice.preset.id, `hero-${aspectTag(choice.aspect)}`, 'png'),
			});
		}

		stage.setBackdrop(false);
		stage.setCamera(hero);
		stage.render();
		const cutout = await canvasBlob(stage.canvas);
		stage.setBackdrop(true);
		if (cutout) {
			out.push({
				label: 'Transparent cutout',
				blob: cutout,
				filename: reelFilename(baseName(), choice.preset.id, `cutout-${aspectTag(choice.aspect)}`, 'png'),
			});
		}
		return out;
	}

	function setPhase(title, indeterminate) {
		el.workingTitle.textContent = title;
		el.barTrack.classList.toggle('is-indeterminate', Boolean(indeterminate));
		if (indeterminate) {
			el.bar.style.width = '100%';
			el.clock.textContent = 'Working';
			el.barTrack.removeAttribute('aria-valuenow');
		}
	}

	function setProgress(ratio, note) {
		const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
		el.bar.style.width = `${pct}%`;
		el.barTrack.setAttribute('aria-valuenow', String(pct));
		el.clock.textContent = note;
	}

	function addArtefact(label, blob, filename) {
		artefacts.push({ label, blob, filename, url: URL.createObjectURL(blob) });
	}

	function present(plan, outcome) {
		showStep('done');
		el.files.textContent = '';
		const video = artefacts.find((a) => a.label === 'Video');
		const message = resultNote(plan, outcome, Boolean(video));
		if (video) {
			el.video.hidden = false;
			el.video.src = video.url;
			el.video.play().catch(() => {
				// Autoplay refusal is fine: the controls are right there.
			});
		} else {
			el.video.hidden = true;
		}
		if (message) {
			const note = document.createElement('p');
			note.className = 'reel-note';
			note.setAttribute('role', 'status');
			note.textContent = message;
			el.files.appendChild(note);
		}

		for (const artefact of artefacts) {
			const row = document.createElement('a');
			row.className = 'reel-file';
			row.href = artefact.url;
			row.download = artefact.filename;
			row.innerHTML = `
				<span class="reel-file-kind">${escapeHtml(artefact.label)} <span class="reel-file-size">${formatBytes(artefact.blob.size)}</span></span>
				<span class="reel-file-name">${escapeHtml(artefact.filename)}</span>
				<span class="reel-file-cta">Download</span>`;
			el.files.appendChild(row);
		}
	}

	function baseName() {
		return (download.getAttribute('download') || 'forge.glb').replace(/\.glb$/i, '') || 'forge';
	}

	// A new model in the viewer invalidates the cached stage.
	new MutationObserver(() => {
		if (stageUrl && viewer.getAttribute('src') !== stageUrl) {
			stage?.dispose();
			stage = null;
			stageUrl = null;
		}
	}).observe(viewer, { attributes: true, attributeFilter: ['src'] });
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Load the model's source image for the HUD inset, CORS-clean or not at all:
 * a tainted image would make the recording canvas unreadable, so an image the
 * host will not share is skipped and the slot is simply left off.
 */
function loadSourceImage(url) {
	return new Promise((resolve) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.decoding = 'async';
		img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
		img.onerror = () => resolve(null);
		img.src = url;
	});
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Give the page a turn between encoded frames: the next display frame while
 * the tab is visible (so the progress bar paints and input is handled), or a
 * task when it is hidden, where display frames stop and a frame-exact encode
 * can keep going in the background.
 */
function yieldToPage() {
	return new Promise((resolve) => {
		let settled = false;
		const done = () => {
			if (settled) return;
			settled = true;
			document.removeEventListener('visibilitychange', done);
			resolve();
		};
		if (document.visibilityState === 'hidden') {
			const channel = new MessageChannel();
			channel.port1.onmessage = done;
			channel.port2.postMessage(null);
			return;
		}
		document.addEventListener('visibilitychange', done);
		requestAnimationFrame(done);
	});
}

/**
 * The WebCodecs codecs this browser can encode at this exact size. Empty when
 * WebCodecs is missing or the encoder module cannot load, which hands the
 * choice to the MediaRecorder fallback rather than failing the reel.
 */
async function probeEncodableCodecs({ width, height }) {
	if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return [];
	try {
		const { getFirstEncodableVideoCodec } = await import('mediabunny');
		const found = await Promise.all(
			REEL_PROBE_CODECS.map((codec) => getFirstEncodableVideoCodec([codec], { width, height }).catch(() => null)),
		);
		return found.filter(Boolean);
	} catch {
		return [];
	}
}

/** MediaRecorder's type check, or undefined where canvas recording is impossible. */
function recorderSupport() {
	if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
	if (typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
		return undefined;
	}
	return (mime) => MediaRecorder.isTypeSupported(mime);
}

/** The line under the result: what was made, and why when it is less than asked. */
export function resultNote(plan, outcome = {}, hasVideo = false) {
	if (hasVideo) {
		return outcome.fellBack
			? 'The frame-exact encoder failed on this machine, so Reel recorded the video in real time instead.'
			: '';
	}
	if (plan?.path === 'stills') {
		return 'This browser has no video encoder, so Reel saved the shot as two PNG stills. Open Forge in a current Chrome, Edge, Safari or Firefox to get the video as well.';
	}
	return 'The video encoder produced no frames on this machine, so Reel saved the shot as two PNG stills. A current Chrome, Edge, Safari or Firefox records the video reliably.';
}

const canvasBlob = (canvas) =>
	new Promise((resolve) => {
		try {
			canvas.toBlob((blob) => resolve(blob), 'image/png');
		} catch {
			resolve(null);
		}
	});

const prefersReducedMotion = () =>
	typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function isTypingTarget(node) {
	if (!node) return false;
	const tag = node.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable;
}

function escapeHtml(text) {
	return String(text).replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}

const ICON_REEL =
	'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>';

function dialogMarkup() {
	return `
	<div class="reel-panel">
		<header class="reel-head">
			<div>
				<h2 class="reel-title">Render a reel</h2>
				<p class="reel-sub">A cinematic pass over this model, rendered and encoded in your browser. Nothing is uploaded.</p>
			</div>
			<button type="button" class="reel-close" aria-label="Close">&times;</button>
		</header>

		<section class="reel-setup">
			<h3 class="reel-legend">Shot</h3>
			<div class="reel-presets reel-row"></div>
			<h3 class="reel-legend">Aspect</h3>
			<div class="reel-aspects reel-row"></div>
			<h3 class="reel-legend">Length</h3>
			<div class="reel-durations reel-row is-tight"></div>
			<p class="reel-summary"></p>
			<button type="button" class="btn btn--primary reel-start">Render reel</button>
		</section>

		<section class="reel-working" hidden>
			<div class="reel-stage" aria-hidden="true"></div>
			<p class="reel-working-title">Preparing the stage</p>
			<div class="reel-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="Render progress">
				<span class="reel-bar-fill"></span>
			</div>
			<p class="reel-clock" aria-live="polite">Working</p>
			<button type="button" class="btn btn--ghost reel-cancel">Cancel</button>
		</section>

		<section class="reel-done" hidden>
			<video class="reel-video" playsinline muted loop controls></video>
			<div class="reel-files"></div>
			<button type="button" class="btn btn--ghost reel-again">Render another</button>
		</section>

		<section class="reel-error-panel" hidden role="alert">
			<p class="reel-error-text"></p>
			<button type="button" class="btn btn--ghost reel-again">Back</button>
		</section>
	</div>`;
}

function injectStyles() {
	const style = document.createElement('style');
	style.id = 'forge-reel-styles';
	style.textContent = `
	.reel-trigger svg { margin-right: 0.35rem; }

	.reel-dialog {
		position: fixed;
		inset: 0;
		z-index: 10002;
		display: grid;
		place-items: center;
		padding: 1.25rem;
		background: rgba(6, 6, 10, 0.72);
		backdrop-filter: blur(6px);
		opacity: 0;
		transition: opacity 0.18s ease;
	}
	.reel-dialog.is-open { opacity: 1; }
	.reel-panel {
		width: min(560px, 100%);
		max-height: min(88vh, 780px);
		overflow-y: auto;
		padding: 1.25rem 1.35rem 1.45rem;
		border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
		border-radius: 18px;
		background: var(--surface-1, #14141b);
		box-shadow: 0 30px 90px rgba(0, 0, 0, 0.6);
		transform: translateY(10px);
		transition: transform 0.18s ease;
	}
	.reel-dialog.is-open .reel-panel { transform: translateY(0); }

	.reel-head { display: flex; align-items: flex-start; gap: 1rem; margin-bottom: 1.1rem; }
	.reel-title { margin: 0; font-size: 1.08rem; letter-spacing: -0.01em; }
	.reel-sub { margin: 0.3rem 0 0; font-size: 0.82rem; line-height: 1.5; opacity: 0.7; }
	.reel-close {
		margin-left: auto;
		width: 32px; height: 32px;
		border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
		border-radius: 9px;
		background: transparent; color: inherit;
		font-size: 1.15rem; line-height: 1; cursor: pointer;
		transition: background 0.14s ease, border-color 0.14s ease;
	}
	.reel-close:hover { background: var(--surface-3, rgba(255, 255, 255, 0.09)); }
	.reel-close:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }

	.reel-legend {
		margin: 0 0 0.5rem;
		font-size: 0.7rem;
		font-weight: 600;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		opacity: 0.55;
	}
	.reel-row { display: grid; gap: 0.5rem; margin-bottom: 1.05rem; }
	.reel-row.is-tight { grid-auto-flow: column; grid-auto-columns: 1fr; }
	@media (min-width: 520px) {
		.reel-aspects { grid-template-columns: repeat(3, 1fr); }
	}

	.reel-chip {
		display: block;
		width: 100%;
		padding: 0.62rem 0.75rem;
		border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
		border-radius: 11px;
		background: var(--surface-2, rgba(255, 255, 255, 0.04));
		color: inherit;
		text-align: left;
		cursor: pointer;
		transition: background 0.14s ease, border-color 0.14s ease, transform 0.14s ease;
	}
	.reel-chip:hover { background: var(--surface-3, rgba(255, 255, 255, 0.08)); transform: translateY(-1px); }
	.reel-chip:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
	.reel-chip[aria-pressed='true'] {
		border-color: var(--accent, #7c6cff);
		background: color-mix(in srgb, var(--accent, #7c6cff) 16%, transparent);
	}
	.reel-chip.is-compact { text-align: center; }
	.reel-chip-label { display: block; font-size: 0.87rem; font-weight: 600; }
	.reel-chip-hint { display: block; margin-top: 0.16rem; font-size: 0.74rem; line-height: 1.4; opacity: 0.66; }
	.reel-chip.is-compact .reel-chip-hint { display: none; }

	.reel-summary { margin: 0 0 0.95rem; font-size: 0.78rem; opacity: 0.66; }
	.reel-start { width: 100%; }

	.reel-stage {
		display: grid;
		place-items: center;
		margin-bottom: 0.95rem;
		border-radius: 12px;
		overflow: hidden;
		background: #08080d;
	}
	.reel-stage canvas { display: block; width: 100%; height: auto; max-height: 46vh; object-fit: contain; }

	.reel-working-title { margin: 0 0 0.7rem; font-size: 0.92rem; font-weight: 600; }
	.reel-bar {
		height: 6px;
		border-radius: 999px;
		background: var(--surface-3, rgba(255, 255, 255, 0.1));
		overflow: hidden;
	}
	.reel-bar-fill {
		display: block;
		height: 100%;
		width: 0%;
		border-radius: inherit;
		background: var(--accent, #7c6cff);
		transition: width 0.1s linear;
	}
	.reel-bar.is-indeterminate .reel-bar-fill {
		background: linear-gradient(90deg, transparent, var(--accent, #7c6cff), transparent);
		animation: reel-sweep 1.1s ease-in-out infinite;
	}
	@keyframes reel-sweep {
		0% { transform: translateX(-100%); }
		100% { transform: translateX(100%); }
	}
	.reel-clock { margin: 0.55rem 0 1rem; font-size: 0.78rem; opacity: 0.7; font-variant-numeric: tabular-nums; }

	.reel-video {
		width: 100%;
		border-radius: 12px;
		background: #06060a;
		margin-bottom: 0.9rem;
	}
	.reel-files { display: grid; gap: 0.5rem; margin-bottom: 0.95rem; }
	.reel-file {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 0.15rem 0.75rem;
		align-items: center;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
		border-radius: 11px;
		background: var(--surface-2, rgba(255, 255, 255, 0.04));
		color: inherit;
		text-decoration: none;
		transition: background 0.14s ease, border-color 0.14s ease;
	}
	.reel-file:hover { background: var(--surface-3, rgba(255, 255, 255, 0.09)); border-color: var(--accent, #7c6cff); }
	.reel-file:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
	.reel-file-kind { font-size: 0.85rem; font-weight: 600; }
	.reel-file-size { font-weight: 400; opacity: 0.55; }
	.reel-file-cta { grid-row: 1 / span 2; font-size: 0.78rem; opacity: 0.8; }
	.reel-file-name { grid-column: 1; font-size: 0.73rem; opacity: 0.6; word-break: break-all; }

	.reel-note, .reel-error-text { margin: 0 0 0.9rem; font-size: 0.8rem; line-height: 1.5; opacity: 0.78; }
	.reel-error-text { color: var(--danger, #ff6b6b); opacity: 0.95; }

	@media (prefers-reduced-motion: reduce) {
		.reel-dialog, .reel-panel, .reel-chip, .reel-bar-fill { transition: none; }
		.reel-chip:hover { transform: none; }
		.reel-bar.is-indeterminate .reel-bar-fill { animation: none; }
	}`;
	document.head.appendChild(style);
}

if (typeof document !== 'undefined') mountForgeReel();
