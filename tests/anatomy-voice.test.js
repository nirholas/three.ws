// Grok Voice tour guide on /anatomy: the session config the guide is given
// (src/anatomy/voice-guide-session.js), the anatomy key held apart from the
// internal key (api/_lib/xai-key-gate.js), the backup mint on that key
// (api/_lib/anatomy/voice.js), the browser mint on the visitor's own key
// (src/anatomy/voice-guide.js), and the Listen tour read in Grok's voice
// (api/_lib/anatomy/narrate.js) with Gemini as the fallback.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../api/_lib/db.js', () => ({ sql: Object.assign(() => Promise.resolve([]), { unsafe: () => Promise.resolve([]) }) }));
vi.mock('../api/_lib/usage.js', () => ({ recordEvent: vi.fn() }));
vi.mock('../api/_lib/voice-providers.js', () => ({
	synthesizeVoice: vi.fn(async ({ text }) => ({ audio: Buffer.from(`gemini:${text.length}`), contentType: 'audio/mpeg' })),
}));
vi.mock('../api/_lib/r2.js', () => ({
	objectStorageConfigured: () => false,
	headObject: async () => null,
	getObjectBuffer: async () => Buffer.alloc(0),
	putObject: async () => ({}),
	publicUrl: (key) => `https://cdn.example.test/${key}`,
}));

const { featuredDesign } = await import('../api/_lib/anatomy/featured/index.js');
const guideSession = await import('../src/anatomy/voice-guide-session.js');
const gate = await import('../api/_lib/xai-key-gate.js');
const voice = await import('../api/_lib/anatomy/voice.js');
const narrate = await import('../api/_lib/anatomy/narrate.js');
const { mintOnOwnKey } = await import('../src/anatomy/voice-guide.js');
const { GrokVoiceError } = await import('../api/_lib/grok-voice.js');
const { recordEvent } = await import('../api/_lib/usage.js');
const { synthesizeVoice } = await import('../api/_lib/voice-providers.js');
const { GROK_VOICE_INPUT_RATE, GROK_VOICE_OUTPUT_RATE, GROK_VOICE_MODEL } = await import('../api/_lib/chat-models.js');

const ENGINE = featuredDesign('85160213-4c15-4b00-ba96-5990b9385249');
const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const KEY_NAMES = ['ANATOMY_XAI_KEY', 'XAI_INTERNAL_KEY', 'GROK_API_KEY', 'XAI_API_KEY'];
const savedEnv = Object.fromEntries(KEY_NAMES.map((k) => [k, process.env[k]]));
function restoreEnv() {
	gate.releasePlatformXaiKey();
	for (const k of KEY_NAMES) {
		if (savedEnv[k] === undefined) delete process.env[k];
		else process.env[k] = savedEnv[k];
	}
}

describe('guide session config', () => {
	it('tells Grok the whole tour and every part, and forbids invented facts', () => {
		const text = guideSession.guideInstructions(ENGINE.spec);
		expect(text).toContain(ENGINE.spec.title);
		ENGINE.spec.steps.forEach((s, i) => expect(text).toContain(`${i + 1}. ${s.title}:`));
		expect(text).toMatch(/Never add a number, unit, date, name, record or history/);
		expect(text).toMatch(/call go_to_step first/);
		expect(text).toMatch(/call show_parts with their ids/);
		const part = ENGINE.spec.parts.find((p) => p.description);
		expect(text).toContain(part.id);
	});

	it('groups copies that share a name into one line', () => {
		const spec = {
			parts: Array.from({ length: 9 }, (_, i) => ({ id: `bolt_${i}`, name: 'Bolt', description: 'Holds the flange shut.' })).concat({ id: 'pump', name: 'Pump' }),
		};
		const lines = guideSession.partLines(spec);
		expect(lines).toHaveLength(2);
		expect(lines[0]).toBe('- Bolt [bolt_0, bolt_1, bolt_2, bolt_3, bolt_4, bolt_5 and 3 more]: Holds the flange shut.');
		expect(lines[1]).toBe('- Pump [pump]');
	});

	it('builds the realtime session the broker would, plus the three tour tools', () => {
		const session = guideSession.buildGuideSession(ENGINE.spec);
		expect(session.voice).toBe(guideSession.GUIDE_VOICE);
		expect(session.turn_detection).toEqual({ type: 'server_vad' });
		expect(session.audio.input.format).toEqual({ type: 'audio/pcm', rate: GROK_VOICE_INPUT_RATE });
		expect(session.audio.output.format).toEqual({ type: 'audio/pcm', rate: GROK_VOICE_OUTPUT_RATE });
		expect(session.tools.map((t) => t.name)).toEqual(['go_to_step', 'show_parts', 'end_tour']);
		expect(session.tools.every((t) => t.type === 'function' && t.parameters.type === 'object')).toBe(true);
		session.tools[0].name = 'changed';
		expect(guideSession.GUIDE_TOOLS[0].name).toBe('go_to_step');
	});

	it('tells the guide when the visitor moves the tour', () => {
		expect(guideSession.stepEventText(ENGINE.spec, 1)).toBe(`The visitor moved to step 2 of ${ENGINE.spec.steps.length}: ${ENGINE.spec.steps[1].title}. Narrate it.`);
		expect(guideSession.stepEventText(ENGINE.spec, -1)).toBe('The visitor closed the tour card.');
	});
});

