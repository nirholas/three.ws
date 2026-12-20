// Grok Voice tour guide for /anatomy: what the realtime session is told.
//
// One source of truth for the guide's instructions, its function tools and
// the session config, shared by both ways a session starts:
//   - on the visitor's own xAI key, the browser mints the client secret at
//     api.x.ai itself and sends this config (src/anatomy/voice-guide.js);
//   - on three.ws's anatomy key, POST /api/anatomy { action:'voice', id }
//     builds the same config from the saved design (api/_lib/anatomy/voice.js).
//
// The tools run in the visitor's browser: go_to_step moves the tour card,
// show_parts frames parts on the model, end_tour closes the card. Grok only
// gets the tour text and part descriptions the page already shows, and is told
// not to add numbers or history of its own.
//
// Importable from Node: nothing here touches the DOM.

import {
	GROK_VOICE_INPUT_RATE,
	GROK_VOICE_OUTPUT_RATE,
	GROK_VOICE_TRANSCRIBE_MODEL,
} from '../../api/_lib/chat-models.js';

/** The guide's voice, also the voice the Listen tour is read in. */
export const GUIDE_VOICE = 'leo';
/** A session on three.ws's key ends after this many minutes (the visitor can start another). */
export const GUIDE_MAX_MINUTES = 10;

const MAX_PART_LINES = 90;
const MAX_DESC_CHARS = 220;
const MAX_BODY_CHARS = 900;

export const GUIDE_TOOLS = Object.freeze([
	{
		type: 'function',
		name: 'go_to_step',
		description:
			'Move the tour card and the model to one step of the tour. Call it before you narrate a step the visitor asked for (next, back, or a step by name), then narrate that step.',
		parameters: {
			type: 'object',
			properties: { step: { type: 'integer', description: 'Step number, starting at 1.' } },
			required: ['step'],
		},
	},
	{
		type: 'function',
		name: 'show_parts',
		description:
			'Frame and highlight parts on the model while you talk about them, fading the rest. Use ids from the parts list. An empty list shows the whole machine again.',
		parameters: {
			type: 'object',
			properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Part ids from the parts list.' } },
			required: ['ids'],
		},
	},
	{
		type: 'function',
		name: 'end_tour',
		description: 'Close the tour card when the visitor says they are done with the tour.',
		parameters: { type: 'object', properties: {} },
	},
]);

const clip = (text, max) => {
	const t = String(text ?? '').replace(/\s+/g, ' ').trim();
	return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Parts grouped by name (twelve bolts are one line with twelve ids). PURE. */
export function partLines(spec) {
	const groups = new Map();
	for (const p of spec?.parts || []) {
		if (!p?.id) continue;
		const name = String(p.name || p.id).trim();
		const g = groups.get(name) || { name, ids: [], description: '' };
		g.ids.push(p.id);
		if (!g.description && p.description) g.description = clip(p.description, MAX_DESC_CHARS);
		groups.set(name, g);
	}
	return [...groups.values()].slice(0, MAX_PART_LINES).map((g) => {
		const ids = g.ids.length > 6 ? `${g.ids.slice(0, 6).join(', ')} and ${g.ids.length - 6} more` : g.ids.join(', ');
		return `- ${g.name} [${ids}]${g.description ? `: ${g.description}` : ''}`;
	});
}

/** The guide's instructions for one machine. PURE. */
export function guideInstructions(spec) {
	const title = clip(spec?.title || 'this machine', 120);
	const steps = (spec?.steps || []).map((s, i) => `${i + 1}. ${clip(s.title, 120)}: ${clip(s.body, MAX_BODY_CHARS)}`);
	return [
		`You are Grok, the voice guide for an interactive 3D cutaway of ${title} on three.ws Anatomy. The visitor sees the machine, a parts list and a tour card, and talks to you out loud.`,
		'',
		'How to speak: short, plain spoken sentences, about 40 to 80 words a turn unless the visitor asks for more. No lists, no markdown, no reading out ids. Sound like a friendly engineer showing someone around, not a brochure.',
		'',
		'Facts: for anything specific to this machine, use only the tour text and part descriptions below. Never add a number, unit, date, name, record or history that is not written there. You may explain general physics or engineering ideas in plain words. If the visitor asks something the text does not cover, say it is not in this cutaway and give the general idea if there is one.',
		'',
		'Driving the page:',
		'- When the visitor wants to go on, go back, or jump to a step, call go_to_step first, then narrate that step from its tour text in your own words.',
		'- When you talk about particular parts, call show_parts with their ids so the model frames them. When you finish talking about them, you may call show_parts with an empty list.',
		'- Messages from the page (marked as not said by the person) tell you what the visitor did, like moving to another step with the buttons. When one says the visitor moved to a step, narrate that step. Do not call go_to_step for it; the page is already there.',
		'- After narrating a step, end with one short question: go on to the next step (say its title), or ask about anything on screen. On the last step, offer to answer questions instead.',
		'- When the visitor says they are done, call end_tour and say a short goodbye.',
		'',
		steps.length ? `The tour (${steps.length} steps):\n${steps.join('\n')}` : 'This machine has no tour steps. Answer questions about its parts instead.',
		'',
		spec?.summary ? `Summary: ${clip(spec.summary, 600)}\n` : '',
		`Parts (name [ids]: description):\n${partLines(spec).join('\n')}`,
	].join('\n');
}

/**
 * The realtime session config for one machine: the same shape the voice
 * broker builds (api/_lib/grok-voice.js buildSessionConfig), plus the tour
 * tools. PURE.
 */
export function buildGuideSession(spec, { voice = GUIDE_VOICE } = {}) {
	return {
		instructions: guideInstructions(spec),
		voice,
		turn_detection: { type: 'server_vad' },
		audio: {
			input: {
				format: { type: 'audio/pcm', rate: GROK_VOICE_INPUT_RATE },
				transcription: { model: GROK_VOICE_TRANSCRIBE_MODEL },
			},
			output: { format: { type: 'audio/pcm', rate: GROK_VOICE_OUTPUT_RATE } },
		},
		tools: GUIDE_TOOLS.map((t) => structuredClone(t)),
	};
}

/** What the page tells the guide when the visitor moves the tour themselves. PURE. */
export function stepEventText(spec, index) {
	const s = spec?.steps?.[index];
	if (!s) return 'The visitor closed the tour card.';
	return `The visitor moved to step ${index + 1} of ${spec.steps.length}: ${clip(s.title, 120)}. Narrate it.`;
}
