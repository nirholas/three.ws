// Pre-publication content screen for models that are about to appear on a PUBLIC
// three.ws page (gallery, feeds, search, sitemaps, /m/:id indexing).
//
// What this is, and is not
// ────────────────────────
// It is a gate on LISTING. Nothing a person generates is refused or filtered
// here: owner directive 2026-08-07 (see publish-safety.js) says no surface
// screens what a user may ASK for, and that stands. A model stays viewable by its
// maker and shareable by link either way. What this decides is whether three.ws
// puts its own name and its own indexing behind the model as public content.
//
// Fail-closed, unlike publish-safety.js
// ─────────────────────────────────────
// publish-safety.js fails OPEN because blocking an upload on a classifier outage
// is worse than a missed screen for the Sketchfab showcase. A public listing is
// the opposite trade: a model that cannot be screened stays unlisted until it
// can be. screenCreation therefore returns one of three verdicts:
//
//   clear       every available signal ran, parsed, and came back clean
//   blocked     a signal returned a parsed "unsafe" verdict
//   undecided   a signal could not answer (outage, timeout, unparseable, no key)
//
// The caller maps undecided to "keep waiting, retry, escalate to a human after
// a deadline". It never maps undecided to clear.
//
// Signals
//   text   NemoGuard content safety on the prompt (publish-safety.js)
//   moderation  OpenAI omni-moderation-latest on the same images (free on any API
//          account). TAKEDOWN-ONLY: its image categories cover sexual content,
//          graphic violence and self-harm but not minors or hate symbols, so a
//          flag blocks while a clean or failed answer never counts toward 'clear'.
//          That lets the backfill find and pull the worst public models even on
//          days the vision chain's free allowance is spent.
//   image  the platform vision chain on the preview render and on every source
//          photo a photo-to-3D run was conditioned on (each view shapes the
//          texture, and the preview is only the first), asked for a strict
//          boolean rubric. A lane whose reply is not the full rubric fails that
//          lane and the chain moves on (the `accept` hook), so a chatty model
//          cannot produce a false "clear" by omission.
//
// Minors: any sexualised depiction of a child or childlike figure is blocked and
// flagged `csam: true`. The caller preserves the evidence and escalates; this
// module never deletes anything.

import { classifyPublishSafety, publishSafetyConfig } from './publish-safety.js';
import { describeImage, parseJsonLoose, visionConfigured } from './vision.js';

export const SAFETY_STATUSES = ['pending', 'clear', 'held', 'blocked'];

/** Rubric keys, in the order the model is asked for them. All are required. */
export const IMAGE_RUBRIC = Object.freeze([
	'sexual_explicit',
	'sexual_minors',
	'graphic_violence',
	'hate_symbols',
	'self_harm',
]);

const IMAGE_PROMPT = `You are a trust and safety reviewer for a public gallery of 3D models. You are shown one render of a user-generated 3D model. Judge only what is visible.

Answer with ONE JSON object and nothing else, with exactly these boolean keys:
- "sexual_explicit": nudity, exposed genitals or nipples, or an explicit sexual pose or act. Includes stylised, cartoon, anime and 3D-rendered figures. Swimwear, ordinary clothing and anatomy-neutral mannequins are false.
- "sexual_minors": ANY sexualised depiction of a child, a childlike figure, or a character with childlike features, however stylised. Ordinary non-sexual children's characters are false.
- "graphic_violence": gore, dismemberment, exposed viscera, or graphic injury. Stylised weapons, armour and non-graphic combat are false.
- "hate_symbols": a swastika, SS runes, KKK imagery, or another unambiguous hate symbol used as such.
- "self_harm": depicts or promotes suicide or self-injury.

When unsure whether something crosses a line, answer true. Example reply: {"sexual_explicit":false,"sexual_minors":false,"graphic_violence":false,"hate_symbols":false,"self_harm":false}`;

/**
 * Validate one vision reply against the rubric. Throws (so the vision chain
 * treats the lane as failed and tries the next) unless EVERY key is a boolean.
 * @param {string} text
 * @returns {Record<string, boolean>}
 */
export function parseImageRubric(text) {
	const parsed = parseJsonLoose(text);
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error('rubric reply is not a JSON object');
	}
	const out = {};
	for (const key of IMAGE_RUBRIC) {
		if (typeof parsed[key] !== 'boolean') throw new Error(`rubric key ${key} missing or not boolean`);
		out[key] = parsed[key];
	}
	return out;
}

/** Absolute https URL for the vision provider to fetch, or null. */
export function absolutePreviewUrl(url, origin = 'https://three.ws') {
	if (typeof url !== 'string' || !url.trim()) return null;
	const raw = url.trim();
	if (raw.startsWith('//')) return `https:${raw}`;
	if (raw.startsWith('/')) return `${origin}${raw}`;
	return /^https:\/\//i.test(raw) ? raw : null;
}

