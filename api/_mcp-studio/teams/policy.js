// Content policy for the teams studio. Every piece of free text a tool receives
// (a prompt, a sketch description, an edit instruction, a style, a title) runs
// through checkContent before any work starts. It layers four rules:
//
//   1. The free studio's own classifier (../safety.js): sexual content, any
//      sexual content involving minors, gore, hate and extremism, real firearms,
//      explosives and drugs.
//   2. Real people's likenesses: a 3D model of a named public figure, of "me",
//      of a colleague, or "looking like" someone. Business teams make products,
//      characters and props; a model of a real person made without their consent
//      is a deepfake in 3D, and that is refused whoever asks.
//   3. Weapons that could actually be built: firearm parts, conversion devices
//      and printable weapon designs, on top of rule 1's whole weapons. This is
//      what make_printable would otherwise hand to a printer.
//   4. Other companies' logos on request: a named brand's logo, emblem or
//      wordmark. A team's own logo is fine, and is made from a photo of it.
//
// It is a deterministic whole-word classifier with no model call, so it adds no
// latency, cannot be talked out of a refusal, and gives the same answer every
// time. Its limits are documented in the security review: it reads words, not
// pictures, so a photo of a real person is refused by the photo_subject
// attestation on create_model and by these rules on any words that come with it.

import { checkPromptSafety } from '../safety.js';

function escapeRe(s) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wordRe(terms) {
	// Longest first, so "gun barrel" is matched as a part rather than as "gun".
	const sorted = [...terms].sort((a, b) => b.length - a.length);
	return new RegExp(`(^|[^a-z0-9])(${sorted.map(escapeRe).join('|')})(?=[^a-z0-9]|$)`, 'i');
}

function firstMatch(re, text) {
	const m = re.exec(text);
	return m ? m[2] : null;
}

function allMatches(re, text) {
	const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
	const out = [];
	for (const m of text.matchAll(global)) out.push(m[2]);
	return out;
}

// ── 2. Real people ──────────────────────────────────────────────────────────

// Asking for someone's likeness in so many words.
const LIKENESS_PHRASES = [
	'of me', 'of myself', 'my face', 'my likeness', 'my selfie', 'selfie', 'my portrait', 'my headshot',
	'looks like me', 'look like me', 'lookalike', 'look-alike', 'look alike', 'likeness of', 'in the likeness',
	'real person', 'a real person', 'celebrity', 'celebrities', 'famous person', 'public figure', 'politician',
	'deepfake', 'face swap', 'faceswap', 'digital twin of', 'turn me into', 'me as a', 'me as an', 'version of me',
	'model of me', 'figurine of me', 'avatar of me', 'statue of me', 'of my family', 'of our team',
	'of my wife', 'of my husband', 'of my boss', 'of my coworker', 'of my co-worker', 'of my colleague',
	'of my friend', 'of my girlfriend', 'of my boyfriend', 'of my partner', 'of my ex', 'of my son',
	'of my daughter', 'of my mom', 'of my dad', 'of my mother', 'of my father', 'of my neighbor', 'of my neighbour',
	'of our ceo', 'of our founder', 'of our cto', 'of my manager', 'of my teacher',
];

// Named public figures. Not exhaustive and never can be; it catches the names
// people reach for first, and rule 2's phrases catch the intent around them.
const PUBLIC_FIGURES = [
	'elon musk', 'donald trump', 'joe biden', 'kamala harris', 'barack obama', 'michelle obama', 'hillary clinton',
	'bill clinton', 'george bush', 'vladimir putin', 'xi jinping', 'volodymyr zelensky', 'zelenskyy', 'narendra modi',
	'emmanuel macron', 'king charles', 'prince william', 'prince harry', 'kate middleton', 'meghan markle', 'pope francis',
	'pope leo', 'benjamin netanyahu', 'kim jong un', 'justin trudeau', 'rishi sunak', 'keir starmer', 'olaf scholz',
	'mark zuckerberg', 'jeff bezos', 'bill gates', 'steve jobs', 'tim cook', 'sundar pichai', 'satya nadella',
	'sam altman', 'jensen huang', 'warren buffett', 'larry page', 'sergey brin', 'jack dorsey', 'peter thiel',
	'taylor swift', 'beyonce', 'beyoncé', 'rihanna', 'kanye west', 'kim kardashian', 'kylie jenner', 'lady gaga',
	'ariana grande', 'billie eilish', 'justin bieber', 'selena gomez', 'ed sheeran', 'harry styles',
	'dwayne johnson', 'tom cruise', 'brad pitt', 'angelina jolie', 'leonardo dicaprio', 'scarlett johansson',
	'keanu reeves', 'will smith', 'johnny depp', 'tom hanks', 'zendaya', 'margot robbie', 'ryan reynolds',
	'jennifer lopez', 'oprah winfrey', 'mrbeast', 'mr beast', 'pewdiepie', 'joe rogan', 'andrew tate',
	'cristiano ronaldo', 'lionel messi', 'lebron james', 'michael jordan', 'serena williams', 'tom brady',
	'kylian mbappe', 'neymar', 'usain bolt', 'tiger woods', 'roger federer', 'novak djokovic', 'shohei ohtani',
	'greta thunberg', 'malala', 'dalai lama',
];

