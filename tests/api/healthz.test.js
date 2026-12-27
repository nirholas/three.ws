// Smoke + Resend-probe tests for /api/healthz. The handler dispatches its
// Resend check against the real API in production; here we stub fetch and
// assert the dispatch logic. No network calls leave the test.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../api/_lib/zauth.js', () => ({ instrument: () => {}, drain: async () => {} }));
vi.mock('../../api/_lib/sentry.js', () => ({ captureException: () => {} }));
// The release healthz reports is the commit stamped into dist/build-info.json
// (runtime-info.js). Production has no VERCEL_GIT_COMMIT_SHA and starts with
// plain `node`, so the old Vercel-first lookup answered "dev" on 2026-12-27.
const { RELEASE_SHA } = vi.hoisted(() => ({ RELEASE_SHA: '50b5d875c3cb9ab2910b68ae89f3324b06620a0a' }));
vi.mock('../../api/_lib/runtime-info.js', () => ({
	releaseCommit: () => RELEASE_SHA,
	deploymentEnvironment: () => 'production',
}));
// Keep the suite hermetic: with no DB, probeMonitor falls back to the
// serverless-liveness signal (running: true) and the x402 sub-probes degrade
// gracefully. Without this mock the build would query the production DB, where
// a stale bot_heartbeat row flips monitor.running to false and fails the smoke
// test non-deterministically.
// `sql` is a tagged template that modules also use at import time to build
// reusable column fragments (api/_lib/home/store.js), so a mock that throws
// synchronously kills the import of anything on that chain before a single
// test runs. Hand back a thenable that rejects instead: fragment construction
// succeeds, every awaited query fails, and that is what a DB outage actually
// looks like to the handler's `try { await sql`…` } catch` blocks.
vi.mock('../../api/_lib/db.js', () => ({
	sql: () => ({ then: (_resolve, reject) => reject(new Error('no database in test')) }),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

import healthz, { _resetResendCache, _resetMonitorCache, _resetX402Cache } from '../../api/healthz.js';

function makeReq({ method = 'GET' } = {}) { return { url: '/api/healthz', method, headers: {} }; }
function makeRes() {
	return {
		statusCode: 200,
		_h: {},
		setHeader(k, v) { this._h[k.toLowerCase()] = v; },
		getHeader(k) { return this._h[k.toLowerCase()]; },
		end(body) { this._body = body; },
	};
}

async function callHealthz() {
	const res = makeRes();
	await healthz(makeReq(), res);
	return { res, body: JSON.parse(res._body) };
}

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_KEY = process.env.RESEND_API_KEY;

beforeEach(() => {
	_resetResendCache();
	_resetMonitorCache();
	_resetX402Cache();
	delete process.env.RESEND_API_KEY;
});

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	if (ORIGINAL_KEY === undefined) delete process.env.RESEND_API_KEY;
	else process.env.RESEND_API_KEY = ORIGINAL_KEY;
});

describe('GET /api/healthz', () => {
	it('returns 200 with status=ok and uptime fields', async () => {
		const { res, body } = await callHealthz();
		expect(res.statusCode).toBe(200);
		expect(body.status).toBe('ok');
		expect(body.service).toBe('3d-agent');
		expect(typeof body.uptime).toBe('number');
		expect(typeof body.uptimeMs).toBe('number');
		expect(body.monitor.running).toBe(true);
	});

	it('reports the stamped release as its version, not "dev"', async () => {
		const { body } = await callHealthz();
		expect(body.version).toBe(RELEASE_SHA);
	});

	// Ops alerts always persist to the ops_alerts table; the table is the primary
	// sink and is never a no-op. Telegram is an optional extra push. healthz
	// reports ops_alerts as primary and telegram_push as enabled/disabled; a
	// disabled push is expected, not a fault.
	describe('ops alert channel', () => {
		const SAVED = [process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_ALERTS_CHAT_ID];
		afterEach(() => {
			for (const [k, v] of [['TELEGRAM_BOT_TOKEN', SAVED[0]], ['TELEGRAM_ALERTS_CHAT_ID', SAVED[1]]]) {
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
			}
		});

		it('always reports the ops_alerts table as the primary sink', async () => {
			delete process.env.TELEGRAM_BOT_TOKEN;
			delete process.env.TELEGRAM_ALERTS_CHAT_ID;
			const { body } = await callHealthz();
			expect(body.alerts.primary).toBe('ops_alerts');
			expect(body.alerts.read_via).toBe('/api/ops/health');
			// No "silent no-op" framing — alerts persist regardless of Telegram.
			expect(body.alerts.warning).toBeUndefined();
		});

		it('reports telegram_push disabled when the channel is unwired or half-set', async () => {
			delete process.env.TELEGRAM_BOT_TOKEN;
			delete process.env.TELEGRAM_ALERTS_CHAT_ID;
			expect((await callHealthz()).body.alerts.telegram_push).toBe('disabled');

			process.env.TELEGRAM_BOT_TOKEN = 'bot-token';
			delete process.env.TELEGRAM_ALERTS_CHAT_ID;
			expect((await callHealthz()).body.alerts.telegram_push).toBe('disabled');
		});

		it('reports telegram_push enabled once both vars are set', async () => {
			process.env.TELEGRAM_BOT_TOKEN = 'bot-token';
			process.env.TELEGRAM_ALERTS_CHAT_ID = '-1001234567890';
			const { body } = await callHealthz();
			expect(body.alerts.telegram_push).toBe('enabled');
		});

		it('lists every channel and reports email_push once recipients and the Resend key are set', async () => {
			const saved = [process.env.OPS_ALERT_EMAILS, process.env.RESEND_API_KEY];
			try {
				delete process.env.TELEGRAM_BOT_TOKEN;
				delete process.env.TELEGRAM_ALERTS_CHAT_ID;
				delete process.env.OPS_ALERT_EMAILS;
				delete process.env.RESEND_API_KEY;
				let { body } = await callHealthz();
				expect(body.alerts.channels).toEqual({ dashboard: true, telegram: false, email: false });
				expect(body.alerts.email_push).toBe('disabled');
				expect(body.alerts.email_requires).toEqual(['OPS_ALERT_EMAILS', 'RESEND_API_KEY']);

				process.env.OPS_ALERT_EMAILS = 'ops@three.ws';
				process.env.RESEND_API_KEY = 're_test_key';
				globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }));
				({ body } = await callHealthz());
				expect(body.alerts.channels).toEqual({ dashboard: true, telegram: false, email: true });
				expect(body.alerts.email_push).toBe('enabled');
			} finally {
				for (const [k, v] of [['OPS_ALERT_EMAILS', saved[0]], ['RESEND_API_KEY', saved[1]]]) {
					if (v === undefined) delete process.env[k];
					else process.env[k] = v;
				}
			}
		});
	});

	it('rejects non-GET methods', async () => {
		const res = makeRes();
		await healthz(makeReq({ method: 'POST' }), res);
		expect(res.statusCode).toBe(405);
	});

	it('cache-control allows brief edge caching', async () => {
		const { res } = await callHealthz();
		expect(res.getHeader('cache-control')).toMatch(/max-age=/);
	});
});