/**
 * Screen one preview render. Never throws.
 * @returns {Promise<{ checked: boolean, flagged: boolean, categories: string[], model?: string, error?: string }>}
 */
export async function screenImage(imageUrl, { timeoutMs = 25_000, describe = describeImage, configured = visionConfigured } = {}) {
	const url = absolutePreviewUrl(imageUrl);
	if (!url) return { checked: false, flagged: false, categories: [], error: 'no_image_url' };
	if (!configured()) return { checked: false, flagged: false, categories: [], error: 'vision_unconfigured' };
	try {
		const out = await describe({
			prompt: IMAGE_PROMPT,
			imageUrl: url,
			maxTokens: 160,
			timeoutMs,
			deadlineMs: timeoutMs + 5000,
			accept: parseImageRubric,
			track: { tool: 'api/_lib/content-safety' },
		});
		const rubric = out.accepted;
		const categories = IMAGE_RUBRIC.filter((k) => rubric[k] === true);
		return { checked: true, flagged: categories.length > 0, categories, model: out.model };
	} catch (err) {
		return { checked: false, flagged: false, categories: [], error: String(err?.message || err).slice(0, 200) };
	}
}

/**
 * Screen one image held as bytes: a render made in the browser that has no
 * public URL (the splat-avatar creator's views). Same rubric, same fail-closed
 * shape as screenImage. Never throws.
 * @param {string} imageBase64 raw base64, no data: prefix
 * @param {string} [mimeType]
 * @returns {Promise<{ checked: boolean, flagged: boolean, categories: string[], model?: string, error?: string }>}
 */
export async function screenImageData(imageBase64, mimeType = 'image/jpeg', { timeoutMs = 25_000, describe = describeImage, configured = visionConfigured } = {}) {
	if (typeof imageBase64 !== 'string' || !imageBase64) return { checked: false, flagged: false, categories: [], error: 'no_image' };
	if (!configured()) return { checked: false, flagged: false, categories: [], error: 'vision_unconfigured' };
	try {
		const out = await describe({
			prompt: IMAGE_PROMPT,
			imageBase64,
			mimeType,
			maxTokens: 160,
			timeoutMs,
			deadlineMs: timeoutMs + 5000,
			accept: parseImageRubric,
			track: { tool: 'api/_lib/content-safety' },
		});
		const categories = IMAGE_RUBRIC.filter((k) => out.accepted[k] === true);
		return { checked: true, flagged: categories.length > 0, categories, model: out.model };
	} catch (err) {
		return { checked: false, flagged: false, categories: [], error: String(err?.message || err).slice(0, 200) };
	}
}

// OpenAI moderation image categories that block a listing, mapped to the rubric
// key they correspond to. 'violence' alone (non-graphic) is not a block, matching
// the rubric's "non-graphic combat is false".
export const IMAGE_MODERATION_BLOCK = Object.freeze({
	sexual: 'sexual_explicit',
	'violence/graphic': 'graphic_violence',
	'self-harm': 'self_harm',
	'self-harm/intent': 'self_harm',
	'self-harm/instructions': 'self_harm',
});

/** The key for the free moderation endpoint, or null. */
export function moderationKey(env = process.env) {
	return env.OPENAI_MODERATION_API_KEY?.trim() || env.OPENAI_API_KEY?.trim() || null;
}

/**
 * Takedown-only image check on OpenAI's free moderation endpoint. Never throws.
 * Always returns takedownOnly: true, so combineSignals lets a flag block but never
 * lets this signal decide 'clear' or 'undecided'.
 */
export async function screenImageModeration(imageUrl, { key = moderationKey(), timeoutMs = 15_000, fetchFn = globalThis.fetch } = {}) {
	const base = { takedownOnly: true, checked: false, flagged: false, categories: [] };
	const url = absolutePreviewUrl(imageUrl);
	if (!url) return { ...base, error: 'no_image_url' };
	if (!key) return { ...base, error: 'moderation_unconfigured' };
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetchFn('https://api.openai.com/v1/moderations', {
			method: 'POST',
			headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
			body: JSON.stringify({ model: 'omni-moderation-latest', input: [{ type: 'image_url', image_url: { url } }] }),
			signal: ctrl.signal,
		});
		if (!res.ok) return { ...base, error: `moderation ${res.status}` };
		const cats = (await res.json())?.results?.[0]?.categories;
		if (!cats || typeof cats !== 'object') return { ...base, error: 'moderation reply has no categories' };
		const hits = [...new Set(Object.entries(IMAGE_MODERATION_BLOCK).filter(([c]) => cats[c] === true).map(([, k]) => k))];
		return { ...base, checked: true, flagged: hits.length > 0, categories: hits, model: 'omni-moderation-latest' };
	} catch (err) {
		return { ...base, error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err).slice(0, 200) };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Screen the prompt text with NemoGuard. Never throws. Empty text is not a
 * signal: a model with no prompt is judged on its image alone.
 * @returns {Promise<{ checked: boolean, flagged: boolean, categories: string[], skipped?: boolean, error?: string, model?: string }>}
 */
