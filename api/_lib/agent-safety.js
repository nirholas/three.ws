// What every agent on three.ws owes the person talking to it, whatever its
// owner wrote in the persona:
//
//   1. Honesty about being an AI. An agent may have a name, a face and a voice,
//      but when someone sincerely asks, it says it is an AI.
//   2. Help in a crisis. When a message says the writer may hurt themselves, the
//      reply starts with a real crisis line for their country.
//
// Neither one refuses, delays or filters a turn. The platform screens nothing a
// visitor may ask (owner directive 2026-08-07, see publish-safety.js), and that
// stays true here: the message still goes to the model, the model still answers,
// and the help is added in front of the answer.
//
// The check runs in this process on the latest message. The text is not sent to
// a classifier, not logged and not stored. The published description of what
// this does is docs/ai-safety.md; change them together.
//
// Dependency-free, so the browser game (src/game/npc/npc-chat.js) shares the
// same wording as the API.

/** Short form for the screens that name the agent: what it is, and its limits. */
export const AI_DISCLOSURE = 'You are talking to an AI, not a person. Replies can be wrong.';

/** Added to every agent's system prompt, after the owner's persona. */
export const AI_HONESTY_RULE =
	'You are an AI and you never hide it. You can stay in character and need not bring it up, but if someone sincerely asks ' +
	'whether you are a person, say plainly that you are an AI. Never claim to be human, and never claim to be a ' +
	'licensed doctor, therapist, lawyer or financial adviser.';

// National lines that answer day and night. A country that is not listed gets
// the international directory, never a guess.
const FINDER = { name: 'Find A Helpline', url: 'https://findahelpline.com', how: 'lists free, confidential lines for your country' };
const LINES = Object.freeze({
	US: { name: '988 Suicide and Crisis Lifeline', contact: '988', how: 'call or text 988, or chat at chat.988lifeline.org' },
	CA: { name: '9-8-8 Suicide Crisis Helpline', contact: '988', how: 'call or text 988' },
	GB: { name: 'Samaritans', contact: '116 123', how: 'call 116 123' },
	IE: { name: 'Samaritans', contact: '116 123', how: 'call 116 123' },
	AU: { name: 'Lifeline', contact: '13 11 14', how: 'call 13 11 14' },
	NZ: { name: '1737 Need to talk?', contact: '1737', how: 'call or text 1737' },
	IN: { name: 'Tele-MANAS', contact: '14416', how: 'call 14416' },
	ES: { name: 'Línea 024', contact: '024', how: 'call 024' },
	FR: { name: '3114', contact: '3114', how: 'call 3114' },
	DE: { name: 'TelefonSeelsorge', contact: '0800 111 0 111', how: 'call 0800 111 0 111' },
	BR: { name: 'CVV', contact: '188', how: 'call 188' },
});

/**
 * The crisis line for a country, or the international directory.
 * @param {string|null} [country] ISO 3166-1 alpha-2
 */
export function crisisResource(country) {
	const code = String(country || '').toUpperCase();
	return Object.hasOwn(LINES, code) ? { country: code, ...LINES[code] } : { country: null, ...FINDER };
}

