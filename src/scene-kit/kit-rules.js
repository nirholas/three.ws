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

const RUNNING = new Set(['queued', 'running']);

/**
 * Seconds left in a running kit. The estimate (GET /api/scene-kit?estimate=n)
 * counts the object on the GPU as a whole object and is only refreshed every
 * half minute, so this credits the time that object has already been running
 * (from the server's started_at). The credit stops at 90% of one object, so an
 * object that overruns the median still reads as work left, and the answer
 * never drops under 30 seconds while anything is unfinished.
 */
export function remainingSeconds(estimate, items, now = Date.now()) {
	if (!estimate) return null;
	const per = Math.max(0, Number(estimate.per_object_seconds) || 0);
	const credit = (items || [])
		.filter((item) => RUNNING.has(item.status) && Number.isFinite(Number(item.started_at)))
		.reduce((sum, item) => sum + Math.min(Math.max(0, (now - Number(item.started_at)) / 1000), per * 0.9), 0);
	return Math.max(30, Math.round((Number(estimate.seconds) || 0) - credit));
}
