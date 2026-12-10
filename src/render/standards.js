// The 3D half of the design tokens.
//
// public/tokens.css names every value the flat UI uses. A WebGL scene cannot
// read a CSS custom property per frame, so the same idea lives here for the
// values a 3D surface chooses: how bright the image is, what the stage behind a
// model looks like, which lens frames it, how sharp it renders and how the
// camera feels in the hand. Before this file 123 renderers answered those five
// questions separately and arrived at 10 exposures, 19 lenses, 30 near-blacks
// and 6 damping factors that all meant the same handful of things.
//
// Reference these by name. `npm run audit:3d` (scripts/audit-3d-drift.mjs)
// counts the literals that are left and the count may only go down. The written
// standard, with the reasoning behind each rung, is docs/3d-standards.md.
//
// Deliberately free of three.js and the DOM at import time, so a worker, a
// Node test and a page that has not loaded three yet can all read it.

/**
 * Stage: what a model renders against. The hex mirror of `--stage-*` in
 * public/tokens.css (tests/render-standards.test.js fails if the two drift).
 * Theme-invariant on purpose: a model reads against a dark studio ground in
 * either theme. Use for `setClearColor`, `scene.background` and fog.
 */
export const STAGE = Object.freeze({
	black: 0x000000, // letterboxing, XR and video passthrough
	deep: 0x050505, // full-bleed worlds and theaters
	base: 0x0a0a0a, // the default: any viewport inside a page
	lift: 0x0d0d0d, // a stage sitting on top of --bg-0, one step raised
	glow: 0x242424, // the bright stop of a vignette or radial backdrop
});

/**
 * Exposure ladder for `renderer.toneMappingExposure`. Three rungs, each tied to
 * what is on screen. A value outside the ladder is a grade (a daylit campus, a
 * neon club) and stays, with a `3d-ok:` note saying what it is grading.
 */
export const EXPOSURE = Object.freeze({
	neutral: 1.0, // true colour: inspection, diff, material work, product shots
	stage: 1.1, // one subject on the dark stage under a filmic curve
	world: 1.15, // an environment-lit world (HDRI sky, ground, many subjects)
});

/**
 * Lens ladder: vertical field of view in degrees for a PerspectiveCamera. Named
 * for what the shot is, the way a photographer picks a lens.
 */
export const LENS = Object.freeze({
	tele: 28, // head and shoulders, a product close-up, thumbnails
	portrait: 35, // a full-body avatar or single model: the default
	standard: 45, // a desk, a room corner, a small group
	wide: 55, // third-person worlds, arenas, anything you walk through
	immersive: 75, // first person and XR previews
});

/**
 * Pixel-ratio caps. Rendering above 2x costs four times the fragments of 1x for
 * detail nobody can resolve on a phone, and never setting a ratio renders a
 * retina screen at half resolution. Every renderer says which cap it uses.
 */
export const PIXEL_RATIO = Object.freeze({
	high: 2, // desktop and capable devices
	medium: 1.5, // coarse pointer or limited memory
	low: 1, // weak phones, software rasterisers, fixed-size captures
});

/** Orbit feel. One damping factor so every viewer coasts to rest the same way. */
export const ORBIT = Object.freeze({
	dampingFactor: 0.08,
	// OrbitControls units: 2.0 is one turn in 30 seconds at 60fps. 0.5 is a turn
	// every two minutes, slow enough to read as a display turntable and not as
	// the model spinning away from the visitor.
	autoRotateSpeed: 0.5,
});

/**
 * Device pixel ratio clamped to a cap from PIXEL_RATIO, never below 1.
 * @param {number} [cap]
 * @param {number} [devicePixelRatio]
 */
export function cappedPixelRatio(cap = PIXEL_RATIO.high, devicePixelRatio = globalThis.devicePixelRatio) {
	return Math.max(1, Math.min(devicePixelRatio || 1, cap));
}

/**
 * True when the visitor asked the system for less motion.
 * @param {{ matchMedia?: (q: string) => { matches: boolean } }} [win]
 */
export function prefersReducedMotion(win = globalThis) {
	try {
		return !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	} catch {
		return false;
	}
}

/**
 * Whether decorative, unrequested movement may run: a turntable, an idle camera
 * drift, a floating bob, an attract loop. It is the 3D reading of the
 * reduced-motion floor in tokens.css. Movement the visitor caused (dragging the
 * orbit, a walk input) and movement that IS the content (a playing animation
 * clip, a simulation) is not idle motion and does not ask.
 * @param {{ matchMedia?: (q: string) => { matches: boolean } }} [win]
 */
export function idleMotionAllowed(win = globalThis) {
	return !prefersReducedMotion(win);
}

/**
 * Keep an OrbitControls turntable honest about reduced motion, including when
 * the preference changes while the page is open. Returns a detach function.
 *
 * @param {{ autoRotate: boolean, autoRotateSpeed?: number }} controls
 * @param {{ enabled?: boolean, speed?: number, win?: any }} [opts] `speed` is left alone when omitted
 * @returns {() => void}
 */
export function bindAutoRotate(controls, { enabled = true, speed, win = globalThis } = {}) {
	const apply = () => {
		controls.autoRotate = enabled && idleMotionAllowed(win);
	};
	if (speed != null) controls.autoRotateSpeed = speed;
	apply();
	let query = null;
	try {
		query = win.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
	} catch {
		query = null;
	}
	query?.addEventListener?.('change', apply);
	return () => query?.removeEventListener?.('change', apply);
}
