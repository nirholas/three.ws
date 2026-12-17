// Credit top-ups through a Coinbase Business checkout, end to end below the
// browser: the route, the webhook, the ledger and the migration run for real
// against an in-process Postgres. Only Coinbase's HTTP API is replaced, by a
// stand-in that checks the request token's signature and answers in the shape of
// their published spec.

import { createHmac, createPublicKey, generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitStatements } from './_helpers/pglite-full-schema.js';

const pg = vi.hoisted(() => ({ db: null, user: null }));
vi.mock('../api/_lib/db.js', async (importOriginal) => ({
	...(await importOriginal()),
	sql: async (strings, ...values) => {
		const text = strings.reduce((out, part, i) => out + (i ? `$${i}` : '') + part, '');
		return (await pg.db.query(text, values)).rows;
	},
}));
vi.mock('../api/_lib/auth.js', () => ({
	getSessionUser: async () => pg.user,
	authenticateBearer: async () => null,
	extractBearer: () => null,
	hasSessionCookie: () => false,
}));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: () => {} }));
vi.mock('../api/_lib/three-tier.js', () => ({ holderDiscountBps: async () => 0 }));

// A new account per test: the hourly checkout cap counts per account.
let USER;
const OTHER = '22222222-2222-4222-8222-222222222222';
const WEBHOOK_SECRET = 'webhook-secret-for-tests';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const jwk = privateKey.export({ format: 'jwk' });
const KEY_SECRET = Buffer.concat([Buffer.from(jwk.d, 'base64url'), Buffer.from(jwk.x, 'base64url')]).toString('base64');

/** Coinbase, as far as this integration can see it. */
const coinbase = { checkouts: new Map(), requests: [], down: false };

function tokenIsValid(token, method, path) {
	const [head, body, signature] = token.split('.');
	const claims = JSON.parse(Buffer.from(body, 'base64url'));
	return (
		verify(null, Buffer.from(`${head}.${body}`), createPublicKey(publicKey.export({ format: 'pem', type: 'spki' })), Buffer.from(signature, 'base64url')) &&
		claims.uris[0] === `${method} business.coinbase.com${path}`
	);
}

async function coinbaseFetch(url, init) {
	const { host, pathname } = new URL(url);
	expect(host).toBe('business.coinbase.com');
	if (coinbase.down) throw new TypeError('fetch failed');
	coinbase.requests.push({ method: init.method, pathname, headers: init.headers, body: init.body && JSON.parse(init.body) });
	const answer = (status, body) => new Response(JSON.stringify(body), { status });
	if (!tokenIsValid(init.headers.authorization.slice(7), init.method, pathname)) {
		return answer(401, { errorType: 'unauthorized', errorMessage: 'bad token' });
	}
	if (init.method === 'POST') {
		const body = JSON.parse(init.body);
		const id = (coinbase.checkouts.size + 1).toString(16).padStart(24, '0');
		const checkout = { id, url: `https://payments.coinbase.com/payment-links/pl_${id}`, status: 'ACTIVE', network: 'base', ...body };
		coinbase.checkouts.set(id, checkout);
		return answer(201, checkout);
	}
	const checkout = coinbase.checkouts.get(pathname.split('/').pop());
	return checkout ? answer(200, checkout) : answer(404, { errorType: 'not_found', errorMessage: 'no such checkout' });
}

