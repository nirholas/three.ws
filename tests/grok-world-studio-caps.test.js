// The studio MCP server's extra caps for a Grok Voice world session
// (/voice/grok/world). The session broker mints a short-lived studio token with
// client_id grok-world (api/_lib/grok-world-token.js); the studio holds a
// generation made with that token to the world session cap (keyed on the
// token's jti) and the per-account daily cap, before its own quota. Any other
// token never touches those buckets.

import { createHash } from 'node:crypto';
import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

const USER = { id: '9a8b7c6d-0000-4000-8000-0000000000dd', username: 'builder', email: null, wallet_address: null };
const state = { session: [], daily: [], hourly: [], sessionOk: true, dailyOk: true };

vi.mock('../api/_lib/db.js', () => {
	const sql = (strings) => {
		if (!Array.isArray(strings)) return Promise.resolve([]);
		const text = strings.join('?');
		if (/from users/.test(text)) return Promise.resolve([USER]);
		return Promise.resolve([]);
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false, isStoragePressured: () => false };
});
vi.mock('../api/_lib/usage.js', () => ({ recordEvent: vi.fn(), logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }) }));
vi.mock('../api/_mcp-studio/holder-quota.js', async (importOriginal) => ({ ...(await importOriginal()), holderMultiplier: async () => 1 }));
vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const real = await importOriginal();
	const pass = async () => ({ success: true, limit: 1, remaining: 1, reset: Date.now() + 1000 });
	const verdict = (ok, limit) => ({ success: ok, limit, remaining: ok ? 1 : 0, reset: Date.now() + 60_000 });
	return {
		...real,
		limits: {
			...real.limits,
			studioIp: pass,
			studioGenBurst: pass,
			studioGenPoolHourly: pass,
			studioGenerateGlobal: pass,
			mcpUser: pass,
			grokWorldMakeSession: async (key) => {
				state.session.push(key);
				return verdict(state.sessionOk, 6);
			},
			grokWorldMakeUserDaily: async (key) => {
				state.daily.push(key);
				return verdict(state.dailyOk, 10);
			},
			// The studio's own hourly quota answers "used up" so no real generation
			// starts: the test is about which buckets a call is charged to.
			studioGenHourly: async (key) => {
				state.hourly.push(key);
				return verdict(false, 30);
			},
		},
	};
});

const { mintGrokWorldToken } = await import('../api/_lib/grok-world-token.js');
const { env } = await import('../api/_lib/env.js');
const { mcpResourceFor } = await import('../api/_lib/mcp-resources.js');
const { WORLD_LIMITS } = await import('../src/voice/world-tools.js');
const { default: handler } = await import('../api/mcp-studio.js');

