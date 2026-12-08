// A speech-only surface (the /audio2face digital human, its hourly monitor)
// speaks the reply aloud and has no viewer, wallet or tool runner. Its turn
// must carry only the caller's persona: the platform pitch and the action
// tools belong to the 3D agent pages that can show and run them.
import { describe, it, expect } from 'vitest';
import { buildSystemPrompt, actionToolsOffered } from '../api/chat.js';
import { DIGITAL_HUMAN_PERSONA, createDigitalHumanClient } from '../src/voice/digital-human-pipeline.js';

describe('speech-only chat turns', () => {
	it('keeps the platform block and viewer state for an ordinary agent turn', () => {
		const sys = buildSystemPrompt({}, 'You are Ada.', [], [], '', '');
		expect(sys.text).toContain('three.ws platform knowledge');
		expect(sys.text).toContain('playAnimation');
		expect(sys.text).toContain('No model is currently loaded');
	});

	it('sends only the persona and a spoken-reply rule when the turn is speech only', () => {
		const sys = buildSystemPrompt({}, DIGITAL_HUMAN_PERSONA, [], [], '', '', { speechOnly: true });
		expect(sys.text.startsWith(DIGITAL_HUMAN_PERSONA)).toBe(true);
		expect(sys.text).not.toContain('three.ws platform knowledge');
		expect(sys.text).not.toMatch(/tool|wallet|viewer|loaded/i);
		expect(sys.text).toMatch(/spoken aloud/i);
	});

	it('still carries recalled memories and knowledge on a speech-only turn', () => {
		const sys = buildSystemPrompt({}, 'You are Ada.', [{ type: 'fact', snippet: 'likes tea' }], [], '', 'KNOWLEDGE', { speechOnly: true });
		expect(sys.text).toContain('likes tea');
		expect(sys.text).toContain('KNOWLEDGE');
	});

	it('offers action tools only when the turn is not speech only', () => {
		expect(actionToolsOffered({})).toBe(true);
		expect(actionToolsOffered({ speech_only: false })).toBe(true);
		expect(actionToolsOffered({ speech_only: true })).toBe(false);
	});
});

describe('the digital human client', () => {
	it('marks every chat turn speech only', async () => {
		let body = null;
		const fetch = async (_url, init) => {
			body = JSON.parse(init.body);
			return new Response(JSON.stringify({ error: 'stop_here' }), { status: 503, headers: { 'content-type': 'application/json' } });
		};
		const client = createDigitalHumanClient({ origin: 'https://three.ws', fetch });
		await client.chat({ message: 'hello', systemPrompt: DIGITAL_HUMAN_PERSONA }).catch(() => {});
		expect(body.speech_only).toBe(true);
		expect(body.system_prompt).toBe(DIGITAL_HUMAN_PERSONA);
	});
});
