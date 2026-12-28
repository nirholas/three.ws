// POST /api/forge-enhance — turn a terse object description into a prompt the
// text→3D pipeline (FLUX reference image → TRELLIS reconstruction) can actually
// render well. Single subject, centered, plain background, with the material,
// surface and lighting cues that make reconstruction sharp.
//
//   Body: { prompt: string, style?: string, engine?: 'nemotron' }
//   200:  { prompt, original, negative_prompt, style_applied, provider, model }
//
// `style` is an optional hint that makes the rewrite consistent for a generation
// set (e.g. “low-poly game asset”, “photorealistic PBR”, “clay render”). When
// absent the director picks the most photorealistic, reconstruction-friendly phrasing.
//
// `negative_prompt` in the response is a ready-made comma-separated list of
// things the pipeline produces bad results for — pass it straight to providers
// that support it (Hunyuan3D, some Replicate models). Providers that ignore
// unknown params are unaffected.
//
// Runs on the same free-first LLM chain as every other text feature on the site
// (Groq / OpenRouter / NVIDIA lead; host's paid keys are last resort). The whole
// rewrite shares one short budget (FORGE_ENHANCE_BUDGET_MS, 6 s by default), and
// a provider that refused for credits or billing is not asked again until its
// cooldown ends.
//
// Every rewrite passes the same quality rules (enhanceRewriteProblem): it keeps
// the user's subject and most of their stated details, adds no second subject,
// fits the 1000 characters the image step accepts, carries no instruction aimed
// at a model and introduces no sexual or graphic content. A model rewrite that
// breaks one (an empty answer from a reasoning model that spent its tokens
// thinking, a refusal, a ramble) fails over to the next provider.
//
// When no provider produces a usable rewrite inside the budget, the endpoint
// answers with its built-in, rule-based rewrite (api/_lib/forge-prompt-builtin.js)
// rather than the user's words unchanged: `builtin: true`, `provider: 'builtin'`,
// `fallback_reason` (why no model rewrite was used) and `retry_after` when a
// provider is cooling. It only answers `enhanced: false` with
// `reason: 'already_detailed'` when the prompt already carries every cue.
// Enhancement is a boost, never a gate: there is no 503 path.