async function call(token, name = 'forge_free', args = { prompt: 'a glowing crystal dragon', tier: 'draft' }, rawBody = null) {
	const body = rawBody ? JSON.stringify(rawBody) : JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
	const req = {
		method: 'POST',
		url: '/api/mcp-studio',
		headers: { host: 'three.ws', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		socket: {},
		on(ev, cb) {
			if (ev === 'data') cb(Buffer.from(body));
			if (ev === 'end') cb();
			return this;
		},
		async *[Symbol.asyncIterator]() {
			yield Buffer.from(body);
		},
	};
	const headers = {};
	let text = '';
	const res = {
		statusCode: 200,
		setHeader: (k, v) => {
			headers[k.toLowerCase()] = v;
		},
		getHeader: (k) => headers[k.toLowerCase()],
		removeHeader: (k) => {
			delete headers[k.toLowerCase()];
		},
		write: (c) => {
			text += c;
			return true;
		},
		end: (c) => {
			if (c) text += c;
		},
		on: () => res,
		once: () => res,
		off: () => res,
	};
	await handler(req, res);
	const line = /^[[{]/.test(text) ? text : text.split('\n').find((l) => l.startsWith('data: '))?.slice(6);
	return { status: res.statusCode, headers, answer: JSON.parse(line) };
}

function jtiOf(token) {
	return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).jti;
}

async function otherClientToken() {
	const now = Math.floor(Date.now() / 1000);
	return new SignJWT({ scope: 'avatars:write', client_id: 'some-connector', token_use: 'access' })
		.setProtectedHeader({ alg: 'HS256', kid: env.JWT_KID, typ: 'JWT' })
		.setIssuer(env.ISSUER)
		.setSubject(USER.id)
		.setAudience(mcpResourceFor('/api/mcp-studio'))
		.setIssuedAt(now)
		.setExpirationTime(now + 600)
		.setJti('other-client-jti')
		.sign(new TextEncoder().encode(env.JWT_SECRET));
}

beforeEach(() => {
	Object.assign(state, { session: [], daily: [], hourly: [], sessionOk: true, dailyOk: true });
});

describe('world session caps on the studio', () => {
	it('charges a world token to its own session bucket (by jti) and the account daily bucket, then the studio quota', async () => {
		const { token } = await mintGrokWorldToken({ userId: USER.id });
		const { answer } = await call(token);
		expect(state.session).toEqual([jtiOf(token)]);
		expect(state.daily).toEqual([USER.id]);
		expect(state.hourly).toHaveLength(1);
		// The studio's own hourly denial, not a world one.
		expect(answer.error.data.limit).not.toMatch(/^grok_world/);
	});

	it('refuses a fourth model in one conversation with a sentence the voice can say', async () => {
		state.sessionOk = false;
		const { token } = await mintGrokWorldToken({ userId: USER.id });
		const { status, headers, answer } = await call(token);
		expect(status).toBe(200);
		expect(headers['retry-after']).toBeTruthy();
		expect(answer.error.data).toMatchObject({ reason: 'rate_limited', limit: 'grok_world_session', max: WORLD_LIMITS.makesPerSession });
		expect(answer.error.message).toBe(
			`The world builder can make ${WORLD_LIMITS.makesPerSession} new models in one conversation, and they are used up. Ready-made objects from the catalog still work.`,
		);
		expect(state.daily).toEqual([]);
		expect(state.hourly).toEqual([]);
	});

	it('refuses once the account used its daily generations', async () => {
		state.dailyOk = false;
		const { token } = await mintGrokWorldToken({ userId: USER.id });
		const { answer } = await call(token);
		expect(answer.error.data).toMatchObject({ limit: 'grok_world_daily', max: WORLD_LIMITS.makesPerDay });
		expect(answer.error.message).toContain(`${WORLD_LIMITS.makesPerDay} model generations a day`);
		expect(state.hourly).toEqual([]);
	});

	it('never charges a catalog search to the world buckets', async () => {
		const { token } = await mintGrokWorldToken({ userId: USER.id });
		await call(token, 'search_catalog', { q: 'wooden table', kind: 'object', limit: 5 });
		expect(state.session).toEqual([]);
		expect(state.daily).toEqual([]);
	});

	it('refuses a batch carrying more than one generation for a world token, charging nothing', async () => {
		// Regression (review 2026-12-19): the world caps were charged once per
		// HTTP request, so one batch of 16 forge_free calls cost one unit.
		const { token } = await mintGrokWorldToken({ userId: USER.id });
		const forge = (id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'forge_free', arguments: { prompt: `a lamp ${id}`, tier: 'draft' } } });
		const { status, answer } = await call(token, null, null, [forge(1), forge(2)]);
		expect(state.session).toEqual([]);
		expect(state.daily).toEqual([]);
		expect(state.hourly).toEqual([]);
		const errors = (Array.isArray(answer) ? answer : [answer]).map((a) => a.error);
		expect(errors.length).toBeGreaterThan(0);
		expect(errors.every((e) => /one model at a time/.test(e.message))).toBe(true);
		expect(status).toBeLessThan(500);
	});

	it('still lets a world token batch one generation with lookups', async () => {
		const { token } = await mintGrokWorldToken({ userId: USER.id });
		await call(token, null, null, [
			{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_catalog', arguments: { q: 'lamp' } } },
			{ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'forge_free', arguments: { prompt: 'a lamp', tier: 'draft' } } },
		]);
		expect(state.session).toHaveLength(1);
		expect(state.daily).toHaveLength(1);
	});

	it('leaves every other client on the plain studio quota', async () => {
		const token = await otherClientToken();
		await call(token);
		expect(state.session).toEqual([]);
		expect(state.daily).toEqual([]);
		expect(state.hourly).toHaveLength(1);
	});
});
