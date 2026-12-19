// Grok text to speech client (api/_lib/xai-tts.js): the request it sends, the
// documented timestamp envelope parsed into { chars, times, duration }, every
// typed error, no request without a key, and speech-tag stripping. The answer
// shapes come from the docs example and the live no-key bodies in
// tests/fixtures/xai/tts-with-timestamps.json.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';

const ledger = [];
vi.mock('../api/_lib/xai-usage.js', () => ({ recordXaiUsage: (row) => ledger.push(row) }));

import {
	synthesizeXaiSpeech,
	stripInvalidSpeechTags,
	classifyXaiTtsFailure,
	parseXaiTtsTimedResponse,
	buildXaiTtsBody,
	XaiTtsError,
} from '../api/_lib/xai-tts.js';
import { XAI_TTS_URL, XAI_TTS_MODEL, XAI_TTS_MAX_CHARS, GROK_VOICE_DEFAULT_VOICE } from '../api/_lib/chat-models.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/xai/tts-with-timestamps.json', import.meta.url), 'utf8'));
// A real MPEG-1 Layer III frame header followed by silence, so the decoded
// bytes are genuine audio framing rather than arbitrary text.
const MP3_BYTES = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(413)]);
const DOC_RESPONSE = { ...FIXTURE.response, audio: MP3_BYTES.toString('base64') };

const json = (status, body, type = 'application/json') =>
	new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });

let fetchMock;
const saved = { GROK_API_KEY: process.env.GROK_API_KEY, XAI_API_KEY: process.env.XAI_API_KEY };

beforeEach(() => {
	ledger.length = 0;
	process.env.GROK_API_KEY = 'xai-test-key';
	delete process.env.XAI_API_KEY;
	fetchMock = vi.fn();
	globalThis.fetch = fetchMock;
});

afterEach(async () => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	// The ledger write is a dynamic import; let it settle inside the test that made it.
	await new Promise((r) => setTimeout(r, 0));
});

describe('synthesizeXaiSpeech request', () => {
	it('posts the documented body with the bearer key to XAI_TTS_URL', async () => {
		fetchMock.mockResolvedValue(json(200, DOC_RESPONSE));
		await synthesizeXaiSpeech({ text: 'Hello world.', voiceId: 'Eve', language: 'en', withTimestamps: true });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe(XAI_TTS_URL);
		expect(init.method).toBe('POST');
		expect(init.headers.authorization).toBe('Bearer xai-test-key');
		expect(init.headers['content-type']).toBe('application/json');
		expect(JSON.parse(init.body)).toEqual(FIXTURE.request);
	});

	it('defaults the voice to eve and the language to auto, and clamps speed to 0.7..1.5', () => {
		expect(buildXaiTtsBody({ text: 'hi' })).toEqual({ text: 'hi', voice_id: GROK_VOICE_DEFAULT_VOICE, language: 'auto' });
		expect(buildXaiTtsBody({ text: 'hi', speed: 3 }).speed).toBe(1.5);
		expect(buildXaiTtsBody({ text: 'hi', speed: 0.2 }).speed).toBe(0.7);
		expect(buildXaiTtsBody({ text: 'hi', speed: 1 })).not.toHaveProperty('speed');
		expect(buildXaiTtsBody({ text: 'hi', withTimestamps: false })).not.toHaveProperty('with_timestamps');
	});

	it('falls back to XAI_API_KEY when GROK_API_KEY is unset', async () => {
		delete process.env.GROK_API_KEY;
		process.env.XAI_API_KEY = 'xai-alias-key';
		fetchMock.mockResolvedValue(json(200, DOC_RESPONSE));
		await synthesizeXaiSpeech({ text: 'Hello world.' });
		expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer xai-alias-key');
	});
});

