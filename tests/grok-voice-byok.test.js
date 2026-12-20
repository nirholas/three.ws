/**
 * Grok Voice on a visitor's own xAI key (BYOK) in the session broker
 * (api/voice/grok/session.js).
 *
 * A signed-in user who saved a Grok key at /api/user/provider-keys gets Grok
 * Voice on that key. The server's GROK_API_KEY serves only internal accounts
 * (api/_lib/xai-access.js, owner decision 2026-12-19: no user spends
 * the platform's xAI key until every Grok feature is tested internally), so a
 * visitor with no saved key sees "not configured" even when the server has a
 * key. Neither key ever reaches the browser; it only mints the short-lived
 * client secret.
 * Upstream bodies use the documented shapes (docs.x.ai/developers/rest-api-
 * reference/inference/voice), as in tests/grok-voice-session.test.js.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';

const SERVER_KEY = 'xai-server-key-never-leaves-the-server';
const OWN_KEY = 'xai-users-own-key-never-leaves-the-server';

process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

const state = vi.hoisted(() => ({ key: null, user: null, ownKeys: {}, allow: [], events: [] }));

vi.mock('../api/_lib/env.js', async (orig) => {
	const real = await orig();
	return {
		...real,
		env: new Proxy(real.env, {
			get(target, prop) {
				if (prop === 'GROK_API_KEY') return state.key;
				return Reflect.get(target, prop);
			},
		}),
	};
});
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => state.user,
}));
vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: { grokVoiceSessionUser: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })) },
}));
vi.mock('../api/_lib/db.js', async (orig) => ({ ...(await orig()), sql: async () => [] }));
vi.mock('../api/_lib/usage.js', () => ({ recordEvent: (evt) => state.events.push(evt) }));
vi.mock('../api/_lib/xai-access.js', () => ({ hostXaiAllowed: async (id) => state.allow.includes(id) }));
vi.mock('../api/_lib/agent-grok-key.js', async (orig) => ({
	...(await orig()),
	loadOwnerGrokKey: async (userId) => state.ownKeys[userId] ?? null,
}));

const lib = await import('../api/_lib/grok-voice.js');
const { default: handler } = await import('../api/voice/grok/session.js');

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		getHeader(n) {
			return this.headers[String(n).toLowerCase()];
		},
		end(b) {
			this.body = b ?? null;
		},
	};
}
function makeReq({ method = 'POST', body = null } = {}) {
	const payload = body == null ? '' : JSON.stringify(body);
	const req = Readable.from(payload ? [Buffer.from(payload)] : []);
	req.method = method;
	req.url = '/api/voice/grok/session';
	req.query = {};
	req.headers = { 'content-type': 'application/json', host: 'three.ws', 'x-forwarded-proto': 'https' };
	return req;
}
async function call(opts) {
	const res = makeRes();
	await handler(makeReq(opts), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(String(res.body)) : null, raw: String(res.body ?? ''), res };
}

const fetchCalls = [];
const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
	state.key = null;
	state.user = { id: 'owner-1' };
	state.ownKeys = { 'owner-1': OWN_KEY };
	state.allow = [];
	state.events.length = 0;
	fetchCalls.length = 0;
	lib.resetVoicesCache();
	globalThis.fetch = vi.fn(async (url, init) => {
		fetchCalls.push({ url: String(url), init });
		return String(url).endsWith('/realtime/client_secrets')
			? jsonRes(200, { value: 'xai-eph-secret-own', expires_at: 1795000000 })
			: jsonRes(200, { voices: [{ voice_id: 'eve', name: 'Eve', language: 'en' }] });
	});
});

describe('minting on the user\'s own key', () => {
	it('mints with the saved key when the server has none, and never returns it', async () => {
		const r = await call({ body: {} });
		expect(r.status).toBe(200);
		expect(r.body.client_secret).toBe('xai-eph-secret-own');
		expect(fetchCalls).toHaveLength(1);
		expect(fetchCalls[0].init.headers.authorization).toBe(`Bearer ${OWN_KEY}`);
		expect(r.raw).not.toContain(OWN_KEY);
	});

	it('prefers the saved key over the server key', async () => {
		state.key = SERVER_KEY;
		await call({ body: {} });
		expect(fetchCalls[0].init.headers.authorization).toBe(`Bearer ${OWN_KEY}`);
	});

	it('records which key paid for the session', async () => {
		await call({ body: {} });
		expect(state.events[0].meta.key_source).toBe('own');
		state.events.length = 0;
		state.key = SERVER_KEY;
		state.ownKeys = {};
		state.allow = ['owner-1'];
		await call({ body: {} });
		expect(state.events[0].meta.key_source).toBe('platform');
	});

	it('keeps the world mode studio token on the user\'s own key', async () => {
		const res = makeRes();
		const req = makeReq({ body: { mode: 'world' } });
		req.headers.origin = 'https://three.ws';
		await handler(req, res);
		const body = JSON.parse(String(res.body));
		expect(res.statusCode).toBe(200);
		expect(typeof body.studio_token?.token).toBe('string');
		expect(body.session.tools.length).toBeGreaterThan(0);
	});
});

describe('a saved key that xAI refuses', () => {
	it('names the visitor\'s own key, never "the server key", and says which key it was', async () => {
		globalThis.fetch = vi.fn(async (url, init) => {
			fetchCalls.push({ url: String(url), init });
			return jsonRes(400, { code: 'Client specified an invalid argument', error: 'Incorrect API key provided.' });
		});
		const r = await call({ body: { mode: 'world' } });
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('grok_voice_key_rejected');
		expect(r.body.key_source).toBe('own');
		expect(r.body.error_description).toMatch(/your saved xAI key/);
		expect(r.body.error_description).not.toMatch(/server key/);
		expect(r.raw).not.toContain(OWN_KEY);
	});

	it('still calls it the server key for an internal account', async () => {
		state.key = SERVER_KEY;
		state.ownKeys = {};
		state.allow = ['owner-1'];
		globalThis.fetch = vi.fn(async () => jsonRes(401, { error: 'No credentials presented.' }));
		const r = await call({ body: {} });
		expect(r.body.error).toBe('grok_voice_key_rejected');
		expect(r.body.key_source).toBe('platform');
		expect(r.body.error_description).toMatch(/server key/);
		expect(r.raw).not.toContain(SERVER_KEY);
	});
});

describe('the platform key is for internal testers only', () => {
	it('a signed-in user with no saved key never spends the server key', async () => {
		state.key = SERVER_KEY;
		state.ownKeys = {};
		const r = await call({ body: {} });
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('grok_voice_not_configured');
		expect(fetchCalls).toHaveLength(0);
		const s = await call({ method: 'GET' });
		expect(s.body).toMatchObject({ configured: false, byok: true, signed_in: true });
		expect(fetchCalls).toHaveLength(0);
	});

	it('a signed-out visitor never spends the server key either', async () => {
		state.key = SERVER_KEY;
		state.user = null;
		const r = await call({ body: {} });
		expect(r.status).toBe(503);
		const s = await call({ method: 'GET' });
		expect(s.body.configured).toBe(false);
		expect(fetchCalls).toHaveLength(0);
	});

	it('an internal account runs on the server key', async () => {
		state.key = SERVER_KEY;
		state.ownKeys = {};
		state.allow = ['owner-1'];
		const r = await call({ body: {} });
		expect(r.status).toBe(200);
		expect(fetchCalls[0].init.headers.authorization).toBe(`Bearer ${SERVER_KEY}`);
		expect(r.raw).not.toContain(SERVER_KEY);
		const s = await call({ method: 'GET' });
		expect(s.body).toMatchObject({ configured: true, key: 'platform' });
		expect(s.res.headers['cache-control']).toBe('private, no-store');
	});
});

describe('nobody else gains anything', () => {
	it('a signed-in user with no saved key and no server key gets 503 that says where to add one', async () => {
		state.ownKeys = {};
		const r = await call({ body: {} });
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('grok_voice_not_configured');
		expect(r.body.error_description).toMatch(/your own xAI key/);
		expect(fetchCalls).toHaveLength(0);
	});

	it('a signed-out visitor with no server key still gets 503, so embeds fall back as before', async () => {
		state.user = null;
		const r = await call({ body: {} });
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('grok_voice_not_configured');
		expect(fetchCalls).toHaveLength(0);
	});
});

describe('status for the visitor asking', () => {
	it('says configured, on the user\'s own key, and is never cached for anyone else', async () => {
		const r = await call({ method: 'GET' });
		expect(r.body.configured).toBe(true);
		expect(r.body.key).toBe('own');
		expect(r.body.voices.map((v) => v.id)).toEqual(['eve']);
		expect(fetchCalls[0].init.headers.authorization).toBe(`Bearer ${OWN_KEY}`);
		expect(r.raw).not.toContain(OWN_KEY);
		expect(r.res.headers['cache-control']).toBe('private, no-store');
	});

	it('tells a signed-in user without a key that they can add one', async () => {
		state.ownKeys = {};
		const r = await call({ method: 'GET' });
		expect(r.body).toMatchObject({ configured: false, byok: true, signed_in: true, voices: [] });
		expect(r.res.headers['cache-control']).toBe('private, no-store');
		expect(fetchCalls).toHaveLength(0);
	});

	it('tells a signed-out visitor that signing in with a key is the way in', async () => {
		state.user = null;
		const r = await call({ method: 'GET' });
		expect(r.body).toMatchObject({ configured: false, byok: true, signed_in: false, voices: [] });
		expect(r.res.headers['cache-control']).toBe('private, no-store');
	});

});