describe('the anatomy key', () => {
	afterEach(restoreEnv);

	it('is held apart at server boot: stripped from process.env, never the platform key', () => {
		process.env.ANATOMY_XAI_KEY = 'xai-anatomy-test';
		delete process.env.XAI_INTERNAL_KEY;
		delete process.env.GROK_API_KEY;
		delete process.env.XAI_API_KEY;
		gate.holdPlatformXaiKey();
		expect(process.env.ANATOMY_XAI_KEY).toBeUndefined();
		expect(gate.anatomyXaiKey()).toBe('xai-anatomy-test');
		expect(gate.platformXaiKey()).toBeUndefined();
		expect(gate.platformSecret('ANATOMY_XAI_KEY')).toBeUndefined();
		gate.releasePlatformXaiKey();
		expect(process.env.ANATOMY_XAI_KEY).toBe('xai-anatomy-test');
	});

	it('is absent when unset, even with an internal key', () => {
		delete process.env.ANATOMY_XAI_KEY;
		process.env.XAI_INTERNAL_KEY = 'xai-internal-test';
		gate.holdPlatformXaiKey();
		expect(gate.anatomyXaiKey()).toBeUndefined();
	});
});

describe('mintGuideSession (three.ws key)', () => {
	beforeEach(() => {
		recordEvent.mockClear();
	});
	afterEach(restoreEnv);

	it('answers 503 voice_not_configured without the anatomy key, and mints nothing', async () => {
		delete process.env.ANATOMY_XAI_KEY;
		process.env.XAI_INTERNAL_KEY = 'xai-internal-test';
		const mint = vi.fn();
		await expect(voice.mintGuideSession({ design: ENGINE, mint })).rejects.toMatchObject({ code: 'voice_not_configured', status: 503 });
		expect(mint).not.toHaveBeenCalled();
		expect(voice.guideOnPlatform()).toBe(false);
	});

	it('mints on the anatomy key and returns the guide session for the saved design', async () => {
		process.env.ANATOMY_XAI_KEY = 'xai-anatomy-test';
		const mint = vi.fn(async () => ({ value: 'secret-1', expiresAt: 1_800_000_000 }));
		const out = await voice.mintGuideSession({ design: ENGINE, mint });
		expect(mint).toHaveBeenCalledWith({ apiKey: 'xai-anatomy-test' });
		expect(out).toMatchObject({ client_secret: 'secret-1', expires_at: 1_800_000_000, model: GROK_VOICE_MODEL, voice: guideSession.GUIDE_VOICE, max_minutes: guideSession.GUIDE_MAX_MINUTES });
		expect(out.ws_url).toBe(`wss://api.x.ai/v1/realtime?model=${GROK_VOICE_MODEL}`);
		expect(out.session).toEqual(guideSession.buildGuideSession(ENGINE.spec));
		expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'xai-anatomy-voice', kind: 'voice_session', meta: expect.objectContaining({ key_source: 'anatomy', design_id: ENGINE.id }) }));
	});

	it('says busy when xAI rate limits, and records the failure', async () => {
		process.env.ANATOMY_XAI_KEY = 'xai-anatomy-test';
		const mint = vi.fn(async () => {
			throw new GrokVoiceError('grok_voice_rate_limited', 'slow down', { status: 503, upstreamStatus: 429 });
		});
		await expect(voice.mintGuideSession({ design: ENGINE, mint })).rejects.toMatchObject({ code: 'voice_busy', status: 503 });
		expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ status: 'error', meta: expect.objectContaining({ upstream_status: 429 }) }));
	});
});

