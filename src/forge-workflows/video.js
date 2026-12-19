// Forge Workflows: the Video node's rules, kept pure so they are testable
// without a browser, a GPU or a network.
//
// The node renders a camera move around a model two ways:
//
//   own   Forge Reel's offscreen renderer and encoder in the visitor's browser
//         (src/forge-reel.js renderReelVideo): frame exact, free, and private,
//         since nothing is uploaded unless the person presses Save.
//   grok  a real render of the model as the first frame of a Grok Imagine Video
//         clip, through the hero-clip endpoint (api/v1/models/hero-clip.js,
//         docs/hero-clips.md). When Grok cannot make the clip here (no key on
//         this deployment, or a signed-out visitor) the node renders the same
//         move on the device instead and says so on the card.
//
// This module owns the vocabulary both engines share: the moves, the lengths,
// how a move maps onto a Reel preset and onto a hero-clip preset, and the exact
// hero-clip request body.

/** Lengths the own renderer offers, in seconds (Forge Reel's REEL_DURATIONS). */
export const OWN_SECONDS = Object.freeze([4, 8, 12]);

/** Lengths Grok Imagine Video takes through the hero-clip endpoint (HERO_CLIP_DURATIONS). */
export const GROK_SECONDS = Object.freeze([4, 6, 8, 10]);

/**
 * Camera moves. `reel` is the Forge Reel preset id the own renderer plays;
 * `grok` is the hero-clip preset the cinematic engine is asked for. Grok has no
 * orbit-and-rise prompt, so that move asks for its turntable and the card says so.
 */
export const VIDEO_MOVES = Object.freeze([
	{ value: 'turntable', label: 'Turntable', reel: 'turntable', grok: 'turntable' },
	{
		value: 'orbit_rise',
		label: 'Orbit and rise',
		reel: 'orbit_rise',
		grok: 'turntable',
		grokNote: 'Grok has no orbit-and-rise move, so the cinematic clip uses its turntable.',
	},
	{ value: 'push_in', label: 'Push in', reel: 'push_in', grok: 'hero_push_in' },
	{ value: 'reveal', label: 'Reveal', reel: 'reveal', grok: 'product_reveal' },
]);

/** Output aspects, by Forge Reel's REEL_ASPECTS ids. */
export const VIDEO_ASPECTS = Object.freeze([
	{ value: 'wide', label: '16:9 landscape' },
	{ value: 'square', label: '1:1 square' },
	{ value: 'tall', label: '9:16 vertical' },
]);

export const VIDEO_ENGINES = Object.freeze([
	{ value: 'own', label: 'Your device (free, private)' },
	{ value: 'grok', label: 'Grok cinematic (sign in)' },
]);

/** The card line when Grok could not take the clip and the device rendered it. */
export const GROK_FALLBACK_NOTE = 'Grok video is not available here; rendered on your device.';

/** The same, for a signed-out visitor: the hero-clip endpoint needs an account. */
export const GROK_SIGNED_OUT_NOTE = 'Grok cinematic needs a three.ws sign-in, so this clip was rendered on your device.';

/** The hero-clip endpoint the cinematic engine calls. */
export const HERO_CLIP_ENDPOINT = '/api/v1/models/hero-clip';

export function moveFor(value) {
	return VIDEO_MOVES.find((m) => m.value === value) || VIDEO_MOVES[0];
}

function pickLength(list, value) {
	const n = Number(value);
	return list.includes(n) ? n : list[0];
}

/**
 * What a Video node's params ask for, resolved and bounded: the engine, the
 * move, the Reel and hero-clip presets for it, the length for that engine, and
 * the aspect. The own renderer is used for a Grok fallback with the Grok length,
 * since Forge Reel renders any whole number of seconds frame exactly.
 */
export function videoPlan(params = {}) {
	const engine = params.engine === 'grok' ? 'grok' : 'own';
	const move = moveFor(params.move);
	const seconds = engine === 'grok' ? pickLength(GROK_SECONDS, params.grokSeconds) : pickLength(OWN_SECONDS, params.seconds);
	const aspect = engine === 'grok' ? 'wide' : VIDEO_ASPECTS.some((a) => a.value === params.aspect) ? params.aspect : 'wide';
	return { engine, move: move.value, moveLabel: move.label, reelPreset: move.reel, grokPreset: move.grok, grokNote: move.grokNote || '', seconds, aspect };
}

/**
 * The POST body for /api/v1/models/hero-clip. `lite` is the single-frame tier:
 * one wide render of the model is the first frame, which is what this node
 * promises. The title names the clip on its public page.
 */
export function heroClipRequest({ glbUrl, plan, title }) {
	const body = { glb_url: glbUrl, preset: plan.grokPreset, duration: plan.seconds, tier: 'lite' };
	const t = String(title || '').trim();
	if (t) body.title = t.slice(0, 120);
	return body;
}

/**
 * Whether a hero-clip answer means "Grok cannot make this clip here" rather
 * than a failure of this clip: the deployment has no video key (503
 * clips_unavailable), the video service is down (503 video_unavailable), or
 * the visitor is signed out (401). Returns 'unavailable', 'signed_out' or null.
 */
export function grokUnavailable(res, data) {
	const status = Number(res?.status) || 0;
	const code = typeof data?.error === 'string' ? data.error : '';
	if (status === 401) return 'signed_out';
	if (status === 503 && (code === 'clips_unavailable' || code === 'video_unavailable')) return 'unavailable';
	return null;
}

/** Download name for a rendered clip: `<base>-<move>[-<item>].<ext>`, filesystem safe. */
export function videoFilename(base, move, ext, iter = null) {
	const safe =
		String(base || 'forge-video')
			.replace(/\.[a-z0-9]+$/i, '')
			.replace(/[^\w.-]+/g, '-')
			.replace(/-{2,}/g, '-')
			.replace(/^-|-$/g, '')
			.slice(0, 64) || 'forge-video';
	return `${safe}-${String(move).replace(/_/g, '-')}${iter != null ? `-${iter + 1}` : ''}.${ext}`;
}

/** The stats line under a finished own-engine clip. */
export function videoStats({ seconds, frames, width, height, label, bytes }) {
	const size = Number(bytes) || 0;
	const mb = size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;
	return `${seconds} s · ${frames} frames · ${width}x${height} ${label} · ${mb}`;
}
