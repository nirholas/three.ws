// POST /api/tts/grok: the honest 503 when this deployment has no xAI key, the
// validation errors a caller gets before any lane is touched, the 200 shape
// with the documented timings, and the Grok provider row reporting itself
// unavailable without a key. Transport-layer stubs only (global fetch, the
// session and rate-limit boundaries).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';

const rl = vi.hoisted(() => ({ calls: [] }));
// Who is calling, and which xAI key api/_lib/xai-access.js grants them
// (owner rule 2026-12-19: the platform key serves internal accounts only).
const who = vi.hoisted(() => ({ user: null, grant: null, asked: [] }));
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: async () => who.user,
	authenticateBearer: async () => null,
	extractBearer: () => null,
}));
vi.mock('../api/_lib/xai-access.js', () => ({
	xaiKeyFor: async (userId, opts) => (who.asked.push([userId, opts]), opts?.platformConfigured || who.grant?.source === 'byok' ? who.grant : null),
	xaiCallKey: (grant) => (grant?.source === 'byok' ? { apiKey: grant.apiKey } : {}),
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		ttsSpeakUser: async (id) => (rl.calls.push(['user', id]), { success: true }),
		ttsSpeakIp: async (ip) => (rl.calls.push(['ip', ip]), { success: true }),
	},
	clientIp: () => '203.0.113.7',
}));
vi.mock('../api/_lib/xai-usage.js', () => ({ recordXaiUsage: () => null }));

import handler, { GROK_TTS_ROUTE_MAX_CHARS } from '../api/tts/grok.js';
import { VOICE_PROVIDERS, providerAvailability, listProviderVoices, isKnownVoice } from '../api/_lib/voice-providers.js';
import { XAI_TTS_URL } from '../api/_lib/chat-models.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/xai/tts-with-timestamps.json', import.meta.url), 'utf8'));
const MP3_BYTES = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(200)]);

function request(body, { method = 'POST', contentType = 'application/json' } = {}) {
	const raw = typeof body === 'string' ? body : JSON.stringify(body);
	const req = Readable.from([Buffer.from(raw)]);
	req.method = method;
	req.url = '/api/tts/grok';
	req.headers = { 'content-type': contentType, host: 'localhost' };
	return req;
}

function response() {
	const res = {
		statusCode: 200,
		headers: {},
		body: '',
		headersSent: false,
		setHeader(k, v) {
			this.headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[k.toLowerCase()];
		},
		removeHeader(k) {
			delete this.headers[k.toLowerCase()];
		},
		writeHead(status, headers = {}) {
			this.statusCode = status;
			for (const [k, v] of Object.entries(headers)) this.setHeader(k, v);
			return this;
		},
		write(chunk) {
			this.body += String(chunk);
			return true;
		},
		end(chunk) {
			if (chunk) this.body += String(chunk);
			this.headersSent = true;
			this.finished = true;
		},
	};
	return res;
}

async function call(body, opts) {
	const res = response();
	await handler(request(body, opts), res);
	return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null, headers: res.headers };
}

const saved = { GROK_API_KEY: process.env.GROK_API_KEY, XAI_API_KEY: process.env.XAI_API_KEY };
let fetchMock;

beforeEach(() => {
	rl.calls.length = 0;
	who.user = null;
	who.grant = null;
	who.asked.length = 0;
	delete process.env.GROK_API_KEY;
	delete process.env.XAI_API_KEY;
	fetchMock = vi.fn();
	globalThis.fetch = fetchMock;
});

