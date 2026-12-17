// End a paid plan when its time is up. Plans are one-time payments for 30 days
// (/pricing): nothing renews, so the plan has to stop by itself, and the person
// has to hear about it in time to buy it again.
//
// It runs when someone on a paid plan shows up, because production has no
// scheduler (docs/ops/oracle-production.md). The expire-plans cron covers
// accounts that stay away.

import { sql } from './db.js';
import { createCache } from './mem-cache.js';
import { insertNotification } from './notify.js';

const REMIND_MS = 3 * 86_400_000;
const CHECK_EVERY_MS = 5 * 60_000;
const checked = createCache({ max: 10_000, ttlMs: CHECK_EVERY_MS });

async function settle(sub, currentPlan) {
	const until = new Date(sub.active_until);
	if (until > new Date()) {
		if (until - Date.now() > REMIND_MS || (sub.reminded_for && +new Date(sub.reminded_for) === +until)) return currentPlan;
		// The where clause lets one request win, so the reminder goes out once.
		const [first] = await sql`
			update subscriptions set reminded_for = active_until
			where id = ${sub.id} and reminded_for is distinct from active_until returning id
		`;
		if (first) insertNotification(sub.user_id, 'plan_ending', { plan: sub.plan, active_until: sub.active_until, link: `/pricing?upgrade=${sub.plan}` });
		return currentPlan;
	}
	const [ended] = await sql`
		update subscriptions set status = 'expired', updated_at = now()
		where id = ${sub.id} and status = 'active' and active_until < now() returning id
	`;
	// A plan that did not come from this payment (a marketplace seat, an admin) stands.
	if (currentPlan !== sub.plan) return currentPlan;
	const { recomputeUserPlan } = await import('./microsoft-marketplace.js');
	const plan = await recomputeUserPlan(sub.user_id);
	if (ended && plan !== sub.plan) insertNotification(sub.user_id, 'plan_ended', { plan: sub.plan, link: `/pricing?upgrade=${sub.plan}` });
	return plan;
}

/**
 * The plan an account is really on. Cheap for the many on Free, and at most one
 * query per five minutes for everyone else.
 * @param {{ id: string, plan?: string }} user
 */
export async function livePlan({ id, plan }) {
	if (!plan || plan === 'free') return plan;
	if (checked.get(id) === plan) return plan;
	try {
		const [sub] = await sql`select * from subscriptions where user_id = ${id} and status = 'active' limit 1`;
		const live = sub ? await settle(sub, plan) : plan;
		checked.set(id, live);
		return live;
	} catch (err) {
		// Never lock someone out of what they paid for over a failed lookup.
		console.warn('[plan-lapse] check failed:', err?.message);
		return plan;
	}
}

/** End every lapsed plan and send due reminders. For the cron. */
export async function sweepPlans({ limit = 200 } = {}) {
	const rows = await sql`
		select s.*, u.plan as current_plan from subscriptions s join users u on u.id = s.user_id
		where s.status = 'active' and s.active_until < now() + interval '3 days'
		order by s.active_until limit ${limit}
	`;
	let ended = 0;
	for (const { current_plan: current, ...sub } of rows) {
		if ((await settle(sub, current)) !== current) ended += 1;
	}
	return { checked: rows.length, ended };
}
