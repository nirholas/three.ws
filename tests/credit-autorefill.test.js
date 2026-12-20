// Credits that refill themselves under a Coinbase mandate, end to end below the
// browser: the route, the cron, the refill engine, the credits ledger and both
// migrations run for real against an in-process Postgres. Only Coinbase's HTTP
// API is replaced, at the fetch boundary, by a stand-in that checks each
// request's signed token and answers in the shape of the CDP v2 schemas
// (Mandate, PaymentSession) with idempotency keys honored the way CDP does.

import { createPublicKey, generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const pg = vi.hoisted(() => ({ db: null, user: null, notices: [] }));
vi.mock('../api/_lib/db.js', async (importOriginal) => ({
	...(await importOriginal()),
	sql: async (strings, ...values) => {
		const text = strings.reduce((out, part, i) => out + (i ? `$${i}` : '') + part, '');
		return (await pg.db.query(text, values)).rows;
	},
}));
vi.mock('../api/_lib/auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	getRequestUser: async () => pg.user,
}));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: () => {} }));
vi.mock('../api/_lib/three-tier.js', () => ({ holderDiscountBps: async () => 0 }));
vi.mock('../api/_lib/notify.js', () => ({
	insertNotification: async (userId, type, payload) => {
		pg.notices.push({ userId, type, payload });
		return { id: randomUUID() };
	},
}));

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const jwk = privateKey.export({ format: 'jwk' });
const KEY_SECRET = Buffer.concat([Buffer.from(jwk.d, 'base64url'), Buffer.from(jwk.x, 'base64url')]).toString('base64');
const TARGET = 'account_7f2c9a1e-5b3d-4c8e-9f10-2a6b4d8e0c11';

/** Coinbase, as far as this integration can see it. */
const coinbase = {
	mandates: new Map(),
	sessions: new Map(),
	byKey: new Map(),
	requests: [],
	walletUsd: 1_000,
	refuseAuthorize: null,
	failReadAfterCapture: 0,
	down: false,
};

function tokenIsValid(token, method, path) {
	const [head, body, signature] = token.split('.');
	const claims = JSON.parse(Buffer.from(body, 'base64url'));
	return (
		verify(null, Buffer.from(`${head}.${body}`), createPublicKey(publicKey.export({ format: 'pem', type: 'spki' })), Buffer.from(signature, 'base64url')) &&
		claims.uris[0] === `${method} api.cdp.coinbase.com${path}`
	);
}

const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const cents = (v) => Math.round(Number(v) * 100);

function monthCapturedUsd(mandateId) {
	let total = 0;
	for (const s of coinbase.sessions.values()) {
		if (s._mandateId === mandateId && ['authorization_succeeded', 'capture_pending', 'capture_succeeded'].includes(s.status)) total += Number(s.amount);
	}
	return total;
}

