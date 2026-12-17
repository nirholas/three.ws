// Buying a plan, a developer plan or a data pass with credits or through a
// Coinbase checkout, what a refund undoes, and plans that end on time. Runs the
// routes against the production schema; only Coinbase's answers are replaced.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const db = vi.hoisted(() => ({ sql: null, user: null }));
vi.mock('../api/_lib/db.js', async (importOriginal) => {
	const sql = (...args) => db.sql(...args);
	sql.transaction = (queries) => db.sql.transaction(queries);
	return { ...(await importOriginal()), sql };
});
const notices = vi.hoisted(() => []);
vi.mock('../api/_lib/notify.js', () => ({ insertNotification: async (userId, type, payload) => notices.push({ userId, type, payload }) }));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: () => {} }));
vi.mock('../api/_lib/email.js', async (importOriginal) => ({ ...(await importOriginal()), sendEmail: async () => {} }));

// Coinbase's side: checkouts as their API reports them.
const checkouts = vi.hoisted(() => new Map());
vi.mock('../api/_lib/coinbase-business.js', async (importOriginal) => ({
	...(await importOriginal()),
	coinbaseBusinessConfig: () => ({ keyId: 'k', keySecret: 's', sandbox: false }),
	createCheckout: async ({ amountUsd, description }) => {
		const id = (checkouts.size + 1).toString(16).padStart(24, '0');
		const checkout = { id, description, url: `https://payments.coinbase.com/${id}`, x402_url: `https://api.cdp.coinbase.com/${id}/x402`, status: 'ACTIVE', amount: amountUsd.toFixed(2), currency: 'USDC' };
		checkouts.set(id, checkout);
		return checkout;
	},
	getCheckout: async (id) => checkouts.get(id),
}));

const { buyWithCredits, quotePurchase, undoPurchase } = await import('../api/_lib/purchases.js');
const { createTopup, getTopup, publicTopup, syncTopup } = await import('../api/_lib/credit-coinbase.js');
const { creditAccount, getCreditAccount } = await import('../api/_lib/credits.js');
const { getDevSubscription } = await import('../api/_lib/dev-plans/subscription.js');
const { livePlan, sweepPlans } = await import('../api/_lib/plan-lapse.js');

const DAY = 86_400_000;
let pg;
let userId;
const balance = async (id = userId) => (await getCreditAccount(id)).balanceUsd;
const fund = (amountUsd) => creditAccount({ userId, amountUsd, idempotencyKey: randomUUID() });
const planOf = async () => (await db.sql`select plan from users where id = ${userId}`)[0].plan;
const daysLeft = async () => {
	const [row] = await db.sql`select active_until from subscriptions where user_id = ${userId} and status = 'active'`;
	return row ? Math.round((new Date(row.active_until) - Date.now()) / DAY) : 0;
};
const buy = async (kind, id, key = randomUUID()) => {
	const purchase = await quotePurchase(userId, { kind, id });
	return { key, purchase, result: await buyWithCredits({ userId, purchase, key }) };
};
const sync = async (id) => syncTopup(await getTopup(userId, id));
const lastCheckout = () => [...checkouts.values()].at(-1);
const pay = () => Object.assign(lastCheckout(), { status: 'COMPLETED', transactionHash: '0xabc' });
const refund = (amount, status) => Object.assign(lastCheckout(), { status, refunds: [{ id: `r-${lastCheckout().id}-${amount}`, amount, currency: 'USDC', status: 'COMPLETED' }] });

beforeAll(async () => {
	({ pg } = await createFullSchemaDb());
	db.sql = createPgliteSql({ pg }).sql;
}, 300_000);
afterAll(() => pg.close());
beforeEach(async () => {
	notices.length = 0;
	[{ id: userId }] = await db.sql`insert into users (email) values (${`${randomUUID()}@example.test`}) returning id`;
});

