// Paid plans are one-time 30-day passes. Buying the same plan again while time
// is left must add a period to the time left, not throw the remaining days away
// by resetting active_until to now + 30. Switching to a different plan starts a
// fresh period from the purchase. Runs the real grant upsert on the production
// schema (PGlite) so the partial unique index and ON CONFLICT behave as in prod.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { grantPlanQuery } from '../api/payments/_grant.js';
import { PLANS } from '../api/payments/_config.js';

const DAY = 86400 * 1000;
let sql;
let userId;

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	({ sql } = createPgliteSql({ pg }));
}, 120_000);

beforeEach(async () => {
	[{ id: userId }] = await sql`insert into users (email) values (${`buyer-${Date.now()}-${Math.random()}@example.test`}) returning id`;
});

// The confirm handlers' transaction: claim the intent, then grant. Returns the grant's rows.
const claimQuery = (intentId, tx) =>
	sql`update plan_payment_intents set status='confirmed', tx_hash=${tx}, confirmed_at=now() where id=${intentId} and status in ('pending', 'expired') returning id`;

async function newIntent(plan) {
	const [{ id }] = await sql`insert into plan_payment_intents (user_id, plan, chain_type, amount_usdc, recipient, nonce, expires_at)
		values (${userId}, ${plan}, 'solana', ${PLANS[plan].price_usd}, 'recipient', ${`n-${Math.random()}`}, now() + interval '15 minutes') returning id`;
	return id;
}

async function confirm(intentId, plan, label) {
	const tx = `${label}-${userId}`; // tx hashes are unique across all intents
	const [claimed, granted] = await sql.transaction([
		claimQuery(intentId, tx),
		grantPlanQuery(sql, { intentId, userId, plan, chainType: 'solana', tokenAddress: 'mint', txHash: tx, amountUsd: PLANS[plan].price_usd }),
	]);
	return { claimed, granted };
}

const grant = async (plan, tx) => [(await confirm(await newIntent(plan), plan, tx)).granted];

async function setActiveUntil(msFromNow) {
	await sql`update subscriptions set active_until = ${new Date(Date.now() + msFromNow)} where user_id = ${userId} and status = 'active'`;
}

const daysFromNow = (ts) => (new Date(ts).getTime() - Date.now()) / DAY;

describe('plan grant', () => {
	it('opens a 30-day pass on the first purchase', async () => {
		const [[row]] = await grant('pro', 'tx1');
		expect(daysFromNow(row.active_until)).toBeCloseTo(PLANS.pro.duration_days, 1);
	});

	it('adds 30 days to the time left when the same plan is bought again', async () => {
		await grant('pro', 'tx1');
		await setActiveUntil(20 * DAY);
		const [[row]] = await grant('pro', 'tx2');
		expect(daysFromNow(row.active_until)).toBeCloseTo(20 + PLANS.pro.duration_days, 1);
		const subs = await sql`select plan, tx_hash from subscriptions where user_id = ${userId} and status = 'active'`;
		expect(subs).toEqual([{ plan: 'pro', tx_hash: `tx2-${userId}` }]);
	});

	it('starts a fresh period when the same plan is bought after it lapsed', async () => {
		await grant('pro', 'tx1');
		await setActiveUntil(-5 * DAY);
		const [[row]] = await grant('pro', 'tx2');
		expect(daysFromNow(row.active_until)).toBeCloseTo(PLANS.pro.duration_days, 1);
	});

	it('switches to a different plan for 30 days from the purchase', async () => {
		await grant('pro', 'tx1');
		await setActiveUntil(20 * DAY);
		const [[row]] = await grant('team', 'tx2');
		expect(daysFromNow(row.active_until)).toBeCloseTo(PLANS.team.duration_days, 1);
		const [sub] = await sql`select plan from subscriptions where user_id = ${userId} and status = 'active'`;
		expect(sub.plan).toBe('team');
	});
});

describe('a confirm that did not claim the intent', () => {
	it('grants nothing, so a concurrent duplicate confirm cannot add a second period', async () => {
		const intentId = await newIntent('pro');
		const first = await confirm(intentId, 'pro', 'tx1');
		expect(first.claimed).toHaveLength(1);
		const [{ active_until: before }] = await sql`select active_until from subscriptions where user_id = ${userId} and status = 'active'`;

		// The race loser: its claim matches no row because the winner already confirmed.
		const second = await confirm(intentId, 'pro', 'tx1');
		expect(second.claimed).toHaveLength(0);
		expect(second.granted).toHaveLength(0);
		const [{ active_until: after }] = await sql`select active_until from subscriptions where user_id = ${userId} and status = 'active'`;
		expect(new Date(after).getTime()).toBe(new Date(before).getTime());
	});
});

describe('both checkout rails use the shared grant', () => {
	for (const rail of ['solana', 'evm']) {
		it(`api/payments/${rail} grants through grantPlanQuery and reports its active_until`, () => {
			const src = readFileSync(new URL(`../api/payments/${rail}/[action].js`, import.meta.url), 'utf8');
			expect(src).toMatch(/grantPlanQuery\(sql, \{ intentId: intent_id,/);
			expect(src).not.toMatch(/insert into subscriptions/);
			expect(src).toMatch(/active_until: new Date\(granted\[0\]\.active_until\)/);
		});
	}
});
