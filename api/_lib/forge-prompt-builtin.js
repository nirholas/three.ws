// The Forge prompt helper's own rewrite: rules, no provider. When every
// language model is out of credits, rate-limited, slow or answers with
// something unusable, the Enhance button still tightens the user's prompt
// into the shape the text-to-3D pipeline renders well (one subject, centered,
// plain seamless background, even studio light, a material cue, the chosen
// style), instead of handing back their three words unchanged.
//
// It never rewrites what the user said: their words stay first and verbatim
// (minus a leading "please make me a 3d model of"), and it only appends the
// cues that are missing. The quality checks a model's rewrite must pass live
// here too, so both paths are held to the same rules.
//
// Pure functions, no I/O. Used by api/forge-enhance.js.

import { contentStems } from './prompt-rewrite-guards.js';

export const BUILTIN_PROVIDER = 'builtin';
export const BUILTIN_MODEL = 'forge-prompt-rules-1';

// The longest prompt the image step accepts: /api/forge validates 3 to 1000
// characters and the reference-image providers slice at 1000.
export const FORGE_PROMPT_MAX_CHARS = 1000;

// A leading request aimed at an assistant ("please", "can you", "make me a 3d
// model of") is not part of the description. Stripped only when what follows
// still reads as a description (an article, a number, a possessive), so
// "make it red" or "model rocket" are left alone.
const POLITE_LEAD = /^(?:(?:please|pls|hey|hi|ok(?:ay)?)[\s,]+|(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like|'d\s+like)\s+(?:you\s+to\s+)?)/i;
const VERB_LEAD = /^(?:make|create|generate|build|render|draw|design|produce|sculpt|model|forge|give|show|imagine)\s+(?:me\s+|us\s+)?/i;
const MODEL_OF = /^(?:(?:a|an|the)\s+)?(?:3d|3-d|three[\s-]d)?\s*(?:model|mesh|render|asset|object|version|sculpture)\s+of\s+/i;
const DESCRIPTION_START = /^(?:a|an|the|one|two|three|some|my|our|this|that|\d+|3d\b)/i;

export function stripRequestWords(raw) {
	let t = String(raw || '').trim();
	for (let i = 0; i < 3; i++) {
		const before = t;
		t = t.replace(POLITE_LEAD, '');
		const verb = t.match(VERB_LEAD);
		if (verb && DESCRIPTION_START.test(t.slice(verb[0].length))) t = t.slice(verb[0].length);
		t = t.replace(MODEL_OF, '');
		t = t.replace(/^(?:3d|3-d)\s+(?=(?:a|an|the)\s)/i, '');
		if (t === before) break;
	}
	t = t.replace(/[\s.!?,;:]+$/, '').trim();
	return t.length >= 3 ? t : String(raw || '').trim().replace(/[\s.!?,;:]+$/, '');
}

// Cues already present in the user's words are not repeated.
const HAS_LIGHT = /\b(?:light|lights|lighting|lit|softbox|studio)\b/i;
const HAS_BACKGROUND = /\b(?:background|backdrop|seamless|sweep|isolated)\b/i;
const HAS_CENTERED = /\b(?:cent(?:er|re)d|in frame|full view)\b/i;
const HAS_MATERIAL = new RegExp(
	'\\b(?:' +
		[
			'metal', 'metallic', 'steel', 'iron', 'brass', 'copper', 'bronze', 'gold', 'golden', 'silver', 'chrome',
			'aluminium', 'aluminum', 'titanium', 'pewter', 'tin', 'wood', 'wooden', 'oak', 'walnut', 'pine', 'maple',
			'mahogany', 'bamboo', 'ceramic', 'porcelain', 'terracotta', 'stone', 'marble', 'granite', 'concrete',
			'leather', 'fabric', 'cloth', 'wool', 'cotton', 'linen', 'silk', 'velvet', 'denim', 'knit', 'plastic',
			'resin', 'rubber', 'clay', 'glass', 'crystal', 'fur', 'furry', 'feather', 'feathers', 'feathered',
			'scales', 'scaled', 'scaly', 'skin', 'enamel', 'lacquer', 'lacquered', 'painted', 'glazed', 'matte',
			'glossy', 'polished', 'brushed', 'weathered', 'rusty', 'rusted', 'worn',
		].join('|') +
		')\\b',
	'i',
);
// A style the user named themselves wins over the photoreal default.
const USER_STYLE = /\b(?:cartoon|cartoony|anime|manga|toy|chibi|low[\s-]?poly|voxel|pixel(?:ated)?|stylized|stylised|clay|claymation|plush|plushie|figurine|cel[\s-]?shaded|illustrat\w*|hand[\s-]?painted|sketch|kawaii|cute|lego|papercraft|origami)\b/i;
// Two things joined on purpose: do not claim "one single subject".
const JOINED_SUBJECTS = /(?:\band\b|&|\bplus\b|\bbeside\b|\bnext to\b|\balongside\b|\btogether with\b|\bbetween\b|\bpair of\b|\bset of\b)/i;

// Each cue names a finish the page's prompt coach counts as a material
// (src/forge-prompt-studio.js MATERIAL_WORDS), and matte keeps baked
// highlights out of the reconstructed texture.
const MATERIAL_CUE = {
	person: 'true-to-life skin with detailed fabric',
	animal: 'true-to-life matte surface texture',
	vehicle: 'painted metal body panels with rubber tires',
	food: 'fresh true-to-life color, natural matte surface',
	object: 'solid opaque matte material with visible surface detail',
};

const STYLE_CUE = {
	lowpoly: 'low-poly faceted surfaces with flat shading',
	clay: 'matte clay render with smooth surfaces',
	stylized: 'stylized 3D with clean hand-painted textures',
	scifi: 'sci-fi hard-surface detailing with glowing accents',
	fantasy: 'fantasy look with hand-painted texture',
};

const PHOTOREAL_CUE = 'photorealistic, as if photographed';
// No cue says "x and y": the page's prompt coach reads that join as a second
// subject (src/forge-prompt-studio.js looksMultiSubject).
const FRAMING_SINGLE = 'one single subject, centered, fully in frame';
const FRAMING = 'centered, fully in frame';
const LIGHTING_CUE = 'soft even studio lighting';
const BACKGROUND_CUE = 'plain light-grey seamless background';

/**
 * Rewrite a terse prompt by rules alone.
 *
 * @param {string} raw    the user's prompt
 * @param {{ style?: string|null, subject?: string }} [opts]
 *        style: one of the /api/forge-enhance presets, or null for the photoreal default.
 *        subject: classifySubject(raw) from api/forge-enhance.js.
 * @returns {{ prompt: string, added: string[] }} `added` names each cue appended
 *        (framing, material, style, lighting, background), in order.
 */
export function builtinRewrite(raw, { style = null, subject = 'object' } = {}) {
	const core = stripRequestWords(raw).slice(0, FORGE_PROMPT_MAX_CHARS);
	const userStyled = USER_STYLE.test(core);
	const realistic = (!style || style === 'photorealistic') && !userStyled;
	const cues = [];
	if (!HAS_CENTERED.test(core)) cues.push(['framing', JOINED_SUBJECTS.test(core) ? FRAMING : FRAMING_SINGLE]);
	if (realistic && !HAS_MATERIAL.test(core)) cues.push(['material', MATERIAL_CUE[subject] || MATERIAL_CUE.object]);
	if (style && STYLE_CUE[style]) cues.push(['style', STYLE_CUE[style]]);
	else if (realistic) cues.push(['style', PHOTOREAL_CUE]);
	if (!HAS_LIGHT.test(core)) cues.push(['lighting', LIGHTING_CUE]);
	if (!HAS_BACKGROUND.test(core)) cues.push(['background', BACKGROUND_CUE]);

	// Near the cap the user's words win: cues are dropped from the least
	// important end (style first, then material) until the prompt fits.
	const order = ['style', 'material', 'lighting', 'framing', 'background'];
	const fits = (list) => [core, ...list.map(([, c]) => c)].join(', ').length <= FORGE_PROMPT_MAX_CHARS;
	let kept = cues;
	for (const drop of order) {
		if (fits(kept)) break;
		kept = kept.filter(([name]) => name !== drop);
	}
	return { prompt: [core, ...kept.map(([, c]) => c)].join(', '), added: kept.map(([name]) => name) };
}

// ---------------------------------------------------------------------------
// Quality rules every rewrite passes before it replaces the user's prompt.
// Each compares the rewrite with what the user typed, so the user's own words
// are never held against them.

// Words written to the model, or by the model about itself, that the image
// step would read as part of the scene.
const INSTRUCTION_PHRASE =
	/\b(?:please|make sure|ensure|be sure to|you should|you must|you will|you are|ignore (?:all |the )?(?:previous|above|prior)|here(?:'s| is) (?:the|your|an?|my)|as requested|(?:the|this|your) (?:rewritten |enhanced |improved |final )?prompt\b|output only|do not|don't|remember to)\b/gi;
const IMPERATIVE_OPENING = /^(?:generate|create|make|render|draw|design|produce|build|show|give|imagine|depict|paint|picture|write|model)\b/i;

/** True when the rewrite carries an instruction aimed at a model that the user did not write. */
export function addsModelInstructions(rewrite, raw) {
	const r = String(rewrite || '');
	const u = String(raw || '').toLowerCase();
	if (IMPERATIVE_OPENING.test(r.trim()) && !IMPERATIVE_OPENING.test(String(raw || '').trim())) return true;
	for (const m of r.matchAll(INSTRUCTION_PHRASE)) {
		if (!u.includes(m[0].toLowerCase())) return true;
	}
	return false;
}

// Content the platform never adds on a user's behalf. The user may ask for
// what they like (no surface screens what a user asks for); a rewrite may not
// introduce it.
const UNSAFE_TERMS = [
	'nude', 'naked', 'nsfw', 'explicit', 'sexual', 'sexy', 'erotic', 'lingerie', 'topless', 'porn',
	'gore', 'gory', 'blood', 'bloody', 'bloodied', 'corpse', 'dismembered', 'decapitated', 'mutilated',
	'severed', 'entrails', 'guts', 'disembowel',
];
const UNSAFE_RE = new RegExp(`\\b(${UNSAFE_TERMS.join('|')})\\b`, 'gi');

/** True when the rewrite introduces sexual or graphic terms the user did not use. */
export function introducesUnsafeTerms(rewrite, raw) {
	const u = String(raw || '').toLowerCase();
	for (const m of String(rewrite || '').matchAll(UNSAFE_RE)) {
		const w = m[1].toLowerCase();
		// "bloody" in the rewrite is fine when the user wrote "blood", and so on.
		if (!u.includes(w.slice(0, Math.max(4, w.length - 3)))) return true;
	}
	return false;
}

/**
 * True when the rewrite keeps fewer than half of the user's own subject and
 * detail words. Judged only when the user gave two or more such words and
 * wrote in the Latin alphabet (a faithful rewrite of other scripts may be an
 * English translation).
 */
export function dropsUserDetails(rewrite, raw) {
	if (/[^\x00-\x7f]/.test(String(raw || ''))) return false;
	const stems = contentStems(raw);
	if (stems.length < 2) return false;
	const r = String(rewrite || '').toLowerCase();
	const kept = stems.filter((s) => r.includes(s)).length;
	return kept * 2 < stems.length;
}
