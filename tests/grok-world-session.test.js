/**
 * The session broker's world mode (api/voice/grok/session.js,
 * api/_lib/grok-voice.js, api/_lib/grok-world-token.js).
 *
 * Pinned: without `mode` the answer is exactly what it was before world mode
 * existed (same keys, same session object); an unknown mode is a 400; world
 * mode adds the world tools from src/voice/world-tools.js after the persona,
 * safety and crisis instructions, and hands this site's own page (never
 * another origin's embed) a short-lived studio token scoped to the studio MCP
 * resource and the grok-world client.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import { jwtVerify } from 'jose';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

const state = vi.hoisted(() => ({ key: 'xai-server-key', user: { id: '9a8b7c6d-0000-4000-8000-0000000000aa' }, events: [] }));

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
// These tests run on the platform key, so their user is an internal account.
vi.mock('../api/_lib/xai-access.js', () => ({ hostXaiAllowed: async (id) => Boolean(id) && id === state.user?.id }));
vi.mock('../api/_lib/auth.js', async (orig) => ({ ...(await orig()), getRequestUser: async () => state.user }));
vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: { grokVoiceSessionUser: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })) },
}));
vi.mock('../api/_lib/db.js', () => ({ sql: async () => [] }));
vi.mock('../api/_lib/usage.js', () => ({ recordEvent: (evt) => state.events.push(evt) }));

const lib = await import('../api/_lib/grok-voice.js');
const tokenLib = await import('../api/_lib/grok-world-token.js');
const { WORLD_INSTRUCTIONS, WORLD_SERVER_TOOLS, WORLD_TOOL_NAMES, WORLD_TOOL_SCHEMAS } = await import('../src/voice/world-tools.js');
const functionNames = (tools) => tools.filter((t) => t.type === 'function').map((t) => t.name);
const { safetyPrompt } = await import('../api/_lib/agent-safety.js');
const { default: handler } = await import('../api/voice/grok/session.js');

// xAI's documented client_secrets answer (docs.x.ai rest-api-reference/inference/voice).
const MINT = { value: 'xai-eph-secret', expires_at: 1797620000 };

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
function makeReq({ body = null, origin } = {}) {
	const payload = body == null ? '' : JSON.stringify(body);
	const req = Readable.from(payload ? [Buffer.from(payload)] : []);
	req.method = 'POST';
	req.url = '/api/voice/grok/session';
	req.query = {};
	req.headers = { 'content-type': 'application/json', host: 'three.ws', 'x-forwarded-proto': 'https', ...(origin ? { origin } : {}) };
	return req;
}
async function call(opts) {
	const res = makeRes();
	await handler(makeReq(opts), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(String(res.body)) : null };
}

beforeEach(() => {
	state.events = [];
	globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(MINT), { status: 200, headers: { 'content-type': 'application/json' } }));
});

describe('buildSessionConfig', () => {
	it('is unchanged without a mode', () => {
		const plain = lib.buildSessionConfig({ instructions: 'Hi.', voice: 'eve' });
		expect(Object.keys(plain)).toEqual(['instructions', 'voice', 'turn_detection', 'audio']);
		expect(lib.buildSessionConfig({ instructions: 'Hi.', voice: 'eve', mode: null })).toEqual(plain);
	});

	it('adds the world tools and rules in world mode, after the persona', () => {
		const world = lib.buildSessionConfig({ instructions: 'Persona.', voice: 'eve', mode: 'world' });
		expect(functionNames(world.tools)).toEqual(WORLD_TOOL_NAMES);
		// Browser-run function tools first, then xAI's own search tools.
		expect(world.tools).toEqual([...WORLD_TOOL_SCHEMAS, ...WORLD_SERVER_TOOLS]);
		expect(world.tools.slice(-2)).toEqual([{ type: 'x_search' }, { type: 'web_search' }]);
		expect(world.tools[0]).not.toBe(WORLD_TOOL_SCHEMAS[0]);
		expect(world.instructions).toBe(`Persona.\n\n${WORLD_INSTRUCTIONS}`);
		expect('tool_choice' in world).toBe(false);
	});

	it('parses the mode strictly', () => {
		expect(lib.parseVoiceMode(undefined)).toEqual({ mode: null });
		expect(lib.parseVoiceMode('')).toEqual({ mode: null });
		expect(lib.parseVoiceMode('world')).toEqual({ mode: 'world' });
		expect(lib.parseVoiceMode('World').error).toMatch(/mode must be one of: world/);
		expect(lib.parseVoiceMode(['world']).error).toBeTruthy();
	});
});

describe('POST /api/voice/grok/session', () => {
	it('answers exactly as before when no mode is sent', async () => {
		const r = await call({ body: {}, origin: 'https://three.ws' });
		expect(r.status).toBe(200);
		expect(Object.keys(r.body)).toEqual(['client_secret', 'expires_at', 'ws_url', 'model', 'session']);
		const instructions = lib.buildVoiceInstructions(null, { owner: false });
		expect(r.body.session).toEqual(lib.buildSessionConfig({ instructions, voice: r.body.session.voice }));
		expect(JSON.stringify(r.body)).toBe(
			JSON.stringify({
				client_secret: MINT.value,
				expires_at: MINT.expires_at,
				ws_url: lib.realtimeUrl(),
				model: r.body.model,
				session: lib.buildSessionConfig({ instructions, voice: r.body.session.voice }),
			}),
		);
		expect(state.events[0].meta).not.toHaveProperty('mode');
	});

	it('rejects an unknown mode before minting anything', async () => {
		const r = await call({ body: { mode: 'sandbox' } });
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('bad_request');
		expect(r.body.error_description || r.body.message).toMatch(/mode must be one of: world/);
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('world mode: tools after the safety and crisis instructions, and a studio token for this site\'s own page', async () => {
		const r = await call({ body: { mode: 'world' }, origin: 'https://three.ws' });
		expect(r.status).toBe(200);
		const s = r.body.session;
		expect(functionNames(s.tools)).toEqual(WORLD_TOOL_NAMES);
		const safetyAt = s.instructions.indexOf(safetyPrompt());
		const worldAt = s.instructions.indexOf(WORLD_INSTRUCTIONS);
		expect(safetyAt).toBeGreaterThan(-1);
		expect(s.instructions.indexOf('If the person says they may hurt themselves')).toBeGreaterThan(safetyAt);
		expect(worldAt).toBeGreaterThan(s.instructions.indexOf('If the person says they may hurt themselves'));
		expect(state.events[0].meta.mode).toBe('world');

		const t = r.body.studio_token;
		expect(t).toMatchObject({ scope: 'avatars:write', server: '/api/mcp-studio' });
		const { payload } = await jwtVerify(t.token, new TextEncoder().encode(process.env.JWT_SECRET), { issuer: 'https://three.ws', audience: 'https://three.ws/api/mcp-studio' });
		expect(payload).toMatchObject({ sub: state.user.id, client_id: 'grok-world', scope: 'avatars:write', token_use: 'access' });
		expect(payload.exp - payload.iat).toBe(660);
		expect(t.expires_at).toBe(payload.exp);
		expect(typeof payload.jti).toBe('string');
		// Not the platform audience: no other MCP server accepts it.
		await expect(jwtVerify(t.token, new TextEncoder().encode(process.env.JWT_SECRET), { audience: 'https://three.ws/api/mcp' })).rejects.toThrow();
	});

	it('never hands the studio token to another site\'s embed', async () => {
		const r = await call({ body: { mode: 'world' }, origin: 'https://someone-elses-site.example' });
		expect(r.status).toBe(200);
		expect(r.body.session.tools).toHaveLength(WORLD_TOOL_NAMES.length + WORLD_SERVER_TOOLS.length);
		expect(r.body).not.toHaveProperty('studio_token');
	});

	it('mints each world session its own token id', async () => {
		const a = await tokenLib.mintGrokWorldToken({ userId: 'u1', now: 1000 });
		const b = await tokenLib.mintGrokWorldToken({ userId: 'u1', now: 1000 });
		const key = new TextEncoder().encode(process.env.JWT_SECRET);
		const [pa, pb] = await Promise.all([jwtVerify(a.token, key, { currentDate: new Date(1000_000) }), jwtVerify(b.token, key, { currentDate: new Date(1000_000) })]);
		expect(pa.payload.jti).not.toBe(pb.payload.jti);
		await expect(tokenLib.mintGrokWorldToken({ userId: '' })).rejects.toThrow(/signed-in user/);
	});
});