describe('the documented timestamp response', () => {
	it('parses into chars, times and duration aligned by index', async () => {
		fetchMock.mockResolvedValue(json(200, DOC_RESPONSE));
		const out = await synthesizeXaiSpeech({ text: 'Hello world.', language: 'en' });
		expect(out.chars).toEqual(FIXTURE.response.audio_timestamps.graph_chars);
		expect(out.times).toEqual(FIXTURE.response.audio_timestamps.graph_times);
		expect(out.duration).toBe(0.92);
		expect(out.mime).toBe('audio/mpeg');
		expect(out.bytes.equals(MP3_BYTES)).toBe(true);
		expect(out.model).toBe(XAI_TTS_MODEL);
		// 12 characters at $15 per 1M characters.
		expect(out.costUsd).toBeCloseTo(12 * 0.000015, 9);
		expect(out.latencyMs).toBeGreaterThanOrEqual(0);
	});

	it('records one voice-lane ledger row priced by characters', async () => {
		fetchMock.mockResolvedValue(json(200, DOC_RESPONSE));
		await synthesizeXaiSpeech({ text: 'Hello world.', track: { userId: 'u1', surface: 'lipsync-demo' } });
		await new Promise((r) => setTimeout(r, 10));
		expect(ledger).toHaveLength(1);
		expect(ledger[0]).toMatchObject({ lane: 'voice', model: XAI_TTS_MODEL, units: 12, accountId: 'u1' });
		expect(ledger[0].meta.surface).toBe('lipsync-demo');
	});

	it('treats missing or misaligned timestamps as absent rather than inventing timings', () => {
		const noTs = parseXaiTtsTimedResponse({ ...DOC_RESPONSE, audio_timestamps: undefined });
		expect(noTs.chars).toBeNull();
		expect(noTs.times).toBeNull();
		expect(noTs.duration).toBe(0.92);
		const short = parseXaiTtsTimedResponse({
			...DOC_RESPONSE,
			audio_timestamps: { graph_chars: ['a', 'b'], graph_times: [[0, 0.1]] },
		});
		expect(short.times).toBeNull();
		const backwards = parseXaiTtsTimedResponse({
			...DOC_RESPONSE,
			audio_timestamps: { graph_chars: ['a'], graph_times: [[0.2, 0.1]] },
		});
		expect(backwards.chars).toBeNull();
	});

	it('rejects the docs placeholder in place of base64 audio as an upstream error', () => {
		expect(() => parseXaiTtsTimedResponse(FIXTURE.response)).toThrow(XaiTtsError);
		try {
			parseXaiTtsTimedResponse(FIXTURE.response);
		} catch (e) {
			expect(e.kind).toBe('upstream');
		}
	});

	it('reads a raw audio body when timestamps were not requested', async () => {
		fetchMock.mockResolvedValue(new Response(MP3_BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
		const out = await synthesizeXaiSpeech({ text: 'Hello world.', withTimestamps: false });
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('with_timestamps');
		expect(out.bytes.equals(MP3_BYTES)).toBe(true);
		expect(out.chars).toBeNull();
	});
});

describe('typed errors', () => {
	it('no_key: throws before any request is made', async () => {
		delete process.env.GROK_API_KEY;
		await expect(synthesizeXaiSpeech({ text: 'Hello' })).rejects.toMatchObject({ kind: 'no_key' });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('auth: the live no-credentials 401 and the live dummy-key 400', () => {
		const live = FIXTURE.live_no_key;
		const e401 = classifyXaiTtsFailure(live.no_credentials.status, JSON.stringify(live.no_credentials.body));
		expect(e401.kind).toBe('auth');
		expect(e401.providerStatus).toBe(401);
		const e400 = classifyXaiTtsFailure(live.dummy_bearer.status, JSON.stringify(live.dummy_bearer.body));
		expect(e400.kind).toBe('auth');
		expect(e400.message).toContain('Incorrect API key');
		expect(classifyXaiTtsFailure(403, '{}').kind).toBe('auth');
	});

	it('bad_request: a 400, an unknown voice 404, empty text and text over the limit', async () => {
		expect(classifyXaiTtsFailure(400, '{"error":"text must be non-empty"}').kind).toBe('bad_request');
		expect(classifyXaiTtsFailure(404, '{"error":"voice not found"}').kind).toBe('bad_request');
		await expect(synthesizeXaiSpeech({ text: '   ' })).rejects.toMatchObject({ kind: 'bad_request' });
		await expect(synthesizeXaiSpeech({ text: 'a'.repeat(XAI_TTS_MAX_CHARS + 1) })).rejects.toMatchObject({ kind: 'bad_request' });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rate_limited: 429 carries code rate_limited', async () => {
		fetchMock.mockResolvedValue(json(429, { code: 'rate', error: 'slow down' }));
		const err = await synthesizeXaiSpeech({ text: 'Hello' }).catch((e) => e);
		expect(err.kind).toBe('rate_limited');
		expect(err.code).toBe('rate_limited');
	});

	it('upstream: 500, 503, a network failure and an empty audio body', async () => {
		expect(classifyXaiTtsFailure(500, 'boom').kind).toBe('upstream');
		expect(classifyXaiTtsFailure(503, 'busy').kind).toBe('upstream');
		fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
		await expect(synthesizeXaiSpeech({ text: 'Hello' })).rejects.toMatchObject({ kind: 'upstream' });
		fetchMock.mockResolvedValueOnce(json(200, { ...DOC_RESPONSE, audio: '' }));
		await expect(synthesizeXaiSpeech({ text: 'Hello' })).rejects.toMatchObject({ kind: 'upstream' });
	});

	it('timeout: an aborted request inside the budget', async () => {
		fetchMock.mockRejectedValue(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
		await expect(synthesizeXaiSpeech({ text: 'Hello', timeoutMs: 1000 })).rejects.toMatchObject({ kind: 'timeout' });
	});

	it("runs on the caller's own key when given one, and leaves the platform ledger alone", async () => {
		fetchMock.mockResolvedValue(json(200, DOC_RESPONSE));
		await synthesizeXaiSpeech({ text: 'Hello world.', apiKey: 'xai-own-key', track: { userId: 'u1', surface: 'tts-grok' } });
		await new Promise((r) => setTimeout(r, 10));
		expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer xai-own-key');
		expect(ledger).toHaveLength(0);
	});

	it('records nothing in the ledger when the call fails', async () => {
		fetchMock.mockResolvedValue(json(500, 'boom'));
		await synthesizeXaiSpeech({ text: 'Hello' }).catch(() => {});
		await new Promise((r) => setTimeout(r, 10));
		expect(ledger).toHaveLength(0);
	});
});

describe('stripInvalidSpeechTags', () => {
	it('keeps known inline and wrapping tags', () => {
		const s = 'So I walked in and [pause] there it was. [laugh] <whisper>It was a secret.</whisper>';
		expect(stripInvalidSpeechTags(s)).toBe(s);
	});

	it('drops invented inline tags but keeps ordinary bracketed text', () => {
		expect(stripInvalidSpeechTags('Well [laughs] okay')).toBe('Well  okay');
		expect(stripInvalidSpeechTags('A [dramatic-pause] beat')).toBe('A  beat');
		expect(stripInvalidSpeechTags('He said [sic] it')).toBe('He said [sic] it');
	});

	it('drops unknown or unclosed wrapping tags and markup, keeping the words inside', () => {
		expect(stripInvalidSpeechTags('<shout>Hey</shout> you')).toBe('Hey you');
		expect(stripInvalidSpeechTags('<whisper>never closed')).toBe('never closed');
		expect(stripInvalidSpeechTags('See <cite id="1"/> here')).toBe('See  here');
		expect(stripInvalidSpeechTags('<soft><loud>x</soft></loud>')).toBe('<loud>x</loud>');
	});

	it('is applied before synthesis, so the request never carries an invalid tag', async () => {
		fetchMock.mockResolvedValue(json(200, DOC_RESPONSE));
		await synthesizeXaiSpeech({ text: '<narrator>Hello</narrator> [laughs] world.' });
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).text).toBe('Hello  world.');
	});
});