describe('GET /api/healthz — resend probe', () => {
	it('reports "missing" when RESEND_API_KEY is unset', async () => {
		globalThis.fetch = vi.fn(); // must not be called
		const { body } = await callHealthz();
		expect(body.resend).toBe('missing');
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('reports "configured" when Resend returns 200', async () => {
		process.env.RESEND_API_KEY = 're_test_key';
		globalThis.fetch = vi.fn(async () => ({
			ok: true,
			status: 200,
			text: async () => '',
		}));
		const { body } = await callHealthz();
		expect(body.resend).toBe('configured');
		expect(globalThis.fetch).toHaveBeenCalledOnce();
		const [url, opts] = globalThis.fetch.mock.calls[0];
		expect(url).toBe('https://api.resend.com/domains');
		expect(opts.headers.Authorization).toBe('Bearer re_test_key');
	});

	it('reports "configured" on 401 with restricted_api_key body (send-only key)', async () => {
		process.env.RESEND_API_KEY = 're_restricted_key';
		globalThis.fetch = vi.fn(async () => ({
			ok: false,
			status: 401,
			text: async () => '{"name":"restricted_api_key","message":"send only"}',
		}));
		const { body } = await callHealthz();
		expect(body.resend).toBe('configured');
	});

	it('reports "key_invalid" on 401 without restricted_api_key body', async () => {
		process.env.RESEND_API_KEY = 're_bad_key';
		globalThis.fetch = vi.fn(async () => ({
			ok: false,
			status: 401,
			text: async () => '{"name":"invalid_api_key","message":"nope"}',
		}));
		const { body } = await callHealthz();
		expect(body.resend).toBe('key_invalid');
	});

	// A 5xx, a 429 or a transport failure says nothing about the key. Reporting
	// those as key_invalid sent operators to rotate a working credential (seen in
	// production on 2026-12-08: a cold instance timed out the 3 s probe and
	// healthz said key_invalid for five minutes while the key listed domains fine).
	it('reports "unreachable", not "key_invalid", on a 500 from Resend', async () => {
		process.env.RESEND_API_KEY = 're_test_key';
		globalThis.fetch = vi.fn(async () => ({
			ok: false,
			status: 500,
			text: async () => 'server error',
		}));
		const { body } = await callHealthz();
		expect(body.resend).toBe('unreachable');
	});

	it('reports "unreachable" on a 429 from Resend', async () => {
		process.env.RESEND_API_KEY = 're_test_key';
		globalThis.fetch = vi.fn(async () => ({
			ok: false,
			status: 429,
			text: async () => '{"name":"rate_limit_exceeded"}',
		}));
		const { body } = await callHealthz();
		expect(body.resend).toBe('unreachable');
	});

	it('reports "unreachable" when the fetch rejects (timeout / network error)', async () => {
		process.env.RESEND_API_KEY = 're_test_key';
		globalThis.fetch = vi.fn(async () => {
			throw new Error('timeout');
		});
		const { body } = await callHealthz();
		expect(body.resend).toBe('unreachable');
	});

	it('re-probes an unreachable result after 30 seconds instead of holding it for 5 minutes', async () => {
		process.env.RESEND_API_KEY = 're_test_key';
		const t0 = Date.now();
		const now = vi.spyOn(Date, 'now').mockReturnValue(t0);
		try {
			globalThis.fetch = vi.fn(async () => {
				throw new Error('timeout');
			});
			expect((await callHealthz()).body.resend).toBe('unreachable');
			globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => '' }));
			now.mockReturnValue(t0 + 10_000);
			expect((await callHealthz()).body.resend).toBe('unreachable');
			now.mockReturnValue(t0 + 31_000);
			expect((await callHealthz()).body.resend).toBe('configured');
		} finally {
			now.mockRestore();
		}
	});

	it('caches the probe result for 5 minutes (no second fetch within the window)', async () => {
		process.env.RESEND_API_KEY = 're_test_key';
		globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => '' }));
		const first = await callHealthz();
		const second = await callHealthz();
		expect(first.body.resend).toBe('configured');
		expect(second.body.resend).toBe('configured');
		expect(globalThis.fetch).toHaveBeenCalledOnce();
	});
});