async function call(handler, { method = 'GET', url, body, headers = {} }) {
	const raw = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
	const req = Object.assign(Readable.from(raw === null ? [] : [Buffer.from(raw)]), {
		method,
		url,
		headers: { host: 'three.ws', ...(raw === null ? {} : { 'content-type': 'application/json' }), ...headers },
		socket: { remoteAddress: '203.0.113.7' },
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

let topups;
let webhook;
const create = (amount_usd) => call(topups, { method: 'POST', url: '/api/credits/coinbase', body: { amount_usd } });
const status = (id) => call(topups, { url: `/api/credits/coinbase?id=${id}` });
const balance = async () => Number((await pg.db.query('select balance_usd from credit_accounts where user_id = $1', [USER])).rows[0]?.balance_usd ?? 0);
const ledger = async () => (await pg.db.query('select * from credit_ledger order by created_at')).rows;

function deliver(event, { secret = WEBHOOK_SECRET, at = Date.now() } = {}) {
	const body = JSON.stringify(event);
	const t = Math.floor(at / 1000);
	const names = 'content-type x-event-id';
	const headers = { 'content-type': 'application/json', 'x-event-id': 'evt_1' };
	const v1 = createHmac('sha256', secret).update(`${t}.${names}.application/json.evt_1.${body}`).digest('hex');
	return call(webhook, {
		method: 'POST',
		url: '/api/webhooks/coinbase',
		body,
		headers: { ...headers, 'x-webhook-signature': `t=${t},h=${names},v1=${v1}` },
	});
}

const lastCheckout = () => [...coinbase.checkouts.values()].at(-1);
const pay = (checkout, extra = {}) => Object.assign(checkout, { status: 'COMPLETED', transactionHash: '0xabc', ...extra });

beforeAll(async () => {
	pg.db = new PGlite();
	await pg.db.exec('create table users (id uuid primary key)');
	for (const file of ['20260621200000_credits.sql', '20261216200000_coinbase_topups.sql']) {
		await pg.db.exec(readFileSync(new URL(`../api/_lib/migrations/${file}`, import.meta.url), 'utf8'));
	}
	// The later migration also touches plan and pass tables, which are not built here.
	const later = readFileSync(new URL('../api/_lib/migrations/20261217110000_coinbase_purchases.sql', import.meta.url), 'utf8');
	for (const stmt of splitStatements(later)) if (stmt.includes('coinbase_topups')) await pg.db.exec(stmt);
	await pg.db.query('insert into users values ($1)', [OTHER]);
	topups = (await import('../api/credits/coinbase.js')).default;
	webhook = (await import('../api/webhooks/coinbase.js')).default;
});
afterAll(() => pg.db.close());

beforeEach(async () => {
	vi.stubGlobal('fetch', coinbaseFetch);
	vi.stubEnv('NODE_ENV', 'test');
	vi.stubEnv('COINBASE_BUSINESS_API_KEY_ID', 'key-for-tests');
	vi.stubEnv('COINBASE_BUSINESS_API_KEY_SECRET', KEY_SECRET);
	vi.stubEnv('COINBASE_BUSINESS_WEBHOOK_SECRET', WEBHOOK_SECRET);
	vi.stubEnv('COINBASE_BUSINESS_MODE', 'live');
	vi.spyOn(console, 'error').mockImplementation(() => {});
	coinbase.checkouts.clear();
	coinbase.requests.length = 0;
	coinbase.down = false;
	USER = randomUUID();
	pg.user = { id: USER };
	await pg.db.query('insert into users values ($1)', [USER]);
	await pg.db.exec('delete from coinbase_topups; delete from credit_ledger; delete from credit_accounts');
});

describe('creating a checkout', () => {
	it('sends Coinbase the exact amount and no account details, and returns its page', async () => {
		const { status: code, body } = await create('25.50');
		expect(code).toBe(201);
		expect(body.topup).toMatchObject({ amount_usd: 25.5, status: 'pending', url: lastCheckout().url });
		const [sent] = coinbase.requests;
		expect(sent.pathname).toBe('/api/v1/checkouts');
		expect(sent.body).toMatchObject({ amount: '25.50', currency: 'USDC', metadata: { reference: body.topup.id } });
		// Coinbase rejects an idempotency key that is not a lowercase v4 UUID.
		expect(sent.headers['x-idempotency-key']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(sent.body.successRedirectUrl).toMatch(new RegExp(`^https://.+/credits\\?topup=${body.topup.id}$`));
		expect(JSON.stringify(sent.body)).not.toContain(USER);
		expect(await balance()).toBe(0);
	});

	it.each([0, 0.5, 2000.01, -5, '1e3', '5.001', 'abc', null])('refuses the amount %s without calling Coinbase', async (amount) => {
		const { status: code, body } = await create(amount);
		expect(code).toBe(400);
		expect(body.error).toBe('bad_amount');
		expect(coinbase.requests).toHaveLength(0);
	});

	it('stops one account after 20 checkouts in an hour', async () => {
		const codes = [];
		for (let i = 0; i < 21; i += 1) codes.push((await create(1)).status);
		expect(codes).toEqual([...Array(20).fill(201), 429]);
	});

	it('closes the top-up and says so plainly when Coinbase is unreachable', async () => {
		coinbase.down = true;
		const { status: code, body } = await create(25);
		expect(code).toBe(502);
		expect(body.error_description).toBe('Coinbase did not respond. Try again in a moment.');
		expect((await pg.db.query('select status from coinbase_topups')).rows).toEqual([{ status: 'failed' }]);
	});

	it('is off without a key, and in production when the key is in sandbox mode', async () => {
		const { coinbaseTopupOptions } = await import('../api/_lib/credit-coinbase.js');
		vi.stubEnv('COINBASE_BUSINESS_MODE', 'sandbox');
		expect(coinbaseTopupOptions()).toMatchObject({ sandbox: true });
		vi.stubEnv('NODE_ENV', 'production');
		expect(coinbaseTopupOptions()).toBeNull();
		expect((await create(25)).status).toBe(503);
		vi.stubEnv('COINBASE_BUSINESS_MODE', 'live');
		expect(coinbaseTopupOptions()).toMatchObject({ sandbox: false });
		vi.stubEnv('COINBASE_BUSINESS_API_KEY_SECRET', '');
		expect(coinbaseTopupOptions()).toBeNull();
	});
});

describe('crediting', () => {
	it('adds nothing until Coinbase reports the checkout completed, then exactly once', async () => {
		const { topup } = (await create(25)).body;
		expect((await status(topup.id)).body).toMatchObject({ topup: { status: 'pending' }, balance_usd: 0 });
		lastCheckout().status = 'PROCESSING';
		expect((await status(topup.id)).body).toMatchObject({ topup: { status: 'pending' }, balance_usd: 0 });

		pay(lastCheckout());
		const event = { id: lastCheckout().id, eventType: 'checkout.payment.success' };
		const all = await Promise.all([status(topup.id), status(topup.id), deliver(event), deliver(event)]);
		expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
		expect((await status(topup.id)).body).toMatchObject({ topup: { status: 'credited', url: null }, balance_usd: 25 });
		const rows = await ledger();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ kind: 'deposit', ref_type: 'deposit_coinbase', asset: 'USDC', asset_amount: '25000000' });
	});

	it('collects a payment made after the tab was closed, on the next visit', async () => {
		await create(10);
		pay(lastCheckout());
		const { body } = await call(topups, { url: '/api/credits/coinbase' });
		expect(body).toMatchObject({ topups: [{ status: 'credited', amount_usd: 10 }], balance_usd: 10 });
		expect((await call(topups, { url: '/api/credits/coinbase' })).body.topups).toEqual([]);
	});

	it('credits a payment that lands after the checkout looked expired', async () => {
		const { topup } = (await create(10)).body;
		lastCheckout().status = 'EXPIRED';
		expect((await status(topup.id)).body.topup.status).toBe('expired');
		pay(lastCheckout());
		await deliver({ id: lastCheckout().id });
		expect(await balance()).toBe(10);
	});

	it('keeps a paid top-up marked paid when a slower, older answer says expired', async () => {
		const { topup } = (await create(10)).body;
		const { syncTopup } = await import('../api/_lib/credit-coinbase.js');
		const [stale] = (await pg.db.query('select * from coinbase_topups where id = $1', [topup.id])).rows;
		pay(lastCheckout());
		await status(topup.id);
		lastCheckout().status = 'EXPIRED';
		expect((await syncTopup(stale)).status).toBe('credited');
		expect(await balance()).toBe(10);
	});

	it('refuses to credit when the amount or currency is not what was ordered', async () => {
		const { topup } = (await create(10)).body;
		pay(lastCheckout(), { amount: '1.00' });
		expect((await status(topup.id)).status).toBe(409);
		pay(lastCheckout(), { amount: '10.00', currency: 'EUR' });
		expect((await status(topup.id)).status).toBe(409);
		expect(await balance()).toBe(0);
	});

	it("does not show one account another account's top-up", async () => {
		const { topup } = (await create(10)).body;
		pay(lastCheckout());
		pg.user = { id: OTHER };
		expect((await status(topup.id)).status).toBe(404);
		pg.user = null;
		expect((await status(topup.id)).status).toBe(401);
		expect(await balance()).toBe(0);
	});
});

describe('refunds made in Coinbase', () => {
	const refund = (id, amount, state = 'COMPLETED') => ({ id, amount, currency: 'USDC', status: state });

	it('takes back each completed refund once and ignores one still pending', async () => {
		await create(25);
		const checkout = pay(lastCheckout());
		await deliver({ id: checkout.id });
		Object.assign(checkout, { status: 'PARTIALLY_REFUNDED', refunds: [refund('r1', '10.00'), refund('r2', '5.00', 'PENDING')] });
		await deliver({ id: checkout.id });
		await deliver({ id: checkout.id });
		expect(await balance()).toBe(15);
		Object.assign(checkout, { status: 'REFUNDED', refunds: [refund('r1', '10.00'), refund('r2', '15.00')] });
		await deliver({ id: checkout.id });
		expect(await balance()).toBe(0);
		expect((await ledger()).map((r) => Number(r.amount_usd))).toEqual([25, -10, -15]);
	});

	it('stops at zero when the credits were already spent, and records the shortfall', async () => {
		await create(25);
		const checkout = pay(lastCheckout());
		await deliver({ id: checkout.id });
		await pg.db.query('update credit_accounts set balance_usd = 4 where user_id = $1', [USER]);
		Object.assign(checkout, { status: 'REFUNDED', refunds: [refund('r1', '25.00')] });
		await deliver({ id: checkout.id });
		expect(await balance()).toBe(0);
		const row = (await ledger()).at(-1);
		expect(row).toMatchObject({ kind: 'adjust', action: 'deposit.coinbase_refund' });
		expect(Number(row.amount_usd)).toBe(-4);
		expect(Number(row.meta.shortfall_usd)).toBe(21);
	});
});

describe('webhook', () => {
	it('rejects a forged, stale or unsigned delivery', async () => {
		await create(25);
		const event = { id: pay(lastCheckout()).id };
		expect((await deliver(event, { secret: 'wrong' })).status).toBe(401);
		expect((await deliver(event, { at: Date.now() - 6 * 60_000 })).status).toBe(401);
		expect((await call(webhook, { method: 'POST', url: '/api/webhooks/coinbase', body: event })).status).toBe(401);
		expect(await balance()).toBe(0);
	});

	it('never trusts the event: a signed "success" for an unpaid checkout credits nothing', async () => {
		await create(25);
		expect((await deliver({ id: lastCheckout().id, status: 'COMPLETED' })).body.outcome).toBe('synced');
		expect(await balance()).toBe(0);
	});

	it('acknowledges checkouts that are not ours, and asks for a retry when Coinbase is down', async () => {
		expect((await deliver({ id: 'f'.repeat(24) })).body.outcome).toBe('ignored');
		expect((await deliver({ id: 'not-an-id' })).body.outcome).toBe('ignored');
		await create(25);
		const { id } = pay(lastCheckout());
		coinbase.down = true;
		expect((await deliver({ id })).status).toBe(503);
		coinbase.down = false;
		expect((await deliver({ id })).status).toBe(200);
		expect(await balance()).toBe(25);
	});
});