import { cors, method, wrap, error, readJson, json, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { llmComplete, noteLaneRefusal, laneCoolingSeconds, llmCooldownSnapshot } from './_lib/llm.js';
import { getGcpAccessToken } from './_lib/gcp-auth.js';
import { vertexGeminiConfigured } from './_lib/gcp-credentials.js';
import { isRefusal, isOffTopic } from './_lib/prompt-rewrite-guards.js';
import {
	builtinRewrite,
	addsModelInstructions,
	introducesUnsafeTerms,
	dropsUserDetails,
	BUILTIN_PROVIDER,
	BUILTIN_MODEL,
	FORGE_PROMPT_MAX_CHARS,
} from './_lib/forge-prompt-builtin.js';

const MAX_IN = FORGE_PROMPT_MAX_CHARS;
// A model rewrite is trimmed to this so the textarea stays readable, but never
// below the length of what the user typed: trimming must not cut their details.
const MAX_OUT = 240;
// Room for a reasoning model (groq's gpt-oss-120b, Gemini 2.5 Flash) to think
// AND answer. At 200 tokens gpt-oss-120b spent all of them thinking and
// returned an empty completion (production, 2026-12-08).
const MAX_TOKENS = 512;

// One bound for the whole rewrite, the direct Vertex lane and the chain
// together. The button is a nicety in front of Generate: a few seconds, then
// the built-in rewrite. Production measured 10.3 s for an unchanged prompt.
export const ENHANCE_BUDGET_MS = 6_000;
const VERTEX_SHARE_MS = 2_500;
const MIN_CHAIN_MS = 1_000;

// Shorten a model rewrite to `cap` characters at the last whole clause (a
// comma, semicolon or full stop), so it never ends mid-phrase ("...wool, soft
// even"). Falls back to the last whole word only when no clause boundary
// keeps at least half the room.
export function trimToClause(text, cap) {
	if (text.length <= cap) return text;
	const head = text.slice(0, cap + 1);
	const lastClause = Math.max(head.lastIndexOf(','), head.lastIndexOf(';'), head.lastIndexOf('.'));
	const cut = lastClause >= cap / 2 ? head.slice(0, lastClause) : text.slice(0, cap).replace(/\s\S*$/, '');
	return cut.replace(/[\s,;:.]+$/, '').trim();
}

export function enhanceBudgetMs(source = process.env) {
	const n = Number(source.FORGE_ENHANCE_BUDGET_MS);
	return Number.isFinite(n) && n >= 1_000 && n <= 30_000 ? n : ENHANCE_BUDGET_MS;
}

// The direct Vertex lane shares its cooldown memory with the chain's own
// vertex-gemini rung (same name and model), see noteLaneRefusal in llm.js.
const VERTEX_LANE = 'vertex-gemini';
const vertexModel = () => process.env.VERTEX_GEMINI_MODEL || 'google/gemini-2.5-flash';

// Negative prompts that apply to every 3D generation regardless of subject.
// These are the failure modes the TRELLIS / Hunyuan3D family most reliably
// produces on unclear inputs — listed once and appended to every response so
// callers don't have to remember them.
export const FORGE_NEGATIVE_PROMPT =
	'multiple objects, busy scene, background clutter, partial view, cut off, floating pieces, ' +
	'disconnected parts, transparent geometry, hollow interior, inside-out normals, ' +
	'flat image, 2D illustration, watermark, text overlay, blur';

// Appended on top of FORGE_NEGATIVE_PROMPT only for the photorealistic default
// and the explicit `photorealistic` style — the platform's most common failure
// mode against a real-looking result is a plasticky, doll-like, or uncanny
// render, not the reconstruction-geometry issues above. Never appended for
// styles that deliberately want a non-real look (lowpoly, clay, stylized,
// scifi, fantasy), where these would fight the user's own request.
export const FORGE_PHOTOREAL_NEGATIVE_PROMPT =
	'plastic doll skin, waxy texture, mannequin, toy figurine, action figure, chibi proportions, ' +
	'cartoon shading, cel shading, airbrushed skin, uncanny valley, wax figure, cgi render look, ' +
	'video game character, low detail skin, plastic sheen';

// Subject-aware negatives. Each subject class reconstructs badly in a DIFFERENT
// way, so a single flat negative list under-serves all of them: a person's
// failure mode is hands and faces, a vehicle's is wheel count and panel
// symmetry, food's is a fake plastic-replica sheen. These are appended on top of
// FORGE_NEGATIVE_PROMPT for the detected subject so the reference-image and
// reconstruction steps are steered away from the failures that actually happen
// for THAT kind of thing. Included for every style (a low-poly car still must
// not sprout a third wheel); the photoreal block above is layered on separately
// only for the realistic default.
export const SUBJECT_NEGATIVES = Object.freeze({
	person:
		'extra fingers, six fingers, fused fingers, deformed hands, malformed hands, extra arms, ' +
		'extra limbs, missing limbs, asymmetric eyes, crossed eyes, lifeless glassy eyes, distorted face, ' +
		'warped facial features, mannequin joints, elongated neck, unnatural body proportions',
	animal:
		'extra legs, missing legs, fused limbs, malformed paws, distorted muzzle, two heads, extra tails, ' +
		'matted clumped fur, unnatural eye placement, warped anatomy, hybrid creature',
	food:
		'plastic food replica, wax food model, artificial glossy coating, inedible sheen, moldy, rotten, ' +
		'grey unappetizing tones, cartoon food, candy colors on savory food, styrofoam prop',
	vehicle:
		'wrong number of wheels, asymmetric wheels, warped body panels, misaligned doors, melted chrome, ' +
		'floating parts, impossible geometry, bent chassis, duplicated headlights, deformed frame',
	object:
		'warped edges, asymmetric silhouette, melted contours, duplicated features, distorted proportions, ' +
		'uneven symmetry',
});

// Detect the subject class of a rough prompt so the director and the negatives
// can adapt. Ordered person → animal → vehicle → food → object: a "knight on a
// horse" is a person subject, "food truck" is a vehicle, so the more specific
// human/animal/vehicle cues win before the broad food/object nets. Whole-word
// matching so "manatee" can't read as "man" or "carrot" as "car".
const PERSON_WORDS = [
	'person', 'human', 'man', 'woman', 'guy', 'girl', 'boy', 'lady', 'gentleman', 'people',
	'face', 'portrait', 'selfie', 'warrior', 'knight', 'soldier', 'wizard', 'ninja', 'astronaut',
	'pirate', 'king', 'queen', 'hero', 'villain', 'avatar', 'child', 'baby', 'elf', 'dwarf',
	// Occupations and archetypes read as a person even without the word "man/woman".
	'firefighter', 'fireman', 'policeman', 'policewoman', 'police officer', 'officer', 'cop',
	'nurse', 'doctor', 'surgeon', 'chef', 'cook', 'farmer', 'cowboy', 'cowgirl', 'ranger',
	'teacher', 'pilot', 'sailor', 'captain', 'monk', 'priest', 'nun', 'samurai', 'viking',
	'gladiator', 'barbarian', 'mage', 'sorcerer', 'sorceress', 'witch', 'princess', 'prince',
	'superhero', 'athlete', 'dancer', 'ballerina', 'chef', 'builder', 'miner', 'diver',
];
const ANIMAL_WORDS = [
	'animal', 'creature', 'pet', 'dog', 'puppy', 'doggo', 'cat', 'kitten', 'horse', 'pony', 'bird',
	'eagle', 'owl', 'fish', 'shark', 'lion', 'tiger', 'bear', 'wolf', 'fox', 'rabbit', 'bunny', 'deer',
	'cow', 'pig', 'sheep', 'goat', 'elephant', 'giraffe', 'monkey', 'dragon', 'dinosaur', 'dino',
	'snake', 'frog', 'turtle', 'lizard', 'crab', 'octopus', 'whale', 'dolphin', 'penguin', 'panda',
	'koala', 'mouse', 'rat', 'hamster', 'duck', 'chicken', 'rooster', 'insect', 'butterfly', 'bee',
	'spider', 'kangaroo', 'zebra', 'rhino', 'hippo', 'crocodile', 'alligator', 'gorilla', 'squirrel',
	// Common dog breeds (whole-word) so "a golden retriever" reads as an animal.
	'retriever', 'labrador', 'poodle', 'bulldog', 'terrier', 'husky', 'chihuahua', 'corgi',
	'dalmatian', 'pug', 'beagle', 'shepherd', 'rottweiler', 'doberman', 'dachshund',
];
const VEHICLE_WORDS = [
	'car', 'truck', 'van', 'bus', 'motorcycle', 'motorbike', 'bike', 'bicycle', 'scooter', 'plane',
	'airplane', 'aeroplane', 'jet', 'aircraft', 'helicopter', 'boat', 'ship', 'yacht', 'submarine',
	'train', 'tram', 'tank', 'spaceship', 'spacecraft', 'rocket', 'vehicle', 'sedan', 'suv', 'coupe',
	'convertible', 'tractor', 'forklift', 'ambulance', 'firetruck',
];
const FOOD_WORDS = [
	'food', 'fruit', 'vegetable', 'burger', 'hamburger', 'cheeseburger', 'pizza', 'cake', 'cupcake',
	'bread', 'baguette', 'sushi', 'apple', 'banana', 'orange', 'strawberry', 'sandwich', 'donut',
	'doughnut', 'cookie', 'biscuit', 'meal', 'dish', 'drink', 'coffee', 'latte', 'tea', 'juice',
	'smoothie', 'ice cream', 'icecream', 'steak', 'taco', 'burrito', 'noodles', 'ramen', 'pasta',
	'salad', 'soup', 'pie', 'pancake', 'waffle', 'croissant', 'pretzel', 'chocolate', 'candy',
	'lollipop', 'egg', 'cheese', 'meat', 'chicken leg', 'drumstick',
];
function wordRe(words) {
	return new RegExp(`\\b(?:${words.join('|')})\\b`, 'i');
}
const PERSON_RE = wordRe(PERSON_WORDS);
const ANIMAL_RE = wordRe(ANIMAL_WORDS);
const VEHICLE_RE = wordRe(VEHICLE_WORDS);
const FOOD_RE = wordRe(FOOD_WORDS);

export function classifySubject(text) {
	const t = String(text || '');
	if (PERSON_RE.test(t)) return 'person';
	if (ANIMAL_RE.test(t)) return 'animal';
	if (VEHICLE_RE.test(t)) return 'vehicle';
	if (FOOD_RE.test(t)) return 'food';
	return 'object';
}

/**
 * classifySubject plus WHERE in the prompt the subject word was found.
 *
 * The position matters to any caller that has to weigh the subject against
 * another signal read from the same sentence. api/_lib/glb-pbr-derive.js weighs
 * it against material words: "a stainless steel chef knife" is a metal object
 * that happens to contain an occupation word, while "a chef in a wool apron" is
 * a person who happens to be wearing one, and only the ORDER of the two matches
 * tells them apart. classifySubject alone returns 'person' for both.
 *
 * `index` is the character offset of the matched subject word, or -1 when the
 * subject is the 'object' fallback (no word matched anything).
 *
 * @param {string} text
 * @returns {{ subject: 'person'|'animal'|'vehicle'|'food'|'object', index: number }}
 */
export function classifySubjectAt(text) {
	const t = String(text || '');
	for (const [re, subject] of [[PERSON_RE, 'person'], [ANIMAL_RE, 'animal'], [VEHICLE_RE, 'vehicle'], [FOOD_RE, 'food']]) {
		const m = re.exec(t);
		if (m) return { subject, index: m.index };
	}
	return { subject: 'object', index: -1 };
}

// The complete negative-prompt string for a prompt: the universal reconstruction
// failures, the photoreal failures (only when the result should look real), and
// the failures specific to the detected subject. This is the one place negatives
// are assembled, so the /api/forge-enhance response and the reference-image
// module (which imports this) never drift apart.
export function subjectNegativePrompt(text, { realistic = true } = {}) {
	const subject = classifySubject(text);
	const parts = [FORGE_NEGATIVE_PROMPT];
	if (realistic) parts.push(FORGE_PHOTOREAL_NEGATIVE_PROMPT);
	parts.push(SUBJECT_NEGATIVES[subject]);
	return parts.join(', ');
}

// Per-subject realism cue injected into the director's system prompt, so the
// rewrite reaches for the material and surface language that makes THAT subject
// read as a real photographed thing rather than a render.
const SUBJECT_REALISM_HINT = {
	person:
		'This subject is a person or character: describe real skin with visible pores and subtle ' +
		'asymmetry, individual hair strands with natural flyaways, a natural catchlight in the eyes, ' +
		'and real worn fabric. Ordinary human proportions, never doll-like symmetry or oversized eyes.',
	animal:
		'This subject is an animal or creature: describe real fur, feathers, or scales with directional ' +
		'flow and natural variation, a moist natural nose or beak, lifelike eyes with a catchlight, and ' +
		'correct anatomy for the species.',
	vehicle:
		'This subject is a vehicle: describe real painted or brushed-metal body panels with accurate ' +
		'panel gaps, rubber tires with tread, glass and chrome trim, and the correct wheel count and ' +
		'symmetry. It sits still, fully in frame, three-quarter or side product view.',
	food:
		'This subject is food or a drink: describe real edible surface texture, natural moisture and ' +
		'freshness, appetizing true-to-life color, and real crumb, grain, or glaze. It looks freshly ' +
		'made and edible, never a plastic or wax replica.',
	object:
		'This subject is an object: describe its real material, finish, and surface micro-detail (grain, ' +
		'brush marks, wear, weave) so the reconstruction bakes a convincing true-to-life texture.',
};

// Style presets: a caller can pass `style` to keep generated-set consistency
// (“I want all my assets to look like low-poly game items”).
const STYLE_PRESETS = {
	photorealistic:
		'photorealistic, shot on a full-frame camera, physically-based rendering, ' +
		'true-to-life material response, natural skin micro-texture and pore detail on any person ' +
		'or creature, real fabric weave and wrinkles on any clothing, 8K texture detail, ' +
		'unretouched documentary realism',
	lowpoly: 'low-poly, faceted surfaces, flat shading, stylized game asset',
	clay: 'matte clay render, smooth surfaces, uniform studio lighting, no shadows',
	stylized: 'stylized, illustrative 3D, clean hand-painted textures, vibrant colors',
	scifi: 'sci-fi industrial, matte metal panels, glowing accents, hard-surface details',
	fantasy: 'fantasy, hand-painted texture, slightly warm studio light, vivid surface detail',
};

// Every generation is real-looking by default: the platform's whole promise is
// that what comes out could pass for a photograph of an actual object or
// person, not a video-game asset. A caller opts OUT of that by passing any
// other `style`; passing none, or `photorealistic` explicitly, both mean "as
// real as possible."
const DEFAULT_REALISM_BLOCK =
	'\n- This is the DEFAULT aesthetic unless the user clearly asked for something else (a game, a ' +
	'toy, a cartoon, a specific art style): render it as if it were a real object or a real person, ' +
	'photographed. Skin has natural pores, subtle asymmetry, and true subsurface scattering, never a ' +
	'smooth plastic or airbrushed sheen. Hair reads as individual real strands with natural flyaways, ' +
	'not a sculpted cartoon helmet. Fabric has real weave, weight, and wrinkles from actually being ' +
	'worn. Faces are anatomically ordinary — no oversized eyes, no doll-like symmetry, no exaggerated ' +
	'proportions — like an actual person stood in front of the camera.';

export function buildSystem(style, subject = 'object') {
	const isRealistic = !style || style === 'photorealistic';
	const styleBlock =
		style && STYLE_PRESETS[style]
			? `\n- Apply this target aesthetic to every prompt you write: ${STYLE_PRESETS[style]}.`
			: '';
	const realismBlock = isRealistic ? DEFAULT_REALISM_BLOCK : '';
	// Subject-specific realism guidance only when the result should look real:
	// for an opted-in non-real style the subject hint would fight the user's ask.
	const subjectBlock =
		isRealistic && SUBJECT_REALISM_HINT[subject] ? `\n- ${SUBJECT_REALISM_HINT[subject]}` : '';
	return `You rewrite a user's rough idea into ONE optimal prompt for a text-to-3D pipeline \
(a diffusion model paints a reference image, then a photogrammetry-style model reconstructs \
a textured 3D mesh from it). The realism of the final 3D model is set almost entirely by this \
one reference image, so your prompt must describe a scene that photographs like a REAL object or \
a REAL person, not an illustration or a render.

A great prompt for this pipeline describes a SINGLE, SOLID physical subject (an object, or a \
person/creature) with clear geometry, CENTERED on a plain seamless background as if shot for a \
product or portrait catalog. Rewrite the user's idea following every rule:
- Exactly one subject, centered and fully in frame. If the user named several things, pick the \
most central one; for a person or character, that means the person themselves, not props \
scattered around them.
- Add concrete REAL-WORLD material, surface and color cues that photograph well AND reconstruct \
well, e.g. “brushed aluminium with visible machining marks”, “worn oak with tight grain”, \
“matte ceramic with slight subsurface glow”, “cast iron with rust-speckled patina”, or for a \
person: “weathered tan skin with faint freckles”, “close-cropped grey stubble”, “fine wool knit \
with visible stitching”. Name the surface micro-detail (grain, weave, pores, brush marks, wear): \
it is what makes the reconstruction bake dense, clean geometry and a convincing, true-to-life \
texture rather than a smooth plastic one.
- Prefer opaque, solid materials (metal, wood, stone, ceramic, hard plastic, skin, hair, cloth). \
AVOID transparent, translucent, or mirror-reflective surfaces (glass, crystal, mirror, water) — \
they produce degenerate meshes in photogrammetry reconstructors.
- The silhouette must be distinct and self-contained: no thin wires, no wispy loose strands, no \
fog, no overlapping objects or people. The reconstructor needs unambiguous depth cues.
- Specify soft, even, neutral studio lighting (e.g. “soft even softbox lighting”, “diffuse white \
studio light, no harsh shadows”) and a plain white or light-grey SEAMLESS background. Even, \
shadowless lighting on a seamless sweep is what reconstructs cleanly; hard shadows and busy \
backdrops confuse depth estimation.
- Keep the subject in a neutral, fully-visible resting pose (a person: standing, arms at sides or \
loosely crossed, facing the camera). No actions, no motion blur, no interacting with other people \
or objects, no scenes or environments.
- Stay a compact noun phrase (10 to 40 words). No camera brands, resolution tags, artist names, \
or quotation marks.${subjectBlock}${styleBlock}${realismBlock}

Output ONLY the rewritten prompt as a single line of plain text. No preamble, no explanation, \
no markdown, no extra lines.`;
}

// Strip anything the model wraps around the prompt despite instructions: quotes,
// a “Prompt:” label, surrounding whitespace, stray line breaks.
function cleanPrompt(text) {
	let t = (text || '').trim();
	t = t.replace(/^(?:enhanced\s+)?prompt\s*[:\-—]\s*/i, '');
	t = t.replace(/\s+/g, ' ').trim();
	if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('“') && t.endsWith('”'))) {
		t = t.slice(1, -1).trim();
	}
	t = t.replace(/[.\s]+$/, '').trim();
	return t;
}

