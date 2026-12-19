// The platform xAI key gate (api/_lib/xai-key-gate.js, owner rule 2026-12-19):
// the API server holds the key out of process.env at boot and opens it inside
// a request only when the caller is internal. Real request context, real env
// getter; the per-request decision is driven through its injected lookups.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runWithRequestContext, runWithRpcCaller } from '../api/_lib/request-context.js';
import { holdPlatformXaiKey, releasePlatformXaiKey, platformXaiKey, platformXaiKeyConfigured, platformSecret } from '../api/_lib/xai-key-gate.js';
import { env } from '../api/_lib/env.js';
import { xaiSearchConfigured } from '../api/_lib/x-search.js';

vi.mock('../api/_lib/db.js', () => ({ sql: async () => [] }));

const { xaiHostForRequest, _resetXaiHostDecisions } = await import('../api/_lib/xai-access.js');

const KEY = 'xai-platform-test';

beforeEach(() => {
	delete process.env.GROK_API_KEY;
	delete process.env.XAI_API_KEY;
	process.env.GROK_API_KEY = KEY;
	holdPlatformXaiKey();
	_resetXaiHostDecisions();
});
afterEach(() => {
	releasePlatformXaiKey();
	delete process.env.GROK_API_KEY;
});

describe('holding the key', () => {
	it('takes the key and its alias out of process.env', () => {
		process.env.XAI_API_KEY = 'alias';
		holdPlatformXaiKey();
		expect(process.env.GROK_API_KEY).toBeUndefined();
		expect(process.env.XAI_API_KEY).toBeUndefined();
		expect(platformXaiKeyConfigured()).toBe(true);
	});

	it('hands the key to scripts and timers outside any request', () => {
		expect(platformXaiKey()).toBe(KEY);
		expect(env.GROK_API_KEY).toBe(KEY);
		expect(runWithRpcCaller('cron-script', () => env.GROK_API_KEY)).toBe(KEY);
	});

	it('keeps it closed inside a request from anyone outside the team', async () => {
		const seen = await runWithRequestContext({ req: {}, xaiHost: false }, async () => [env.GROK_API_KEY, platformSecret('GROK_API_KEY'), platformSecret('XAI_API_KEY'), xaiSearchConfigured()]);
		expect(seen).toEqual([undefined, undefined, undefined, false]);
	});

	it('opens it inside a request from an internal account, through nested contexts too', async () => {
		const seen = await runWithRequestContext({ req: {}, xaiHost: true }, async () => [env.GROK_API_KEY, runWithRpcCaller('nested', () => platformSecret('GROK_API_KEY')), xaiSearchConfigured()]);
		expect(seen).toEqual([KEY, KEY, true]);
	});

	it('passes every other env var name straight through', async () => {
		process.env.SOME_OTHER_KEY = 'other';
		const seen = await runWithRequestContext({ req: {}, xaiHost: false }, async () => platformSecret('SOME_OTHER_KEY'));
		expect(seen).toBe('other');
		delete process.env.SOME_OTHER_KEY;
	});

	it('reads an env object a caller passes in as given', () => {
		expect(xaiSearchConfigured({ GROK_API_KEY: 'their-own' })).toBe(true);
		expect(xaiSearchConfigured({})).toBe(false);
	});
});

describe('xaiHostForRequest', () => {
	const signedIn = { headers: { cookie: '__Host-sid=abc' } };
	const withBearer = { headers: { authorization: 'Bearer sk_live_123' } };

	it('answers false for a signed-out request without a lookup', async () => {
		const sessionUser = vi.fn();
		expect(await xaiHostForRequest({ headers: {} }, { sessionUser })).toBe(false);
		expect(sessionUser).not.toHaveBeenCalled();
	});

	it('opens for an admin session and closes for anyone else', async () => {
		const admin = async (u) => u.is_admin === true;
		expect(await xaiHostForRequest(signedIn, { sessionUser: async () => ({ id: 'a', is_admin: true }), admin })).toBe(true);
		_resetXaiHostDecisions();
		expect(await xaiHostForRequest(signedIn, { sessionUser: async () => ({ id: 'b', is_admin: false }), admin })).toBe(false);
	});

	it('decides an API key or OAuth token by its account', async () => {
		const allowedId = vi.fn(async (id) => id === 'admin-id');
		const sessionUser = async () => null;
		expect(await xaiHostForRequest(withBearer, { sessionUser, bearerUser: async () => ({ userId: 'admin-id' }), allowedId })).toBe(true);
		_resetXaiHostDecisions();
		expect(await xaiHostForRequest(withBearer, { sessionUser, bearerUser: async () => ({ userId: 'person' }), allowedId })).toBe(false);
		_resetXaiHostDecisions();
		expect(await xaiHostForRequest(withBearer, { sessionUser, bearerUser: async () => null, allowedId })).toBe(false);
	});

	it('stays closed when the lookup fails', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(await xaiHostForRequest(signedIn, { sessionUser: async () => { throw new Error('db down'); } })).toBe(false);
		warn.mockRestore();
	});

	it('decides once per credential per minute', async () => {
		const sessionUser = vi.fn(async () => ({ id: 'a', is_admin: true }));
		const admin = async () => true;
		await xaiHostForRequest(signedIn, { sessionUser, admin, now: 1_000 });
		await xaiHostForRequest(signedIn, { sessionUser, admin, now: 30_000 });
		expect(sessionUser).toHaveBeenCalledTimes(1);
		await xaiHostForRequest(signedIn, { sessionUser, admin, now: 62_000 });
		expect(sessionUser).toHaveBeenCalledTimes(2);
	});
});