function handle(method, path, body) {
	let m;
	if (method === 'POST' && path === '/platform/v2/mandates') {
		const id = `mandate_${coinbase.mandates.size + 1}`;
		const mandate = { mandateId: id, asset: body.asset, policy: body.policy, status: 'approval_pending', url: `https://payments.coinbase.com/mandates/${id}`, metadata: body.metadata, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
		coinbase.mandates.set(id, mandate);
		return answer(201, mandate);
	}
	if ((m = path.match(/^\/platform\/v2\/mandates\/([^/]+)$/)) && method === 'GET') {
		const mandate = coinbase.mandates.get(m[1]);
		return mandate ? answer(200, mandate) : answer(404, { errorType: 'not_found', errorMessage: 'no such mandate' });
	}
	if ((m = path.match(/^\/platform\/v2\/mandates\/([^/]+)\/cancel$/)) && method === 'POST') {
		const mandate = coinbase.mandates.get(m[1]);
		if (!mandate) return answer(404, { errorType: 'not_found' });
		mandate.status = 'canceled';
		return answer(200, mandate);
	}
	if (method === 'POST' && path === '/platform/v2/payment-sessions') {
		const id = `ps_${coinbase.sessions.size + 1}`;
		const session = { paymentSessionId: id, amount: body.amount, asset: body.asset, target: body.target, autoCapture: body.autoCapture, status: 'created', externalReferenceId: body.externalReferenceId, authorizations: [], captures: [], balances: {} };
		coinbase.sessions.set(id, session);
		return answer(201, session);
	}
	if ((m = path.match(/^\/platform\/v2\/payment-sessions\/([^/]+)$/)) && method === 'GET') {
		const session = coinbase.sessions.get(m[1]);
		if (!session) return answer(404, { errorType: 'not_found' });
		if (session.status === 'capture_succeeded' && coinbase.failReadAfterCapture > 0) {
			coinbase.failReadAfterCapture -= 1;
			return answer(503, { errorType: 'service_unavailable' });
		}
		const { _mandateId, ...out } = session;
		return answer(200, out);
	}
	if ((m = path.match(/^\/platform\/v2\/payment-sessions\/([^/]+)\/authorizations\/mandate$/)) && method === 'POST') {
		const session = coinbase.sessions.get(m[1]);
		const mandate = coinbase.mandates.get(body.mandateId);
		if (coinbase.refuseAuthorize) return answer(422, { errorType: coinbase.refuseAuthorize, errorMessage: 'refused' });
		if (!mandate || mandate.status !== 'approval_succeeded') return answer(422, { errorType: 'mandate_not_active' });
		if (cents(session.amount) > cents(mandate.policy.maxPerAuthorization)) return answer(422, { errorType: 'mandate_policy_violated' });
		if (cents(monthCapturedUsd(mandate.mandateId) + Number(session.amount)) > cents(mandate.policy.maxPerPeriod.amount)) return answer(422, { errorType: 'mandate_policy_violated' });
		if (Number(session.amount) > coinbase.walletUsd) {
			session.status = 'authorization_failed';
			session.authorizations.push({ status: 'failed', amount: session.amount, error: { code: 'insufficient_balance', message: 'Not enough USDC in the approving wallet.' } });
			return answer(200, session.authorizations.at(-1));
		}
		session.status = 'authorization_succeeded';
		session._mandateId = mandate.mandateId;
		session.balances = { capturable: session.amount, captured: '0' };
		session.authorizations.push({ status: 'succeeded', amount: session.amount });
		return answer(200, session.authorizations.at(-1));
	}
	if ((m = path.match(/^\/platform\/v2\/payment-sessions\/([^/]+)\/captures$/)) && method === 'POST') {
		const session = coinbase.sessions.get(m[1]);
		if (session.status !== 'authorization_succeeded') return answer(409, { errorType: 'invalid_state' });
		session.status = 'capture_succeeded';
		session.balances = { capturable: '0', captured: body.amount };
		session.captures.push({ status: 'succeeded', amount: body.amount, finalCapture: body.finalCapture });
		coinbase.walletUsd -= Number(body.amount);
		return answer(201, session.captures.at(-1));
	}
	return answer(404, { errorType: 'not_found', errorMessage: `${method} ${path}` });
}

async function coinbaseFetch(url, init) {
	const { host, pathname } = new URL(url);
	expect(host).toBe('api.cdp.coinbase.com');
	if (coinbase.down) throw new TypeError('fetch failed');
	const body = init.body ? JSON.parse(init.body) : undefined;
	coinbase.requests.push({ method: init.method, pathname, key: init.headers['x-idempotency-key'], body });
	if (!tokenIsValid(init.headers.authorization.slice(7), init.method, pathname)) return answer(401, { errorType: 'unauthorized' });
	// CDP replays the first answer to a repeated idempotency key.
	const key = init.headers['x-idempotency-key'];
	if (key && coinbase.byKey.has(`${init.method} ${pathname} ${key}`)) {
		const prior = coinbase.byKey.get(`${init.method} ${pathname} ${key}`);
		return answer(prior.status, prior.body);
	}
	const res = handle(init.method, pathname, body);
	if (key) coinbase.byKey.set(`${init.method} ${pathname} ${key}`, { status: res.status, body: await res.clone().json() });
	return res;
}

async function call(handler, { method = 'GET', url, body, headers = {} }) {
	const raw = body === undefined ? null : JSON.stringify(body);
	const req = Object.assign(Readable.from(raw === null ? [] : [Buffer.from(raw)]), {
		method,
		url,
		headers: { host: 'three.ws', ...(raw === null ? {} : { 'content-type': 'application/json' }), ...headers },
		socket: { remoteAddress: '203.0.113.9' },
	});
	const res = {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		headers: {},
		setHeader(k, v) {
			this.headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[k.toLowerCase()];
		},
		removeHeader() {},
		on() {},
		once() {},
		end(chunk) {
			this.text = chunk ? String(chunk) : '';
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
	await handler(req, res);
	return { status: res.statusCode, body: res.text ? JSON.parse(res.text) : null };
}

let USER;
let route;
let cron;
let lib;
let credits;
const setup = (settings) => call(route, { method: 'POST', url: '/api/credits/autorefill', body: settings });
const status = () => call(route, { url: '/api/credits/autorefill' });
const balance = async (user = USER) => Number((await pg.db.query('select balance_usd from credit_accounts where user_id = $1', [user])).rows[0]?.balance_usd ?? 0);
const charges = async (user = USER) => (await pg.db.query('select * from credit_autorefill_charges where user_id = $1 order by created_at', [user])).rows;
const approve = (id) => Object.assign(coinbase.mandates.get(id), { status: 'approval_succeeded' });
const flush = () => new Promise((r) => setTimeout(r, 50));

async function fund(amount, user = USER) {
	await credits.creditAccount({ userId: user, amountUsd: amount, kind: 'grant', idempotencyKey: `grant:${randomUUID()}` });
}
async function spend(amount, user = USER) {
	const out = await credits.debitCredits({ userId: user, amountUsd: amount, action: 'test.spend', idempotencyKey: `spend:${randomUUID()}` });
	await flush();
	return out;
}
async function activeSetup(settings = { threshold_usd: 5, refill_usd: 20, monthly_cap_usd: 100 }) {
	const res = await setup(settings);
	expect(res.status).toBe(201);
	approve([...coinbase.mandates.keys()].at(-1));
	const synced = await status();
	expect(synced.body.autorefill.status).toBe('active');
	return synced.body.autorefill;
}

beforeAll(async () => {
	pg.db = new PGlite();
	await pg.db.exec('create table users (id uuid primary key)');
	for (const file of ['20260621200000_credits.sql', '20261218150000_credit_autorefill.sql']) {
		await pg.db.exec(readFileSync(new URL(`../api/_lib/migrations/${file}`, import.meta.url), 'utf8'));
	}
	route = (await import('../api/credits/autorefill.js')).default;
	cron = (await import('../api/cron/credit-autorefill.js')).default;
	lib = await import('../api/_lib/credit-autorefill.js');
	credits = await import('../api/_lib/credits.js');
});
afterAll(() => pg.db.close());

beforeEach(async () => {
	vi.stubGlobal('fetch', coinbaseFetch);
	vi.stubEnv('NODE_ENV', 'test');
	vi.stubEnv('CSRF_DISABLED', '1');
	vi.stubEnv('CDP_API_KEY_ID', 'cdp-key-for-tests');
	vi.stubEnv('CDP_API_KEY_SECRET', KEY_SECRET);
	vi.stubEnv('CDP_API_HOST', '');
	vi.stubEnv('COINBASE_MANDATES_ENABLED', 'true');
	vi.stubEnv('COINBASE_MANDATES_TARGET_ACCOUNT_ID', TARGET);
	vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
	vi.spyOn(console, 'error').mockImplementation(() => {});
	Object.assign(coinbase, { walletUsd: 1_000, refuseAuthorize: null, failReadAfterCapture: 0, down: false });
	coinbase.mandates.clear();
	coinbase.sessions.clear();
	coinbase.byKey.clear();
	coinbase.requests.length = 0;
	pg.notices.length = 0;
	USER = randomUUID();
	pg.user = { id: USER, source: 'session' };
	await pg.db.query('insert into users values ($1)', [USER]);
	await pg.db.exec('delete from credit_autorefill_charges; delete from credit_autorefill; delete from credit_ledger; delete from credit_accounts');
});

describe('off until configured', () => {
	it('answers 503 mandates_not_configured on the route and the cron, and charges nothing', async () => {
		vi.stubEnv('COINBASE_MANDATES_ENABLED', '');
		expect(await status()).toMatchObject({ status: 503, body: { error: 'mandates_not_configured' } });
		expect((await setup({ threshold_usd: 5, refill_usd: 20, monthly_cap_usd: 100 })).status).toBe(503);
		expect(lib.autorefillOptions()).toBeNull();
		const res = await call(cron, { url: '/api/cron/credit-autorefill', headers: { authorization: 'Bearer cron-secret-for-tests' } });
		expect(res).toMatchObject({ status: 503, body: { error: 'mandates_not_configured' } });
		expect(coinbase.requests).toHaveLength(0);
	});

	it('also stays off with the flag on but no receiving account', async () => {
		vi.stubEnv('COINBASE_MANDATES_TARGET_ACCOUNT_ID', '');
		expect((await status()).status).toBe(503);
	});
});

describe('setting it up', () => {
	it('asks Coinbase for a mandate with the person caps and returns the approval page', async () => {
		const res = await setup({ threshold_usd: 5, refill_usd: 20, monthly_cap_usd: 100 });
		expect(res.status).toBe(201);
		expect(res.body.autorefill).toMatchObject({ status: 'pending_approval', threshold_usd: 5, refill_usd: 20, monthly_cap_usd: 100 });
		expect(res.body.autorefill.approval_url).toMatch(/^https:\/\/payments\.coinbase\.com\/mandates\//);
		const created = coinbase.requests.find((r) => r.pathname === '/platform/v2/mandates');
		expect(created.body).toMatchObject({
			asset: 'usdc',
			policy: { maxPerAuthorization: '20.00', maxPerPeriod: { amount: '100.00', period: 'month' } },
			customerDisplay: { merchantName: 'three.ws' },
		});
		expect(created.key).toMatch(/^autorefill:mandate:/);
		expect(created.body.approvalRedirect.successUrl).toMatch(/\/credits\?autorefill=/);
	});

	it('turns active once Coinbase reports the approval, and only then', async () => {
		await setup({ threshold_usd: 5, refill_usd: 20, monthly_cap_usd: 100 });
		expect((await status()).body.autorefill.status).toBe('pending_approval');
		approve('mandate_1');
		const after = await status();
		expect(after.body.autorefill.status).toBe('active');
		expect(after.body.autorefill.approval_url).toBeNull();
	});

	it('rejects settings outside the limits', async () => {
		expect((await setup({ threshold_usd: 5, refill_usd: 2, monthly_cap_usd: 100 })).body.error).toBe('bad_amount');
		expect((await setup({ threshold_usd: 5, refill_usd: 50, monthly_cap_usd: 20 })).body.error).toBe('bad_amount');
		expect((await setup({ threshold_usd: 'lots', refill_usd: 20, monthly_cap_usd: 100 })).body.error).toBe('bad_amount');
		expect(coinbase.mandates.size).toBe(0);
	});

	it('keeps the approved mandate when only the threshold changes, and asks again when a cap changes', async () => {
		await activeSetup();
		const same = await setup({ threshold_usd: 8, refill_usd: 20, monthly_cap_usd: 100 });
		expect(same.body.autorefill).toMatchObject({ status: 'active', threshold_usd: 8 });
		expect(coinbase.mandates.size).toBe(1);
		const raised = await setup({ threshold_usd: 8, refill_usd: 40, monthly_cap_usd: 200 });
		expect(raised.body.autorefill.status).toBe('pending_approval');
		expect(coinbase.mandates.size).toBe(2);
		expect(coinbase.mandates.get('mandate_1').status).toBe('canceled');
	});

	it('refuses an API key without the wallet scope', async () => {
		pg.user = { id: USER, source: 'bearer', scope: 'avatars:read' };
		expect((await status())).toMatchObject({ status: 403, body: { error: 'insufficient_scope' } });
	});
});

describe('refilling', () => {
	it('queues a refill when a debit crosses the threshold and credits it after Coinbase reports the capture', async () => {
		await activeSetup();
		await fund(10);
		await spend(4);
		let [row] = (await pg.db.query('select refill_requested_at from credit_autorefill where user_id = $1', [USER])).rows;
		expect(row.refill_requested_at).toBeNull();
		await spend(2);
		[row] = (await pg.db.query('select refill_requested_at from credit_autorefill where user_id = $1', [USER])).rows;
		expect(row.refill_requested_at).not.toBeNull();

		const out = await lib.runAutorefill();
		expect(out).toMatchObject({ started: 1, credited: 1, declined: 0, errors: 0 });
		expect(await balance()).toBe(24);
		const [charge] = await charges();
		expect(charge).toMatchObject({ status: 'credited', amount_usd: '20.00' });
		const ledger = (await pg.db.query("select * from credit_ledger where ref_type = 'deposit_coinbase_mandate'")).rows;
		expect(ledger).toHaveLength(1);
		expect(ledger[0]).toMatchObject({ kind: 'deposit', ref_id: charge.payment_session_id, idempotency_key: `deposit:coinbase-mandate:${charge.payment_session_id}` });
		const session = coinbase.sessions.get(charge.payment_session_id);
		expect(session).toMatchObject({ amount: '20.00', asset: 'usdc', target: { accountId: TARGET, asset: 'usdc' }, autoCapture: false, externalReferenceId: charge.id });
		const steps = coinbase.requests.filter((r) => r.method === 'POST').map((r) => r.pathname.replace(/ps_\d+/, ':id'));
		expect(steps).toEqual([
			'/platform/v2/mandates',
			'/platform/v2/payment-sessions',
			'/platform/v2/payment-sessions/:id/authorizations/mandate',
			'/platform/v2/payment-sessions/:id/captures',
		]);
		expect(pg.notices).toEqual([expect.objectContaining({ type: 'credits_autorefill', payload: expect.objectContaining({ outcome: 'refilled', amount_usd: 20 }) })]);
		const [after] = (await pg.db.query('select refill_requested_at from credit_autorefill where user_id = $1', [USER])).rows;
		expect(after.refill_requested_at).toBeNull();
		expect((await lib.runAutorefill()).started).toBe(0);
	});

	it('the sweep finds a low balance even without a queued debit', async () => {
		await activeSetup({ threshold_usd: 5, refill_usd: 10, monthly_cap_usd: 50 });
		await fund(1);
		expect((await lib.runAutorefill()).credited).toBe(1);
		expect(await balance()).toBe(11);
	});

	it('does nothing for a pending approval', async () => {
		await setup({ threshold_usd: 5, refill_usd: 20, monthly_cap_usd: 100 });
		await fund(1);
		expect((await lib.runAutorefill()).started).toBe(0);
		expect(coinbase.sessions.size).toBe(0);
	});

	it('credits exactly once when passes overlap and debits race', async () => {
		await activeSetup();
		await fund(10);
		await Promise.all([spend(3), spend(3), spend(3)]);
		const runs = await Promise.all([lib.runAutorefill(), lib.runAutorefill(), lib.runAutorefill()]);
		expect(runs.reduce((n, r) => n + r.credited, 0)).toBe(1);
		expect(await charges()).toHaveLength(1);
		expect(coinbase.sessions.size).toBe(1);
		expect(await balance()).toBe(21);
	});

	it('picks a charge up where it stopped and still credits once', async () => {
		await activeSetup();
		await fund(1);
		// Coinbase captures, then its read of the session fails: the charge waits.
		coinbase.failReadAfterCapture = 1;
		const first = await lib.runAutorefill();
		expect(first.credited).toBe(0);
		expect((await charges())[0].status).toBe('authorized');
		expect(await balance()).toBe(1);
		const second = await lib.runAutorefill();
		expect(second).toMatchObject({ advanced: 1, credited: 1 });
		expect(await balance()).toBe(21);
		// A replay of the same charge changes nothing.
		const [charge] = await charges();
		await lib.advanceCharge(charge);
		await credits.creditAccount({ userId: USER, amountUsd: 20, kind: 'deposit', idempotencyKey: `deposit:coinbase-mandate:${charge.payment_session_id}` });
		expect(await balance()).toBe(21);
		expect(coinbase.requests.filter((r) => r.pathname.endsWith('/captures'))).toHaveLength(1);
	});

	it('leaves the charge for the next pass when Coinbase is unreachable', async () => {
		await activeSetup();
		await fund(1);
		coinbase.down = true;
		const out = await lib.runAutorefill();
		expect(out.credited).toBe(0);
		coinbase.down = false;
		expect((await lib.runAutorefill()).credited).toBe(1);
		expect(await balance()).toBe(21);
	});
});

describe('caps', () => {
	it('stops at the monthly limit and says so, without asking Coinbase', async () => {
		await activeSetup({ threshold_usd: 5, refill_usd: 20, monthly_cap_usd: 40 });
		await fund(1);
		expect((await lib.runAutorefill()).credited).toBe(1);
		await spend(20);
		expect((await lib.runAutorefill()).credited).toBe(1);
		await spend(20);
		const sessionsBefore = coinbase.sessions.size;
		const third = await lib.runAutorefill();
		expect(third).toMatchObject({ started: 0, credited: 0, skipped: { monthly_cap: 1 } });
		expect(coinbase.sessions.size).toBe(sessionsBefore);
		const res = await status();
		expect(res.body.autorefill.last_error).toMatch(/limit is reached/);
		expect(res.body.autorefill.charges).toHaveLength(2);
	});
});

describe('declines', () => {
	it('pauses on a refusal, tells the person once and never retries on its own', async () => {
		await activeSetup();
		await fund(1);
		coinbase.refuseAuthorize = 'mandate_policy_violated';
		const out = await lib.runAutorefill();
		expect(out).toMatchObject({ declined: 1, credited: 0 });
		const res = await status();
		expect(res.body.autorefill).toMatchObject({ status: 'paused' });
		expect(res.body.autorefill.last_error).toMatch(/mandate_policy_violated/);
		expect(res.body.autorefill.charges[0]).toMatchObject({ status: 'declined' });
		expect(pg.notices.filter((n) => n.payload.outcome === 'declined')).toHaveLength(1);
		const sessions = coinbase.sessions.size;
		await lib.runAutorefill();
		await lib.runAutorefill();
		expect(coinbase.sessions.size).toBe(sessions);
		expect(pg.notices.filter((n) => n.payload.outcome === 'declined')).toHaveLength(1);
		expect(await balance()).toBe(1);

		// Fixed in the wallet: the person turns refills back on.
		coinbase.refuseAuthorize = null;
		const resumed = await call(route, { method: 'POST', url: '/api/credits/autorefill', body: { action: 'resume' } });
		expect(resumed.body.autorefill).toMatchObject({ status: 'active', last_error: null });
		expect((await lib.runAutorefill()).credited).toBe(1);
		expect(await balance()).toBe(21);
	});

	it('treats an authorization Coinbase marks failed as a decline with its reason', async () => {
		await activeSetup();
		await fund(1);
		coinbase.walletUsd = 5;
		expect((await lib.runAutorefill()).declined).toBe(1);
		expect((await status()).body.autorefill.last_error).toBe('Not enough USDC in the approving wallet.');
	});

	it('cancels at Coinbase when the person revoked the approval there', async () => {
		await activeSetup();
		coinbase.mandates.get('mandate_1').status = 'revocation_succeeded';
		await fund(1);
		coinbase.refuseAuthorize = 'mandate_not_active';
		await lib.runAutorefill();
		const resumed = await call(route, { method: 'POST', url: '/api/credits/autorefill', body: { action: 'resume' } });
		expect(resumed.body.autorefill.status).toBe('canceled');
	});
});

describe('canceling', () => {
	it('cancels the mandate at Coinbase and stops refills', async () => {
		await activeSetup();
		const res = await call(route, { method: 'DELETE', url: '/api/credits/autorefill' });
		expect(res.body.autorefill.status).toBe('canceled');
		expect(coinbase.mandates.get('mandate_1').status).toBe('canceled');
		expect(coinbase.requests.find((r) => r.pathname.endsWith('/cancel')).key).toBe('autorefill:cancel:mandate_1');
		await fund(1);
		await spend(0.5);
		expect((await lib.runAutorefill()).started).toBe(0);
		expect(coinbase.sessions.size).toBe(0);
	});

	it('the cron route runs a pass when authorized', async () => {
		await activeSetup();
		await fund(1);
		expect((await call(cron, { url: '/api/cron/credit-autorefill' })).status).toBe(401);
		const res = await call(cron, { url: '/api/cron/credit-autorefill', headers: { authorization: 'Bearer cron-secret-for-tests' } });
		expect(res).toMatchObject({ status: 200, body: { credited: 1 } });
	});
});