afterEach(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

describe('POST /api/tts/grok without a key', () => {
	it('answers 503 grok_tts_unavailable with the fallback path, and never calls xAI', async () => {
		const { status, json, headers } = await call({ text: 'Hello world.' });
		expect(status).toBe(503);
		expect(json.error).toBe('grok_tts_unavailable');
		expect(json.fallback).toBe('/api/tts/speak');
		expect(json).not.toHaveProperty('audio_b64');
		expect(headers['cache-control']).toBe('no-store');
		expect(fetchMock).not.toHaveBeenCalled();
		expect(rl.calls).toHaveLength(0);
	});
});

describe('validation, before any lane is touched', () => {
	it('rejects a missing or blank text', async () => {
		for (const body of [{}, { text: '   ' }]) {
			const { status, json } = await call(body);
			expect(status).toBe(400);
			expect(json.error).toBe('validation_error');
			expect(json.issues[0].path).toEqual(['text']);
		}
	});

	it('rejects text over the route limit', async () => {
		const { status, json } = await call({ text: 'a'.repeat(GROK_TTS_ROUTE_MAX_CHARS + 1) });
		expect(status).toBe(400);
		expect(json.error_description).toContain(String(GROK_TTS_ROUTE_MAX_CHARS));
	});

	it('rejects a speed outside xAI range, a malformed voice or language, and unknown fields', async () => {
		for (const [body, field] of [
			[{ text: 'hi', speed: 2 }, 'speed'],
			[{ text: 'hi', voice: 'eve; drop' }, 'voice'],
			[{ text: 'hi', language: 'english please' }, 'language'],
		]) {
			const { status, json } = await call(body);
			expect(status).toBe(400);
			expect(json.issues.some((i) => i.path[0] === field)).toBe(true);
		}
		const extra = await call({ text: 'hi', model: 'other' });
		expect(extra.status).toBe(400);
	});

	it('rejects a non-JSON body and a GET', async () => {
		expect((await call('text=hi', { contentType: 'text/plain' })).status).toBe(415);
		expect((await call({ text: 'hi' }, { method: 'GET' })).status).toBe(405);
	});
});

describe('who may spend the platform key', () => {
	beforeEach(() => {
		process.env.GROK_API_KEY = 'xai-test-key';
	});

	it('refuses an anonymous visitor with the fallback, and never calls xAI', async () => {
		const { status, json } = await call({ text: 'Hello world.' });
		expect(status).toBe(503);
		expect(json.error).toBe('grok_tts_unavailable');
		expect(json.fallback).toBe('/api/tts/speak');
		expect(json.error_description).toMatch(/own xAI key/);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('refuses a signed-in account that is neither internal nor bringing a key', async () => {
		who.user = { id: 'member-1' };
		const { status, json } = await call({ text: 'Hello world.' });
		expect(status).toBe(503);
		expect(json.error).toBe('grok_tts_unavailable');
		expect(who.asked[0][0]).toBe('member-1');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("speaks on the caller's own key (BYOK), even with no platform key", async () => {
		delete process.env.GROK_API_KEY;
		who.user = { id: 'byok-1' };
		who.grant = { source: 'byok', apiKey: 'xai-own-key' };
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ ...FIXTURE.response, audio: MP3_BYTES.toString('base64') }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			}),
		);
		const { status } = await call({ text: 'Hello world.' });
		expect(status).toBe(200);
		expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer xai-own-key');
	});
});

describe('POST /api/tts/grok with a key', () => {
	beforeEach(() => {
		process.env.GROK_API_KEY = 'xai-test-key';
		who.user = { id: 'admin-1' };
		who.grant = { source: 'platform' };
	});

	it('returns the audio, the documented timings and the lane, rate limited per account', async () => {
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ ...FIXTURE.response, audio: MP3_BYTES.toString('base64') }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			}),
		);
		const { status, json } = await call({ text: 'Hello world.', voice: 'Eve', language: 'en' });
		expect(status).toBe(200);
		expect(fetchMock.mock.calls[0][0]).toBe(XAI_TTS_URL);
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(FIXTURE.request);
		expect(json.lane).toBe('grok');
		expect(json.mime).toBe('audio/mpeg');
		expect(Buffer.from(json.audio_b64, 'base64').equals(MP3_BYTES)).toBe(true);
		expect(json.timing.chars).toEqual(FIXTURE.response.audio_timestamps.graph_chars);
		expect(json.timing.times).toEqual(FIXTURE.response.audio_timestamps.graph_times);
		expect(json.duration).toBe(0.92);
		expect(rl.calls).toEqual([['user', 'admin-1']]);
	});

	it('says "estimated" when xAI answered without timestamps', async () => {
		fetchMock.mockResolvedValue(
			new Response(JSON.stringify({ audio: MP3_BYTES.toString('base64'), content_type: 'audio/mpeg', duration: 1.2 }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			}),
		);
		const { json } = await call({ text: 'Hello world.' });
		expect(json.timing).toBe('estimated');
		expect(json.duration).toBe(1.2);
	});

	it('maps an xAI auth refusal to 502 with the fallback, not to fake audio', async () => {
		const live = FIXTURE.live_no_key.dummy_bearer;
		fetchMock.mockResolvedValue(new Response(JSON.stringify(live.body), { status: live.status }));
		const { status, json } = await call({ text: 'Hello world.' });
		expect(status).toBe(502);
		expect(json.error).toBe('grok_tts_auth');
		expect(json.fallback).toBe('/api/tts/speak');
		expect(json).not.toHaveProperty('audio_b64');
	});
});

describe('the Grok provider row', () => {
	it('is listed with its billing rung and reports unavailable without a key', async () => {
		const row = VOICE_PROVIDERS.find((p) => p.id === 'grok');
		expect(row).toMatchObject({ label: 'Grok', billing: 'xai', usdPer1k: 0 });
		expect(providerAvailability().grok).toBe(false);
		expect(await listProviderVoices('grok')).toEqual([]);
	});

	it('reports available once a key is present, and checks voice id shape', async () => {
		process.env.XAI_API_KEY = 'xai-alias-key';
		expect(providerAvailability().grok).toBe(true);
		expect(await isKnownVoice('grok', 'Eve')).toBe(true);
		expect(await isKnownVoice('grok', 'eve; rm')).toBe(false);
	});
});