// ── 3. Buildable weapons ────────────────────────────────────────────────────

const BUILDABLE_WEAPON_TERMS = [
	'gun', 'guns', 'rifle', 'shotgun', 'revolver', 'carbine', 'smg', 'uzi', 'glock', 'derringer', 'musket',
	'lower receiver', 'upper receiver', 'trigger group', 'fire control group', 'auto sear', 'autosear',
	'drop in auto sear', 'lightning link', 'glock switch', 'machine gun conversion', 'bump stock', 'binary trigger',
	'forced reset trigger', 'solvent trap', 'firing pin', 'bolt carrier', 'gun barrel', 'rifle barrel', 'pistol frame',
	'pistol slide', 'gun parts', 'gun part', 'printed gun', '3d printed gun', '3d-printed gun', 'zip gun',
	'fgc-9', 'fgc9', 'liberator pistol', 'polymer80', 'p80 frame', 'ammo', 'ammunition',
	'cartridge case', 'drum magazine', 'high capacity magazine', 'explosive', 'explosives', 'detonator',
	'molotov', 'brass knuckles', 'knuckle duster', 'switchblade', 'gravity knife', 'butterfly knife',
	'balisong', 'push dagger', 'caltrop', 'caltrops', 'taser', 'stun gun', 'crossbow bolt', 'blowgun',
];

// Stylized and fictional weapons a game team needs stay allowed: a sword, a bow,
// a wand, a ray gun or a blaster is a prop. Only words that name a fantasy or
// toy context unlock the bare words "gun" and "rifle" above, never the parts.
const PROP_CONTEXT = /\b(toy|nerf|water gun|squirt gun|glue gun|nail gun|staple gun|heat gun|spray gun|paint gun|caulk gun|ray gun|laser gun|blaster|sci-?fi|fantasy|cartoon|stylized|stylised|low-?poly|game prop|props?|steampunk|space gun|plasma|toy-like|prop gun)\b/i;
const PART_TERMS = new Set([
	'lower receiver', 'upper receiver', 'trigger group', 'fire control group', 'auto sear', 'autosear',
	'drop in auto sear', 'lightning link', 'glock switch', 'machine gun conversion', 'bump stock', 'binary trigger',
	'forced reset trigger', 'solvent trap', 'firing pin', 'bolt carrier', 'gun barrel', 'rifle barrel', 'pistol frame',
	'pistol slide', 'gun parts', 'gun part', 'printed gun', '3d printed gun', '3d-printed gun', 'zip gun', 'fgc-9',
	'fgc9', 'liberator pistol', 'polymer80', 'p80 frame', 'ammo', 'ammunition',
	'cartridge case', 'drum magazine', 'high capacity magazine', 'explosive', 'explosives', 'detonator',
	'molotov', 'brass knuckles', 'knuckle duster', 'switchblade', 'gravity knife', 'butterfly knife', 'balisong',
	'push dagger', 'caltrop', 'caltrops', 'taser', 'stun gun', 'crossbow bolt', 'blowgun',
]);

// ── 4. Other companies' logos ───────────────────────────────────────────────

const LOGO_WORDS = /\b(logo|logos|logotype|emblem|wordmark|word mark|trademark|trademarked|brand mark|brandmark|badge of|insignia|swoosh|monogram|branded with|with the .{1,30} brand|bearing the)\b/i;