describe('buying with credits', () => {
	it('turns credits into 30 days of a plan, once per purchase', async () => {
		await fund(60);
		const { key, purchase } = await buy('plan', 'pro');
		expect([await planOf(), await daysLeft(), await balance()]).toEqual(['pro', 30, 11]);
		await buyWithCredits({ userId, purchase, key });
		expect([await daysLeft(), await balance()]).toEqual([30, 11]);
	});

	it('adds the days to a plan that is still running', async () => {
		await fund(100);
		await buy('plan', 'pro');
		await buy('plan', 'pro');
		expect([await daysLeft(), await balance()]).toEqual([60, 2]);
	});

	it('changes nothing without enough credits, and the same purchase cannot be revived later', async () => {
		await fund(10);
		const purchase = await quotePurchase(userId, { kind: 'plan', id: 'pro' });
		const key = randomUUID();
		await expect(buyWithCredits({ userId, purchase, key })).rejects.toMatchObject({ code: 'insufficient_credits' });
		expect([await planOf(), await balance()]).toEqual(['free', 10]);
		await fund(100);
		await expect(buyWithCredits({ userId, purchase, key })).rejects.toMatchObject({ code: 'purchase_closed' });
	});

	it('gives the credits back when the plan cannot be granted', async () => {
		await fund(60);
		const purchase = await quotePurchase(userId, { kind: 'plan', id: 'pro' });
		const real = db.sql.transaction;
		db.sql.transaction = async () => { throw new Error('connection lost'); };
		await expect(buyWithCredits({ userId, purchase, key: randomUUID() })).rejects.toThrow('connection lost');
		db.sql.transaction = real;
		expect([await planOf(), await balance()]).toEqual(['free', 60]);
	});

	it('buys a developer plan once, however often it is run', async () => {
		await fund(50);
		const { key, purchase } = await buy('dev_plan', 'builder');
		await buyWithCredits({ userId, purchase, key });
		expect((await getDevSubscription(userId, { fresh: true })).planId).toBe('builder');
		expect(await balance()).toBe(21);
	});

	it('buys a data pass for an account without a wallet, and returns its key once', async () => {
		await fund(50);
		const { key, purchase, result } = await buy('pass', 'developer');
		expect(result.apiKey).toMatch(/^x402_live_/);
		expect((await buyWithCredits({ userId, purchase, key })).apiKey).toBeNull();
		const passes = await db.sql`select * from premium_passes where user_id = ${userId}`;
		expect(passes).toHaveLength(1);
		expect(passes[0]).toMatchObject({ asset: 'credits', plan: 'developer' });
		expect(await balance()).toBeCloseTo(30.01, 6);
	});

	it('refuses things that are not for sale', async () => {
		await expect(quotePurchase(userId, { kind: 'plan', id: 'free' })).rejects.toMatchObject({ status: 400 });
		await expect(quotePurchase(userId, { kind: 'constructor', id: 'pro' })).rejects.toMatchObject({ status: 400 });
	});
});

describe('buying through Coinbase', () => {
	it('starts the plan when the payment is confirmed, not before, and once', async () => {
		const topup = await createTopup({ userId, buy: { kind: 'plan', id: 'pro' } });
		expect(topup).toMatchObject({ amount_usd: 49, purchase: { label: 'Pro, 30 days', status: 'pending' } });
		expect(topup.x402_url).toMatch(/x402$/);
		await sync(topup.id);
		expect(await planOf()).toBe('free');
		pay();
		await Promise.all([sync(topup.id), sync(topup.id)]);
		const done = publicTopup(await sync(topup.id));
		expect(done).toMatchObject({ status: 'credited', url: null, x402_url: null, purchase: { status: 'done' } });
		expect([await planOf(), await daysLeft(), await balance()]).toEqual(['pro', 30, 0]);
	});

	it('leaves the buyer with credits and a reason when the purchase is refused', async () => {
		const topup = await createTopup({ userId, buy: { kind: 'dev_plan', id: 'builder' } });
		// They bought a higher plan elsewhere while this checkout was open.
		await fund(500);
		await buy('dev_plan', 'scale');
		pay();
		const row = publicTopup(await sync(topup.id));
		expect(row).toMatchObject({ status: 'credited', purchase: { status: 'failed', error: expect.stringContaining('downgrade') } });
		expect(await balance()).toBe(500 - 199 + 29);
	});

	it('finishes the purchase later when the database fails halfway', async () => {
		const topup = await createTopup({ userId, buy: { kind: 'pass', id: 'developer' } });
		pay();
		const real = db.sql;
		db.sql = Object.assign((strings, ...v) => {
			if (String(strings).includes('insert into premium_passes')) throw new Error('connection lost');
			return real(strings, ...v);
		}, { transaction: real.transaction });
		await expect(sync(topup.id)).rejects.toThrow('connection lost');
		db.sql = real;
		expect((await getTopup(userId, topup.id)).status).toBe('pending');
	});

	it('never stores the API key of a data pass', async () => {
		const topup = await createTopup({ userId, buy: { kind: 'pass', id: 'developer' } });
		pay();
		const row = await sync(topup.id);
		expect(row.purchase_status).toBe('done');
		expect(JSON.stringify(row)).not.toContain('x402_live_');
	});

	it('charges the $1 minimum for a cheaper upgrade and keeps the rest as credits', async () => {
		await fund(29);
		await buy('dev_plan', 'builder');
		await db.sql`update dev_plan_subscriptions set period_start = now() - interval '30 days', period_end = now() + interval '2 minutes' where user_id = ${userId}`;
		const { invalidateDevSubscription } = await import('../api/_lib/dev-plans/subscription.js');
		invalidateDevSubscription(userId);
		const topup = await createTopup({ userId, buy: { kind: 'dev_plan', id: 'scale' } });
		expect(topup.amount_usd).toBe(1);
		pay();
		await sync(topup.id);
		expect((await getDevSubscription(userId, { fresh: true })).planId).toBe('scale');
		expect(await balance()).toBeGreaterThan(0.9);
	});
});

