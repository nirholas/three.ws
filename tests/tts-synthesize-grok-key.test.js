// The Grok lane of /api/tts/synthesize and /api/tts/catalog, and who it bills.
// Owner rule 2026-12-19 (api/_lib/xai-access.js): the platform xAI key serves
// internal accounts only; a caller's own saved xAI key (BYOK) is theirs to
// spend. Found live on 2026-12-19: Grok speech answered every caller on the
// platform key. Only the network, the session, the cache and xai-access are stubbed.

import { vi, describe, it, expect, beforeEach, afterAll } from 'vitest';

const who = vi.hoisted(() => ({ user: null, grant: null }));
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: async () => who.user,
	authenticateBearer: async () => null,
	extractBearer: () => null,
}));
vi.mock('../api/_lib/xai-access.js', () => ({
	xaiKeyFor: async (userId, opts) =>
		who.grant?.source === 'byok' ? who.grant : opts?.platformConfigured && who.grant ? who.grant : null,
	xaiCallKey: (grant) => (grant?.source === 'byok' ? { apiKey: grant.apiKey } : {}),
}));
vi.mock('../api/_lib/r2.js', () => ({
	headObject: async () => null,
	getObjectBuffer: async () => null,
	putObject: async () => {},
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { ttsSpeakUser: async () => ({ success: true }), ttsSpeakIp: async () => ({ success: true }), ttsCatalog: async () => ({ success: true }) },
	clientIp: () => '127.0.0.1',
}));
vi.mock('../api/_lib/xai-usage.js', () => ({ recordXaiUsage: () => null }));

const { default: synthesizeHandler } = await import('../api/tts/synthesize.js');
const { default: catalogHandler } = await import('../api/tts/catalog.js');
const { XAI_TTS_URL } = await import('../api/_lib/chat-models.js');

const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(200)]);
const realFetch = global.fetch;
const savedEnv = { ...process.env };
let xaiCalls;

afterAll(() => {
	global.fetch = realFetch;
	process.env = savedEnv;
});

beforeEach(() => {
	who.user = null;
	who.grant = null;
	xaiCalls = [];
	process.env.GROK_API_KEY = 'xai-platform-key';
	global.fetch = vi.fn(async (url, init) => {
		const href = String(url);
		if (href === XAI_TTS_URL) {
			xaiCalls.push(init);
			return new Response(MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
		}
		if (href.startsWith('https://api.x.ai/v1/tts/voices')) {
			return new Response(JSON.stringify({ voices: [{ voice_id: 'eve', name: 'Eve' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
		}
		throw new Error(`unexpected fetch: ${href}`);
	});
});

function mockRes() {
	return {
		statusCode: 200,
		_headers: {},
		_body: '',
		setHeader(k, v) {
			this._headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this._headers[k.toLowerCase()];
		},
		end(b) {
			this._body = b || '';
		},
		get headersSent() {
			return false;
		},
		get writableEnded() {
			return false;
		},
		get json() {
			try {
				return JSON.parse(this._body);
			} catch {
				return null;
			}
		},
	};
}

function postReq(body) {
	const payload = Buffer.from(JSON.stringify(body));
	return {
		method: 'POST',
		url: '/api/tts/synthesize',
		headers: { accept: 'application/json', origin: 'http://localhost:3000', 'content-type': 'application/json', 'content-length': String(payload.length) },
		socket: { remoteAddress: '127.0.0.1' },
		on(event, cb) {
			if (event === 'data') cb(payload);
			if (event === 'end') cb();
			return this;
		},
	};
}

async function speak() {
	const res = mockRes();
	await synthesizeHandler(postReq({ provider: 'grok', voiceId: 'eve', text: 'Hello.' }), res);
	return res;
}

async function grokCatalog() {
	const res = mockRes();
	await catalogHandler({ method: 'GET', url: '/api/tts/catalog?provider=grok', headers: { accept: 'application/json', origin: 'http://localhost:3000' }, socket: { remoteAddress: '127.0.0.1' } }, res);
	return res.json;
}

const grokRow = async () => (await grokCatalog()).providers.find((p) => p.id === 'grok');

describe('POST /api/tts/synthesize on the Grok lane', () => {
	it('refuses an anonymous visitor without calling xAI', async () => {
		const res = await speak();
		expect(res.statusCode).toBe(503);
		expect(res.json.error_description).toMatch(/own xAI key/);
		expect(xaiCalls).toHaveLength(0);
	});

	it('refuses an ordinary account without calling xAI', async () => {
		who.user = { id: 'member-1' };
		const res = await speak();
		expect(res.statusCode).toBe(503);
		expect(xaiCalls).toHaveLength(0);
	});

	it('serves an internal account on the platform key', async () => {
		who.user = { id: 'admin-1' };
		who.grant = { source: 'platform' };
		const res = await speak();
		expect(res.statusCode).toBe(200);
		expect(xaiCalls[0].headers.authorization).toBe('Bearer xai-platform-key');
		expect(res._headers['x-tts-billing']).toBe('xai');
	});

	it("serves a caller on their own key, billed to them, even with no platform key", async () => {
		delete process.env.GROK_API_KEY;
		who.user = { id: 'byok-1' };
		who.grant = { source: 'byok', apiKey: 'xai-own-key' };
		const res = await speak();
		expect(res.statusCode).toBe(200);
		expect(xaiCalls[0].headers.authorization).toBe('Bearer xai-own-key');
		expect(res._headers['x-tts-billing']).toBe('byok');
	});
});

describe('GET /api/tts/catalog Grok row', () => {
	it('is not offered to an ordinary account, with a reason it can act on', async () => {
		who.user = { id: 'member-1' };
		const row = await grokRow();
		expect(row.available).toBe(false);
		expect(row.reason).toMatch(/own xAI key/);
	});

	it('is offered to an internal account', async () => {
		who.user = { id: 'admin-1' };
		who.grant = { source: 'platform' };
		expect((await grokRow()).available).toBe(true);
	});

	it("lists the voices for a caller's own key, billed to them, even with no platform key", async () => {
		delete process.env.GROK_API_KEY;
		who.user = { id: 'byok-1' };
		who.grant = { source: 'byok', apiKey: 'xai-own-key' };
		const body = await grokCatalog();
		expect(body.voices.map((v) => v.id)).toEqual(['eve']);
		expect(body.providers.find((p) => p.id === 'grok')).toMatchObject({ available: true, billing: 'byok' });
	});

	it("never answers one caller with the voices fetched on another's key", async () => {
		delete process.env.GROK_API_KEY;
		const base = global.fetch;
		global.fetch = vi.fn(async (url, init) =>
			String(url).startsWith('https://api.x.ai/v1/tts/voices')
				? new Response(JSON.stringify({ voices: [{ voice_id: init.headers.authorization.slice(-5), name: 'Own' }] }), { status: 200 })
				: base(url, init),
		);
		const ids = [];
		for (const id of ['key-a1', 'key-b2']) {
			who.user = { id };
			who.grant = { source: 'byok', apiKey: `xai-${id}` };
			ids.push((await grokCatalog()).voices[0].id);
		}
		expect(ids).toEqual(['ey-a1', 'ey-b2']);
	});
});
