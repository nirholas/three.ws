// The Wonder scene list, in the order the home page shows them. Each scene
// module exports { slug, name, teaser, color, spec, quiz }: `spec` is an
// Anatomy spec (src/anatomy/spec.js) and `quiz` is checked by src/wonder/quiz.js.
// Scenes are bundled with the page, so opening one never fetches anything.

import bicycle from './bicycle.js';
import heart from './heart.js';
import plant from './plant.js';
import rocket from './rocket.js';
import volcano from './volcano.js';
import windTurbine from './wind-turbine.js';

export const SCENES = Object.freeze([rocket, volcano, heart, plant, bicycle, windTurbine]);

export function sceneBySlug(slug) {
	const s = String(slug || '').toLowerCase();
	return SCENES.find((scene) => scene.slug === s) || null;
}

/** The scene slug in a /wonder/:slug path, or null for /wonder itself. */
export function slugFromPath(pathname) {
	const m = /^\/wonder\/([a-z0-9-]{1,40})\/?$/.exec(String(pathname || ''));
	return m ? m[1] : null;
}
