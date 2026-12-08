// The scene kit's shared rules, imported by the page (src/scene-kit/main.js)
// and the server (api/_lib/scene-kit.js) so the limits the editor enforces and
// the Forge prompt it previews are exactly the ones the server applies.

export const MIN_OBJECTS = 4;
export const MAX_OBJECTS = 12;
export const DEFAULT_OBJECTS = 8;
export const IDEA_MAX = 300;
export const STYLE_MAX = 240;
export const NAME_MAX = 60;
export const PROMPT_MAX = 400;
// /api/forge refuses a prompt over 1000 characters.
export const FORGE_PROMPT_MAX = 1000;
export const SIZE_MIN_M = 0.02;
export const SIZE_MAX_M = 30;

export const squash = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** The full Forge prompt for one object: its own description plus the shared style. */
export function kitPrompt(object, style) {
	const own = squash(object?.prompt).replace(/[.\s]+$/, '');
	const look = squash(style).replace(/[.\s]+$/, '');
	const text = look ? `${own}. Style: ${look}.` : `${own}.`;
	return text.slice(0, FORGE_PROMPT_MAX);
}
