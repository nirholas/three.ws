// Lighting moods for <agent-3d>.setLighting(): each one is a built-in viewer
// environment preset (src/environments.js) plus tone-mapping exposure and the
// key/ambient light intensities, so a voice can say "make it night" without
// ever handing the viewer a URL. The viewer has no night HDR, so night is the
// neutral room environment pulled down by more than a stop with the punctual lights
// dimmed and a cool key, which reads as moonlight on any model.
//
// `sky` is the backdrop a host page can paint behind a transparent canvas; the
// element reports it on the `agent:lighting` event and never paints it itself.

export const LIGHTING_MOODS = Object.freeze({
	day: Object.freeze({
		environment: 'footprint-court',
		exposure: 0,
		environmentIntensity: 1,
		ambientIntensity: 0.5,
		directIntensity: 0.9 * Math.PI,
		keyColor: '#ffffff',
		sky: 'linear-gradient(180deg, #8ec5ff 0%, #cfe6ff 55%, #eef4f8 100%)',
	}),
	sunset: Object.freeze({
		environment: 'venice-sunset',
		exposure: -0.15,
		environmentIntensity: 1,
		ambientIntensity: 0.35,
		directIntensity: 0.75 * Math.PI,
		keyColor: '#ffc38a',
		sky: 'linear-gradient(180deg, #2b2d5c 0%, #c0587a 45%, #ff9a5a 78%, #ffd08a 100%)',
	}),
	night: Object.freeze({
		environment: 'neutral',
		exposure: -1.6,
		environmentIntensity: 0.3,
		ambientIntensity: 0.12,
		directIntensity: 0.55 * Math.PI,
		keyColor: '#9db4ff',
		sky: 'radial-gradient(120% 80% at 50% 0%, #1b2547 0%, #0a0f24 55%, #04060f 100%)',
	}),
	studio: Object.freeze({
		environment: 'neutral',
		exposure: 0,
		environmentIntensity: 1,
		ambientIntensity: 0.45,
		directIntensity: 0.8 * Math.PI,
		keyColor: '#ffffff',
		sky: 'radial-gradient(110% 90% at 50% 20%, #3a3f4a 0%, #1d2026 60%, #121418 100%)',
	}),
});

export const LIGHTING_MOOD_NAMES = Object.freeze(Object.keys(LIGHTING_MOODS));

/** The mood record for a name, or null when it is not one of the built-ins. */
export function lightingMood(name) {
	const key = String(name || '').trim().toLowerCase();
	return Object.hasOwn(LIGHTING_MOODS, key) ? LIGHTING_MOODS[key] : null;
}

const TWEEN_MS = 700;

/**
 * Apply a mood to a viewer: switch the environment preset, then ease exposure
 * and light intensities to the mood's values so the change reads as dusk
 * falling rather than a cut. Resolves when the tween ends. `raf` and `now` are
 * test seams.
 *
 * @param {object} viewer   src/viewer.js Viewer
 * @param {string} name     day | sunset | night | studio
 */
export function applyLightingMood(viewer, name, { raf = globalThis.requestAnimationFrame, now = () => performance.now(), instant = false } = {}) {
	const mood = lightingMood(name);
	if (!mood) return Promise.reject(new Error(`unknown lighting mood "${name}"`));
	if (!viewer?.state) return Promise.reject(new Error('the 3D view is not ready'));
	viewer.setEnvironment(mood.environment);
	const state = viewer.state;
	const keys = ['exposure', 'environmentIntensity', 'ambientIntensity', 'directIntensity'];
	const from = Object.fromEntries(keys.map((k) => [k, Number.isFinite(Number(state[k])) ? Number(state[k]) : k === 'environmentIntensity' ? 1 : 0]));
	const to = Object.fromEntries(keys.map((k) => [k, mood[k]]));
	// updateLights() recolours the rig from state, so the key and rim colours
	// go there; the ambient light stays white so shadows never turn one colour.
	state.directColor = mood.keyColor;
	state.rimColor = mood.keyColor;
	const write = (t) => {
		for (const k of Object.keys(to)) state[k] = from[k] + (to[k] - from[k]) * t;
		viewer.updateLights();
		viewer.invalidate?.();
	};
	if (instant || typeof raf !== 'function') {
		write(1);
		return Promise.resolve(mood);
	}
	const start = now();
	return new Promise((resolve) => {
		const step = () => {
			const t = Math.min(1, (now() - start) / TWEEN_MS);
			write(t * t * (3 - 2 * t));
			if (t < 1) raf(step);
			else resolve(mood);
		};
		raf(step);
	});
}
