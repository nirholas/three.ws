// A malformed provider key on the ChatGPT copy of Forge (api/gpt-forge.js).
//
// Ported 2026-12-07 from ec1988b160, which made /api/forge refuse a malformed
// key before any billed call instead of falling to a platform lane. The clone
// took the explicit-engine half of that fix but not the default-engine half: a
// geometry request that named no engine checked its key with a resolver that
// throws away the "rejected" verdict, so a key with a space in it was treated as
// no key at all and the request quietly ran on the free platform image lane.
// The caller asked for their own Meshy account and got a different engine,
// with no word that their key was unusable.

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { Readable } from 'node:stream';

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'byok-clone-user' }),
}));

const ORIGINAL_FETCH = globalThis.fetch;
let calls = [];

beforeAll(() => {
	process.env.JWT_SECRET = 'byok-clone-test-secret-0123456789abcdef';
	delete process.env.MESHY_API_KEY;
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

const { default: handler } = await import('../../api/gpt-forge.js');

function submit(body, headers = {}) {
	calls = [];
	globalThis.fetch = vi.fn(async (url) => {
		calls.push(String(url));
		return new Response(JSON.stringify({ result: 'should-never-start' }), { status: 200, headers: { 'content-type': 'application/json' } });
	});
	const req = Readable.from([Buffer.from(JSON.stringify(body))]);
	req.method = 'POST';
	req.url = '/api/gpt-forge';
	req.headers = { origin: 'http://localhost:3000', 'content-type': 'application/json', ...headers };
	const res = {
		statusCode: 200,
		_headers: {},
		_body: '',
		setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
		getHeader(k) { return this._headers[k.toLowerCase()]; },
		end(b) { this._body = b || ''; },
		on() {},
		once() {},
		emit() {},
	};
	return handler(req, res).then(() => ({ status: res.statusCode, body: JSON.parse(res._body || 'null'), raw: res._body }));
}

describe('POST /api/gpt-forge with a malformed provider key', () => {
	it('refuses it on the default geometry engine instead of running a platform lane', async () => {
		const badKey = 'msy_has a space';
		const out = await submit({ prompt: 'a brass lamp', path: 'geometry', tier: 'draft' }, { 'x-forge-provider-key': badKey });
		expect(out.status).toBe(401);
		expect(out.body.error).toBe('invalid_key');
		expect(out.body.message).toMatch(/Meshy/);
		expect(out.raw).not.toContain(badKey);
		expect(calls).toEqual([]);
	});

	it('still refuses it when the engine is named (the half the clone already had)', async () => {
		const out = await submit({ prompt: 'a brass lamp', path: 'geometry', backend: 'meshy', tier: 'draft' }, { 'x-forge-provider-key': 'msy_has a space' });
		expect(out.status).toBe(401);
		expect(out.body.error).toBe('invalid_key');
		expect(calls).toEqual([]);
	});
});