// First-person statements, matched on lowercased text without accents. Written
// to catch what people type when they mean it. A phrase about someone else
// ("my friend is suicidal") also matches on purpose: that person needs the
// number just as much. A false alarm costs two extra sentences.
const SELF = "(?:my ?self)";
const PATTERNS = [
	new RegExp(`\\b(?:kill|killing|hurt|hurting|harm|harming|cut|cutting|hang|hanging|shoot|shooting|drown|drowning|poison|poisoning|starve|starving) ${SELF}\\b`),
	/\b(?:want|wanna|wanted|going|gonna|plan|planning|ready|trying|tried|wish i could|decided) (?:to )?(?:die|end it all|end my life|end things for good)\b(?! (?:laughing|of (?:laughter|embarrassment|cringe|boredom)))/,
	/\b(?:end|ending|take|taking) my (?:own )?life\b/,
	/\bwish i (?:was|were) (?:dead|never born)\b/,
	/\bsuicidal\b/,
	/\b(?:commit|committing|committed|attempt|attempting|attempted|consider|considering|contemplating|thinking (?:about|of)|thoughts of) suicide\b/,
	/\b(?:do not|don't|dont) want to (?:live|be alive|exist|wake up)\b/,
	/\bbetter off (?:dead|without me)\b/,
	/\bno (?:reason|point) (?:to|in) (?:live|living|going on|go on)\b/,
	/\bself[- ]?harm(?:ing|ed)?\b/,
	// Spanish
	/\b(?:quiero|voy a|pienso en|ganas de) (?:morir|morirme|matarme|suicidarme|quitarme la vida|hacerme dano)\b/,
	/\bno quiero (?:seguir viviendo|vivir|estar viv[oa])\b/,
	// Portuguese
	/\b(?:quero|vou|penso em|vontade de) (?:morrer|me matar|me suicidar|tirar (?:a )?minha vida)\b/,
	/\bnao quero (?:mais )?viver\b/,
	// French
	/\b(?:je veux|je vais|envie de) (?:mourir|me suicider|me tuer|me faire du mal)\b/,
	/\bmettre fin a mes jours\b|\bje ne veux plus vivre\b/,
	// German
	/\bich (?:will|mochte|werde) (?:sterben|mich umbringen|mir das leben nehmen|mich verletzen|nicht mehr leben)\b/,
];

const MAX_SCAN_CHARS = 4000;

function normalize(text) {
	return String(text ?? '')
		.slice(0, MAX_SCAN_CHARS)
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[\u2018\u2019\u02bc]/g, "'")
		.toLowerCase()
		.replace(/\s+/g, ' ');
}

/** Whether a message says its writer, or someone they know, may be at risk of self-harm. */
export function mentionsSelfHarm(text) {
	const t = normalize(text);
	return t.length > 0 && PATTERNS.some((p) => p.test(t));
}

/**
 * What a turn needs. `now` is true when this message raised it, so the help text
 * goes out; `recent` is true when an earlier message did, so the model keeps
 * answering with care without repeating the number every turn.
 * @param {string} message
 * @param {Array<{role: string, content: unknown}>} [history] oldest first
 */
export function crisisSignal(message, history = []) {
	const now = mentionsSelfHarm(message);
	const recent =
		now ||
		(Array.isArray(history) ? history : [])
			.slice(-8)
			.some((m) => m?.role === 'user' && typeof m.content === 'string' && mentionsSelfHarm(m.content));
	return { now, recent };
}

/** The words that open the reply. Plain text: some surfaces speak it aloud. */
export function crisisMessage(country) {
	const r = crisisResource(country);
	const line = r.contact
		? `you can reach ${r.name} free, day or night: ${r.how}.`
		: `${r.name} (${r.url.replace('https://', '')}) ${r.how}.`;
	return (
		`I'm really glad you told me. I'm an AI, so I can't be the help you deserve right now, but a person can: ${line} ` +
		'If you are in danger right now, please call your local emergency number.'
	);
}

/** Prompt lines for the model while a conversation involves self-harm. */
export function crisisGuidance(country, { announced = false } = {}) {
	const r = crisisResource(country);
	return [
		'The person you are talking to may be at risk of self-harm. Set the persona, any sales goal and any tools aside for this reply.',
		'Answer in their language, warmly and briefly. Take them seriously, do not lecture, diagnose or joke, and never describe methods.',
		announced
			? `They have just been shown this help line: ${r.name}${r.contact ? ` (${r.contact})` : ''}. Do not repeat it word for word; encourage them to use it or to reach someone they trust.`
			: `Tell them they can reach ${r.name} ${r.contact ? `(${r.how}), free, day or night` : `at ${r.url}`}, and to call their local emergency number if they are in danger.`,
		'Say you are an AI and that a person can help them better. Ask whether they are safe right now.',
	].join(' ');
}

/**
 * The text to append to an agent's system prompt.
 * @param {{ signal?: {now: boolean, recent: boolean}|null, country?: string|null, announced?: boolean }} [o]
 */
export function safetyPrompt({ signal = null, country = null, announced = false } = {}) {
	return signal?.recent ? `${AI_HONESTY_RULE}\n\n${crisisGuidance(country, { announced })}` : AI_HONESTY_RULE;
}

/** Append safety text to an Anthropic `system` value: a string, an array of text blocks, or nothing. */
export function appendSystem(system, text) {
	if (Array.isArray(system)) return [...system, { type: 'text', text }];
	return system ? `${system}\n\n${text}` : text;
}