describe('mintOnOwnKey (the visitor\'s key, in the browser)', () => {
	it('mints at api.x.ai with the visitor\'s key and sends the guide config', async () => {
		const calls = [];
		const fetchImpl = async (url, init) => {
			calls.push({ url, init });
			return jsonResponse(200, { value: 'secret-own', expires_at: 1_800_000_100 });
		};
		const out = await mintOnOwnKey('xai-visitor-key-0123456789abcdef', ENGINE.spec, { fetchImpl });
		expect(calls[0].url).toBe('https://api.x.ai/v1/realtime/client_secrets');
		expect(calls[0].init.headers.authorization).toBe('Bearer xai-visitor-key-0123456789abcdef');
		expect(JSON.parse(calls[0].init.body)).toEqual({ expires_after: { seconds: 300 } });
		expect(out).toMatchObject({ client_secret: 'secret-own', expires_at: 1_800_000_100, max_minutes: null });
		expect(out.session).toEqual(guideSession.buildGuideSession(ENGINE.spec));
	});

	it('names a rejected key and an empty account precisely', async () => {
		await expect(mintOnOwnKey('xai-bad', ENGINE.spec, { fetchImpl: async () => jsonResponse(400, { error: 'Incorrect API key provided.' }) })).rejects.toMatchObject({ code: 'key' });
		await expect(mintOnOwnKey('xai-poor', ENGINE.spec, { fetchImpl: async () => jsonResponse(402, {}) })).rejects.toMatchObject({ code: 'credits' });
		await expect(mintOnOwnKey('xai-busy', ENGINE.spec, { fetchImpl: async () => jsonResponse(429, {}) })).rejects.toMatchObject({ code: 'rate_limited' });
	});
});

describe('Listen tour in Grok\'s voice', () => {
	beforeEach(() => {
		synthesizeVoice.mockClear();
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		restoreEnv();
	});

	const OTHER = { ...ENGINE, id: '11111111-1111-4111-8111-111111111111' };

	it('reads with xAI TTS in the guide\'s voice on the anatomy key', async () => {
		process.env.ANATOMY_XAI_KEY = 'xai-anatomy-test';
		const seen = [];
		vi.stubGlobal('fetch', async (url, init) => {
			seen.push({ url: String(url), auth: init?.headers?.authorization, body: init?.body ? JSON.parse(init.body) : null });
			return new Response(Buffer.from('grok-mp3'), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
		});
		const out = await narrate.narrateStep({ design: OTHER, step: 0, verified: false });
		expect(out.source).toBe('authored');
		expect(out.voice).toBe(guideSession.GUIDE_VOICE);
		expect(Buffer.from(out.audio.base64, 'base64').toString()).toBe('grok-mp3');
		expect(seen).toHaveLength(1);
		expect(seen[0].url).toBe('https://api.x.ai/v1/tts');
		expect(seen[0].auth).toBe('Bearer xai-anatomy-test');
		expect(seen[0].body.voice_id).toBe(guideSession.GUIDE_VOICE);
		expect(synthesizeVoice).not.toHaveBeenCalled();
	});

	it('falls back to Gemini when xAI TTS fails, and says so in the voice', async () => {
		process.env.ANATOMY_XAI_KEY = 'xai-anatomy-test';
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubGlobal('fetch', async () => jsonResponse(500, { error: 'down' }));
		const out = await narrate.narrateStep({ design: OTHER, step: 0, verified: false });
		expect(out.voice).toBe(narrate.NARRATION_VOICE);
		expect(synthesizeVoice).toHaveBeenCalledWith(expect.objectContaining({ provider: 'gemini' }));
		expect(warn.mock.calls.flat().join(' ')).toMatch(/grok tts failed/);
		warn.mockRestore();
	});

	it('plans the Gemini voice when the anatomy key is not set', () => {
		expect(narrate.narrationVoice(false)).toBe(`gemini:${narrate.NARRATION_VOICE}`);
		expect(narrate.narrationVoice(true)).toBe(`xai:${guideSession.GUIDE_VOICE}`);
	});
});