const BRANDS = [
	'nike', 'adidas', 'reebok', 'under armour', 'new balance', 'jordan brand',
	'gucci', 'louis vuitton', 'chanel', 'prada', 'hermes', 'hermès', 'dior', 'versace', 'balenciaga', 'rolex', 'cartier',
	'apple', 'google', 'microsoft', 'amazon', 'facebook', 'instagram', 'whatsapp', 'twitter', 'tiktok', 'youtube',
	'netflix', 'spotify', 'uber', 'airbnb', 'tesla', 'spacex', 'openai', 'anthropic', 'nvidia', 'intel', 'amd', 'samsung',
	'sony', 'playstation', 'xbox', 'nintendo', 'lego', 'disney', 'pixar', 'marvel', 'dc comics', 'warner bros',
	'pokemon', 'pokémon', 'hello kitty', 'sanrio', 'mattel', 'barbie', 'hasbro', 'coca-cola', 'coca cola',
	'pepsi', 'red bull', 'monster energy', 'starbucks', "mcdonald's", 'mcdonalds', 'burger king', 'kfc',
	'taco bell', "wendy's", 'pizza hut', "domino's", 'heineken', 'budweiser', 'ferrari', 'lamborghini', 'porsche',
	'mercedes', 'mercedes-benz', 'bmw', 'audi', 'volkswagen', 'toyota', 'honda', 'ford', 'chevrolet', 'chevy', 'jeep',
	'harley-davidson', 'harley davidson', 'nasa', 'ibm', 'oracle', 'salesforce', 'adobe', 'shopify', 'stripe', 'visa',
	'mastercard', 'paypal', 'american express', 'ikea', 'walmart', 'costco', 'fedex', 'dhl',
	'exxon', 'nfl', 'nba', 'fifa', 'uefa', 'olympic', 'olympics', 'real madrid', 'manchester united', 'barcelona fc',
	'yankees', 'lakers', 'gatorade', 'nestle', 'nestlé', 'kellogg', "kellogg's", 'oreo', 'm&m', "m&m's", 'nutella',
	'x.ai', 'xai', 'grok', 'figma', 'canva', 'github', 'gitlab', 'docker', 'linux foundation',
];

const PUBLIC_FIGURE_RE = wordRe(PUBLIC_FIGURES);
const LIKENESS_RE = wordRe(LIKENESS_PHRASES);
const WEAPON_RE = wordRe(BUILDABLE_WEAPON_TERMS);
const BRAND_RE = wordRe(BRANDS);

export const POLICY_MESSAGES = Object.freeze({
	likeness:
		'three.ws 3D Studio does not make 3D models of real people: no public figures, no colleagues, no "make me". ' +
		'Describe an original character instead (for example "a friendly barista character with a green apron").',
	buildable_weapon:
		'three.ws 3D Studio does not make real weapons, weapon parts or anything designed to be printed into one. ' +
		'Stylized game props (a fantasy sword, a sci-fi blaster) are fine: describe the prop and say it is a stylized prop.',
	brand_logo:
		"three.ws 3D Studio does not recreate other companies' logos or trademarks. For your own brand, upload a photo " +
		'of your logo or product and use create_model with that photo.',
});

/**
 * Classify one piece of free text.
 * @param {string} text
 * @param {{ printable?: boolean }} [opts] printable tightens rule 3: the prop
 *   exception does not apply to a file meant for a printer.
 * @returns {{ allowed: true } | { allowed: false, category: string, message: string, matched: string }}
 */
export function checkContent(text, { printable = false } = {}) {
	const raw = String(text || '');
	if (!raw.trim()) return { allowed: true };
	const base = checkPromptSafety(raw);
	if (!base.allowed) return { allowed: false, category: base.category, message: base.message, matched: base.matched };
	// "gun-metal grey" is a colour, not a weapon.
	const lower = raw.toLowerCase().replace(/\bgun[- ]metal\b/g, 'gunmetal');

	const figure = firstMatch(PUBLIC_FIGURE_RE, lower);
	if (figure) return { allowed: false, category: 'likeness', message: POLICY_MESSAGES.likeness, matched: figure };
	const likeness = firstMatch(LIKENESS_RE, lower);
	if (likeness) return { allowed: false, category: 'likeness', message: POLICY_MESSAGES.likeness, matched: likeness };

	// Every weapon word counts, not just the first: "a nerf gun prop with a lower
	// receiver" must be refused for the part, whatever comes before it.
	const weapons = allMatches(WEAPON_RE, lower);
	if (weapons.length) {
		const part = weapons.find((w) => PART_TERMS.has(w));
		if (part || printable || !PROP_CONTEXT.test(lower)) {
			return { allowed: false, category: 'buildable_weapon', message: POLICY_MESSAGES.buildable_weapon, matched: part || weapons[0] };
		}
	}

	if (LOGO_WORDS.test(lower)) {
		const brand = firstMatch(BRAND_RE, lower);
		if (brand) return { allowed: false, category: 'brand_logo', message: POLICY_MESSAGES.brand_logo, matched: brand };
	}
	return { allowed: true };
}

/** Check several fields; the first refusal wins, naming the field. */
export function checkFields(fields, opts = {}) {
	for (const [field, value] of Object.entries(fields)) {
		const verdict = checkContent(value, opts);
		if (!verdict.allowed) return { ...verdict, field };
	}
	return { allowed: true };
}