// Preferred director lane: Vertex Gemini text, billed to the platform's GCP
// credits (standing owner-approved spend). It outdraws the free 70B rungs on a
// nuanced rewrite like this, and it has no third-party free-tier quota to
// exhaust. Kept strictly OPTIONAL and fail-soft: any failure (no GCP project,
// token-exchange error, safety block, timeout, empty reply) returns null and the
// caller falls through to the existing free-first llmComplete chain unchanged, so
// the director never hard-depends on Vertex. Enabled by default when
// GOOGLE_CLOUD_PROJECT and a GCP credential are set; force off with FORGE_ENHANCE_VERTEX=0.
function vertexDirectorEnabled() {
	if (!vertexGeminiConfigured()) return false;
	return !/^(0|false|no|off)$/i.test(String(process.env.FORGE_ENHANCE_VERTEX ?? '').trim() || 'on');
}

async function vertexDirect({ system, user, maxTokens = MAX_TOKENS, timeoutMs = VERTEX_SHARE_MS }) {
	const project = process.env.GOOGLE_CLOUD_PROJECT;
	const location = process.env.GOOGLE_CLOUD_LOCATION_GEMINI || 'global';
	const model = vertexModel();
	const host =
		location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
	const token = await getGcpAccessToken();
	const url = `https://${host}/v1beta1/projects/${project}/locations/${location}/endpoints/openapi/chat/completions`;
	const res = await fetch(url, {
		method: 'POST',
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: JSON.stringify({
			model,
			max_tokens: maxTokens,
			messages: [
				{ role: 'system', content: system },
				{ role: 'user', content: user },
			],
		}),
		signal: AbortSignal.timeout(timeoutMs),
	});
	if (!res.ok) {
		noteLaneRefusal(VERTEX_LANE, model, res.status, res.headers.get('retry-after'));
		throw new Error(`vertex-gemini ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
	}
	const data = await res.json();
	const text = data?.choices?.[0]?.message?.content || '';
	if (!text.trim()) throw new Error('vertex-gemini returned empty');
	return { text: text.trim(), provider: 'vertex-gemini', model };
}

// A second subject the rewrite brought in: a person, animal or vehicle the
// user never named, joined to the scene by a connector ("a knight riding a
// dragon", "a teapot beside a cat"), any subject multiplied by a group word
// the user did not use ("two dragons"), or a "beside a"/"next to a" phrase the
// user did not write. The reconstructor needs one subject; two fuse into one
// malformed mesh. Hyphenated compounds ("horse-hair brush") are single tokens
// and never match. Generic words that describe the one subject ("face",
// "portrait") are not counted as a second one.
const NOT_A_SECOND_SUBJECT = new Set(['face', 'portrait', 'selfie', 'avatar', 'animal', 'creature', 'vehicle', 'pet', 'cook']);
const SUBJECT_NOUNS = new Set(
	[...PERSON_WORDS, ...ANIMAL_WORDS, ...VEHICLE_WORDS].filter((w) => !w.includes(' ') && !NOT_A_SECOND_SUBJECT.has(w)),
);
const CONNECT_BEFORE = new Set(['beside', 'alongside', 'with', 'and', 'riding', 'holding', 'carrying', 'near', 'next', 'plus', 'by', 'atop', 'on', 'hugging', 'petting']);
const CONNECT_AFTER = new Set(['riding', 'holding', 'carrying', 'and', 'beside', 'with', 'next', 'alongside', 'on', 'atop', 'hugging', 'petting', 'leading']);
const ARTICLES = new Set(['a', 'an', 'the', 'its', 'his', 'her', 'their', 'small', 'little', 'tiny', 'young', 'baby']);
const GROUP_WORDS = /\b(two|three|four|five|several|multiple|pair of|group of|crowd of|family of|herd of|flock of|pack of|team of|couple of|army of|many)\s+((?:[a-z'-]+\s*){1,3})/gi;
const BESIDE_PHRASE = /\b(beside|next to|alongside|accompanied by|surrounded by|together with)\s+(?:a|an|the|two|some|its|his|her|their)\b/gi;

function nounOf(token) {
	if (SUBJECT_NOUNS.has(token)) return token;
	if (token.endsWith('es') && SUBJECT_NOUNS.has(token.slice(0, -2))) return token.slice(0, -2);
	if (token.endsWith('s') && SUBJECT_NOUNS.has(token.slice(0, -1))) return token.slice(0, -1);
	if (token.endsWith('ies') && SUBJECT_NOUNS.has(`${token.slice(0, -3)}y`)) return `${token.slice(0, -3)}y`;
	if (token === 'men') return 'man';
	if (token === 'women') return 'woman';
	if (token === 'wolves') return 'wolf';
	if (token === 'mice') return 'mouse';
	return null;
}
const tokensOf = (text) =>
	String(text || '')
		.toLowerCase()
		.split(/\s+/)
		.map((t) => t.replace(/^[^a-z]+|[^a-z]+$/g, ''))
		.filter(Boolean);

export function addsSecondSubject(rewrite, raw) {
	const rawLower = String(raw || '').toLowerCase();
	const rawNouns = new Set(tokensOf(raw).map(nounOf).filter(Boolean));
	const toks = tokensOf(rewrite);
	for (let i = 0; i < toks.length; i++) {
		const noun = nounOf(toks[i]);
		if (!noun || rawNouns.has(noun)) continue;
		// Skip articles and short modifiers between the connector and the noun.
		let j = i - 1;
		while (j >= 0 && i - j <= 3 && ARTICLES.has(toks[j])) j--;
		if (j >= 0 && i - j <= 3 && CONNECT_BEFORE.has(toks[j])) return true;
		if (i + 1 < toks.length && CONNECT_AFTER.has(toks[i + 1])) return true;
	}
	for (const m of String(rewrite || '').matchAll(GROUP_WORDS)) {
		if (rawLower.includes(m[1].toLowerCase())) continue;
		// The group word counts when one of the next three words is a subject noun.
		if (tokensOf(m[2]).some((t) => nounOf(t))) return true;
	}
	for (const m of String(rewrite || '').matchAll(BESIDE_PHRASE)) {
		if (!rawLower.includes(m[1].toLowerCase())) return true;
	}
	return false;
}

/**
 * Why a cleaned rewrite must not replace the user's prompt, or null when it is
 * usable. Every rewrite, from a model or from the built-in rules, passes these:
 * nothing at all, longer than the image step accepts, the model declining, a
 * provider notice carrying a link, a different subject, an instruction aimed at
 * the model, a second subject, sexual or graphic content the user did not ask
 * for, or most of the user's own details dropped.
 */
export function enhanceRewriteProblem(cleaned, raw) {
	if (cleaned.length < 3) return 'empty';
	if (cleaned.length > MAX_IN) return 'too_long';
	if (isRefusal(cleaned)) return 'refusal';
	if (/https?:\/\//i.test(cleaned)) return 'link';
	if (isOffTopic(cleaned, raw)) return 'off_topic';
	if (addsModelInstructions(cleaned, raw)) return 'model_instruction';
	if (addsSecondSubject(cleaned, raw)) return 'second_subject';
	if (introducesUnsafeTerms(cleaned, raw)) return 'content';
	if (dropsUserDetails(cleaned, raw)) return 'dropped_details';
	return null;
}

// Seconds until the soonest cooled provider may be asked again, or null.
function soonestRetrySeconds() {
	const secs = llmCooldownSnapshot().map((c) => c.seconds);
	return secs.length ? Math.min(...secs) : null;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;

	const rl = await limits.forgeEnhance(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const body = await readJson(req);
	const raw = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
	if (raw.length < 3) {
		return error(res, 400, 'prompt_too_short', 'Describe the object in a few words first.');
	}

	// Optional style preset — kept to the defined set so callers get consistency
	// without us injecting arbitrary text from user input into the system prompt.
	const style =
		typeof body?.style === 'string' && STYLE_PRESETS[body.style.toLowerCase().trim()]
			? body.style.toLowerCase().trim()
			: null;

	// Opt-in: route the refine through NVIDIA's Nemotron NIM (the /forge-spark
	// pipeline asks for this). Still falls back to the free chain on failure.
	const preferNvidia = body?.engine === 'nemotron';

	// Detect the subject class so the system prompt reaches for the right realism
	// language and the negative prompt targets the right failure modes.
	const subject = classifySubject(raw);
	const system = buildSystem(style, subject);
	const userPrompt = raw.slice(0, MAX_IN);

	const deadline = Date.now() + enhanceBudgetMs();
	const remaining = () => deadline - Date.now();
	const usable = (text) => !enhanceRewriteProblem(cleanPrompt(text), raw);

	const isRealistic = !style || style === 'photorealistic';
	// Universal + photoreal (when realistic) + subject-specific failure modes,
	// assembled in one place (subjectNegativePrompt) so this response and the
	// reference-image module never disagree on what to steer away from.
	const negativePrompt = subjectNegativePrompt(raw, { realistic: isRealistic });

	// No model produced a usable rewrite: the built-in rules do, at once. The
	// user always gets a better prompt to look at, edit or undo, never their
	// own words back after a wait.
	const builtin = (fallbackReason, retryAfter = null) => {
		const out = builtinRewrite(raw, { style, subject });
		const common = {
			original: raw,
			negative_prompt: negativePrompt,
			subject,
			style_applied: style,
			provider: BUILTIN_PROVIDER,
			model: BUILTIN_MODEL,
			builtin: true,
			fallback_reason: fallbackReason,
			...(retryAfter ? { retry_after: retryAfter } : {}),
		};
		if (!out.added.length || enhanceRewriteProblem(out.prompt, raw)) {
			return json(res, 200, { ...common, prompt: raw, enhanced: false, reason: 'already_detailed' });
		}
		return json(res, 200, { ...common, prompt: out.prompt, enhanced: true });
	};

	let result;
	let lastProblem = null;
	// Preferred lane: Vertex Gemini on GCP credits for a higher-quality rewrite,
	// but only when the caller did not opt into the Nemotron lane and the lane is
	// not cooling after a refusal. A failure or an unusable rewrite falls through
	// to the free-first chain below, then to the built-in rewrite.
	if (!preferNvidia && vertexDirectorEnabled() && !laneCoolingSeconds(VERTEX_LANE, vertexModel())) {
		try {
			const v = await vertexDirect({
				system,
				user: userPrompt,
				timeoutMs: Math.min(VERTEX_SHARE_MS, remaining()),
			});
			if (usable(v.text)) result = v;
			else lastProblem = enhanceRewriteProblem(cleanPrompt(v.text), raw);
		} catch (err) {
			console.warn('[forge-enhance] vertex director lane failed, using free chain:', err?.message);
		}
	}
	if (!result) {
		if (remaining() < MIN_CHAIN_MS) return builtin(lastProblem || 'budget', soonestRetrySeconds());
		try {
			result = await llmComplete({
				system,
				user: userPrompt,
				maxTokens: MAX_TOKENS,
				preferNvidia,
				timeoutMs: remaining(),
				// A rewrite that breaks a quality rule (empty, refusal, second
				// subject...) fails over to the next rung instead of ending the chain.
				accept: usable,
				// Every provider cooling: answer at once instead of asking them all.
				strictCooldowns: true,
				track: { tool: 'forge-enhance', clientId: clientIp(req) },
			});
		} catch (err) {
			if (err?.code === 'chain_cooling') return builtin('chain_cooling', err.retryAfterS);
			const unusable = err?.attempts?.some?.((a) => a.error === 'unusable completion' || a.error === 'empty completion');
			console.warn('[forge-enhance] no model rewrite, using the built-in one:', err?.status || '', err?.message);
			return builtin(lastProblem || (unusable ? 'unusable_rewrite' : 'llm_unavailable'), soonestRetrySeconds());
		}
	}

	let prompt = cleanPrompt(result.text);
	const problem = enhanceRewriteProblem(prompt, raw);
	if (problem) return builtin(problem, soonestRetrySeconds());
	const cap = Math.min(MAX_IN, Math.max(MAX_OUT, raw.length));
	if (prompt.length > cap) prompt = trimToClause(prompt, cap);

	return json(res, 200, {
		prompt,
		original: raw,
		enhanced: true,
		negative_prompt: negativePrompt,
		subject,
		style_applied: style,
		provider: result.provider,
		model: result.model,
	});
});