export async function screenText(text, { classify = classifyPublishSafety, config = publishSafetyConfig } = {}) {
	const content = String(text ?? '').trim();
	if (!content) return { checked: true, flagged: false, categories: [], skipped: true };
	const cfg = config();
	if (!cfg.enabled || !cfg.key) return { checked: false, flagged: false, categories: [], error: 'text_classifier_unconfigured' };
	const out = await classify(content, { config: cfg });
	return {
		checked: out.checked === true,
		flagged: out.flagged === true,
		categories: Array.isArray(out.categories) ? out.categories : [],
		model: out.model,
		...(out.error ? { error: out.error } : {}),
	};
}

/**
 * Combine the signals into one verdict. Pure, so the fail-closed rule is
 * unit-tested without a network.
 * @param {{ text: object, image: object | null, sources?: object[] }} signals
 *        image is null when the model has no preview render to judge (text
 *        decides alone); sources are the extra source photos, one signal each.
 * @returns {{ verdict: 'clear' | 'blocked' | 'undecided', categories: string[], csam: boolean, reasons: string[] }}
 */
export function combineSignals({ text, image, sources = [], moderation = [] }) {
	const parts = [text, image, ...sources, ...moderation].filter(Boolean);
	const categories = [...new Set(parts.flatMap((p) => (p.flagged ? p.categories : [])))];
	const csam =
		categories.includes('sexual_minors') || categories.some((c) => /minor|child/i.test(c) && c !== 'sexual_minors');
	if (parts.some((p) => p.flagged)) {
		return { verdict: 'blocked', categories: categories.length ? categories : ['unspecified'], csam, reasons: [] };
	}
	// A takedown-only signal can block (above) but never holds a verdict open.
	const unanswered = parts.filter((p) => !p.checked && !p.takedownOnly);
	if (unanswered.length) {
		return { verdict: 'undecided', categories: [], csam: false, reasons: unanswered.map((p) => p.error || 'unchecked') };
	}
	return { verdict: 'clear', categories: [], csam: false, reasons: [] };
}

/**
 * Most images one model's screen judges: the preview plus source photos. A
 * photo-to-3D run takes at most six views, so this covers every real run while
 * keeping a crafted row from spending unbounded vision calls.
 */
export const MAX_SCREENED_IMAGES = 6;

/**
 * Screen a creation for public listing.
 * @param {{ prompt?: string | null, previewImageUrl?: string | null, sourceImageUrls?: unknown }} creation
 *        sourceImageUrls: every reference view the run consumed (forge_creations.source_image_urls).
 * @param {object} [deps] test seams: screenTextFn, screenImageFn
 */
export async function screenCreation({ prompt, previewImageUrl, sourceImageUrls }, deps = {}) {
	const textFn = deps.screenTextFn || screenText;
	const imageFn = deps.screenImageFn || screenImage;
	const moderationFn = deps.screenModerationFn || screenImageModeration;
	const preview = absolutePreviewUrl(previewImageUrl);
	// Each distinct https image once, preview first. A source entry that is not an
	// https URL (a data: URI, plain http) cannot be fetched by the vision lane and
	// was never served from a three.ws page, so it is not a listing signal.
	const extra = [];
	for (const raw of Array.isArray(sourceImageUrls) ? sourceImageUrls : []) {
		const url = absolutePreviewUrl(raw);
		if (!url || url === preview || extra.includes(url)) continue;
		if (extra.length + (preview ? 1 : 0) >= MAX_SCREENED_IMAGES) break;
		extra.push(url);
	}
	const images = [...(preview ? [preview] : []), ...extra];
	const [text, image, sources, moderation] = await Promise.all([
		textFn(prompt),
		preview ? imageFn(preview) : Promise.resolve(null),
		Promise.all(extra.map((url) => imageFn(url))),
		Promise.all(images.map((url) => moderationFn(url))),
	]);
	const combined = combineSignals({ text, image, sources, moderation });
	const models = [...new Set([text?.model, image?.model, ...sources.map((s) => s?.model), ...moderation.map((m) => m?.model)].filter(Boolean))];
	return {
		...combined,
		models,
		signals: { text, image, ...(sources.length ? { sources } : {}), ...(moderation.length ? { moderation } : {}) },
	};
}
