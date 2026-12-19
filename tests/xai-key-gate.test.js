// The platform xAI key gate (api/_lib/xai-key-gate.js, owner rule 2026-12-19):
// the API server holds only the internal key (XAI_INTERNAL_KEY) out of
// process.env at boot and opens it inside a request only for an admin on this
// machine. Real request context, real env
// getter; the per-request decision is driven through its injected lookups.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { runWithRequestContext, runWithRpcCaller } from '../api/_lib/request-context.js';
import { holdPlatformXaiKey, releasePlatformXaiKey, platformXaiKey, platformXaiKeyConfigured, platformSecret } from '../api/_lib/xai-key-gate.js';
import { env } from '../api/_lib/env.js';
import { xaiSearchConfigured } from '../api/_lib/x-search.js';

vi.mock('../api/_lib/db.js', () => ({ sql: async () => [] }));

const { xaiHostForRequest, _resetXaiHostDecisions } = await import('../api/_lib/xai-access.js');

const KEY = 'xai-internal-test';
const VARS = ['XAI_INTERNAL_KEY', 'GROK_API_KEY', 'XAI_API_KEY'];
const clearVars = () => VARS.forEach((v) => delete process.env[v]);

beforeEach(() => {
	clearVars();
	releasePlatformXaiKey();
	_resetXaiHostDecisions();
});
afterEach(() => {
	releasePlatformXaiKey();
	clearVars();
});

// Owner, 2026-12-19: an agent that adds an xAI env var by accident, on any
// server, must not turn anything on. The internal test key and the key users
// may one day spend are two different variables, and the API server reads
// only the internal one.
describe('the API server holds only the internal key', () => {
	it('takes XAI_INTERNAL_KEY out of process.env and opens it only inside an internal request', async () => {
		process.env.XAI_INTERNAL_KEY = KEY;
		expect(holdPlatformXaiKey()).toBe(true);
		expect(process.env.XAI_INTERNAL_KEY).toBeUndefined();
		expect(platformXaiKeyConfigured()).toBe(true);
		const inside = await runWithRequestContext({ req: {}, xaiHost: true }, async () => [env.GROK_API_KEY, runWithRpcCaller('nested', () => platformSecret('GROK_API_KEY')), xaiSearchConfigured()]);
		expect(inside).toEqual([KEY, KEY, true]);
	});

	it('ignores GROK_API_KEY and XAI_API_KEY: they are reserved for a key users may spend, and Grok is not open to users', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		process.env.GROK_API_KEY = 'xai-accidental-1';
		process.env.XAI_API_KEY = 'xai-accidental-2';
		expect(holdPlatformXaiKey()).toBe(false);
		expect(process.env.GROK_API_KEY).toBeUndefined();
		expect(process.env.XAI_API_KEY).toBeUndefined();
		expect(platformXaiKeyConfigured()).toBe(false);
		const inside = await runWithRequestContext({ req: {}, xaiHost: true }, async () => [env.GROK_API_KEY, platformSecret('XAI_API_KEY'), xaiSearchConfigured()]);
		expect(inside).toEqual([undefined, undefined, false]);
		expect(env.GROK_API_KEY).toBeUndefined();
		const said = warn.mock.calls.flat().join(' ');
		expect(said).toMatch(/GROK_API_KEY/);
		expect(said).toMatch(/XAI_API_KEY/);
		expect(said).not.toMatch(/xai-accidental/);
		warn.mockRestore();
	});

	it('keeps the internal key closed to timers and background work outside a request', () => {
		process.env.XAI_INTERNAL_KEY = KEY;
		holdPlatformXaiKey();
		expect(platformXaiKey()).toBeUndefined();
		expect(env.GROK_API_KEY).toBeUndefined();
		expect(runWithRpcCaller('in-process-timer', () => env.GROK_API_KEY)).toBeUndefined();
	});

	it('keeps it closed inside a request from anyone outside the team', async () => {
		process.env.XAI_INTERNAL_KEY = KEY;
		holdPlatformXaiKey();
		const seen = await runWithRequestContext({ req: {}, xaiHost: false }, async () => [env.GROK_API_KEY, platformSecret('GROK_API_KEY'), platformSecret('XAI_API_KEY'), xaiSearchConfigured()]);
		expect(seen).toEqual([undefined, undefined, undefined, false]);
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

describe('scripts the team runs (no API server)', () => {
	it('read the internal key first, then the older names', () => {
		process.env.GROK_API_KEY = 'older-name';
		expect(env.GROK_API_KEY).toBe('older-name');
		process.env.XAI_INTERNAL_KEY = KEY;
		expect(env.GROK_API_KEY).toBe(KEY);
		expect(runWithRpcCaller('cron-script', () => env.GROK_API_KEY)).toBe(KEY);
	});
});

describe('xaiHostForRequest', () => {
	const local = { remoteAddress: '127.0.0.1' };
	const signedIn = { headers: { cookie: '__Host-sid=abc' }, socket: local };
	const withBearer = { headers: { authorization: 'Bearer sk_live_123' }, socket: local };
	const adminSession = { sessionUser: async () => ({ id: 'a', is_admin: true }), admin: async () => true };

	it('opens only for a request made on this machine: never through Cloudflare, a proxy, or from the network', async () => {
		const tries = [
			['from the network', { headers: { cookie: 'a=1' }, socket: { remoteAddress: '203.0.113.9' } }],
			['from another container', { headers: { cookie: 'a=2' }, socket: { remoteAddress: '172.18.0.3' } }],
			['through Cloudflare', { headers: { cookie: 'a=3', 'cf-connecting-ip': '203.0.113.9', 'cf-ray': '8f1d2c3b4a5e6f70-SJC' }, socket: local }],
			['forwarded for an outside client', { headers: { cookie: 'a=4', 'x-forwarded-for': '203.0.113.9, 127.0.0.1' }, socket: local }],
			['with no socket', { headers: { cookie: 'a=5' } }],
		];
		for (const [label, req] of tries) expect(await xaiHostForRequest(req, adminSession), label).toBe(false);
	});

	it('opens for an admin on this machine, also through the local Vite proxy', async () => {
		expect(await xaiHostForRequest({ headers: { cookie: 'b=1' }, socket: { remoteAddress: '::1' } }, adminSession)).toBe(true);
		expect(await xaiHostForRequest({ headers: { cookie: 'b=2', 'x-forwarded-for': '127.0.0.1' }, socket: { remoteAddress: '::ffff:127.0.0.1' } }, adminSession)).toBe(true);
	});

	it('answers false for a signed-out request without a lookup', async () => {
		const sessionUser = vi.fn();
		expect(await xaiHostForRequest({ headers: {}, socket: local }, { sessionUser })).toBe(false);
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