describe('refunds made in Coinbase', () => {
	it('ends the plan on a full refund and leaves other credits alone', async () => {
		await fund(20);
		const topup = await createTopup({ userId, buy: { kind: 'plan', id: 'pro' } });
		pay();
		await sync(topup.id);
		refund('49.00', 'REFUNDED');
		await sync(topup.id);
		await sync(topup.id);
		expect([await planOf(), await daysLeft(), await balance()]).toEqual(['free', 0, 20]);
	});

	it('keeps the plan on a partial refund, without touching other credits', async () => {
		await fund(20);
		const topup = await createTopup({ userId, buy: { kind: 'plan', id: 'pro' } });
		pay();
		await sync(topup.id);
		refund('10.00', 'PARTIALLY_REFUNDED');
		await sync(topup.id);
		expect([await planOf(), await daysLeft(), await balance()]).toEqual(['pro', 30, 20]);
	});

	it('takes back only the refunded purchase, not time paid for separately', async () => {
		await fund(49);
		await buy('plan', 'pro');
		const topup = await createTopup({ userId, buy: { kind: 'plan', id: 'pro' } });
		pay();
		await sync(topup.id);
		expect(await daysLeft()).toBe(60);
		refund('49.00', 'REFUNDED');
		await sync(topup.id);
		expect([await planOf(), await daysLeft()]).toEqual(['pro', 30]);
	});

	it('does not start a purchase that was refunded first', async () => {
		const topup = await createTopup({ userId, buy: { kind: 'plan', id: 'pro' } });
		pay();
		refund('49.00', 'REFUNDED');
		await sync(topup.id);
		expect([await planOf(), await balance()]).toEqual(['free', 0]);
	});

	it('puts a developer plan back where it was and revokes a pass and its key', async () => {
		await fund(100);
		const dev = await buy('dev_plan', 'builder');
		await undoPurchase({ userId, ...dev });
		expect((await getDevSubscription(userId, { fresh: true })).planId).toBe('free');
		const pass = await buy('pass', 'developer');
		await undoPurchase({ userId, ...pass });
		const [key] = await db.sql`select revoked_at from x402_subscriptions where id = ${pass.result.keyId}`;
		expect(key.revoked_at).not.toBeNull();
		expect(await balance()).toBe(100);
	});
});

describe('plans end when their time is up', () => {
	const endAt = (ms) => db.sql`update subscriptions set active_until = ${new Date(Date.now() + ms)} where user_id = ${userId}`;

	it('returns the account to Free and says so once', async () => {
		await fund(49);
		await buy('plan', 'pro');
		notices.length = 0;
		await endAt(-1_000);
		expect(await livePlan({ id: userId, plan: 'pro' })).toBe('free');
		expect(await planOf()).toBe('free');
		expect(await livePlan({ id: userId, plan: 'free' })).toBe('free');
		expect(notices).toMatchObject([{ type: 'plan_ended', payload: { plan: 'pro' } }]);
	});

	it('reminds once, three days before', async () => {
		await fund(49);
		await buy('plan', 'pro');
		notices.length = 0;
		await endAt(2 * DAY);
		expect(await livePlan({ id: userId, plan: 'pro' })).toBe('pro');
		await sweepPlans();
		expect(notices.filter((n) => n.userId === userId)).toMatchObject([{ type: 'plan_ending' }]);
	});

	it('leaves a plan that was granted another way', async () => {
		await fund(49);
		await buy('plan', 'pro');
		await db.sql`update users set plan = 'enterprise' where id = ${userId}`;
		await endAt(-1_000);
		expect(await livePlan({ id: userId, plan: 'enterprise' })).toBe('enterprise');
		expect(await planOf()).toBe('enterprise');
	});

	it('never takes a plan away because a lookup failed', async () => {
		const real = db.sql;
		db.sql = () => { throw new Error('connection lost'); };
		expect(await livePlan({ id: randomUUID(), plan: 'team' })).toBe('team');
		db.sql = real;
	});

	it('is ended by the cron for people who never come back', async () => {
		await fund(49);
		await buy('plan', 'pro');
		await endAt(-1_000);
		expect((await sweepPlans()).ended).toBeGreaterThan(0);
		expect(await planOf()).toBe('free');
	});
});
