// Which three.ws plans a user's Google Cloud Marketplace entitlements grant.
//
// Kept apart from api/_lib/google-cloud-marketplace.js so the shared plan
// recompute (recomputeUserPlan in api/_lib/microsoft-marketplace.js, which folds
// every channel into users.plan) can read Google entitlements without importing
// the whole Procurement client.

import { readFileSync } from 'node:fs';
import { sql } from './db.js';

export const GOOGLE_CONFIG = JSON.parse(readFileSync(new URL('../../data/google-cloud-marketplace.json', import.meta.url), 'utf8'));

/**
 * Entitlement states that grant the plan. A pending cancellation and a pending
 * plan change both keep the current plan until the billing cycle ends, and a plan
 * change awaiting our approval is still an active subscription on the old plan.
 * ENTITLEMENT_ACTIVATION_REQUESTED, ENTITLEMENT_CANCELLED and ENTITLEMENT_SUSPENDED
 * grant nothing.
 */
export const ENTITLED_STATES = Object.freeze([
	'ENTITLEMENT_ACTIVE',
	'ENTITLEMENT_PENDING_CANCELLATION',
	'ENTITLEMENT_PENDING_PLAN_CHANGE',
	'ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL',
]);

/** The three.ws plan a Producer Portal plan id grants, or null for an unknown plan. */
export function planForGooglePlan(planId) {
	if (typeof planId !== 'string') return null;
	return Object.hasOwn(GOOGLE_CONFIG.plans, planId) ? GOOGLE_CONFIG.plans[planId] : null;
}

/** Whether an entitlement in this state should grant its plan. */
export function entitlesState(state) {
	return ENTITLED_STATES.includes(state);
}

/**
 * Whether a stored entitlement (joined with its account) grants its plan: the
 * state entitles, the plan is one we sell, and the account is linked to a user
 * and not deleted.
 */
export function grantsGooglePlan(row) {
	return Boolean(row) && entitlesState(row.state) && Boolean(planForGooglePlan(row.plan_id)) && Boolean(row.user_id) && !row.account_deleted_at;
}

/**
 * The three.ws plans every Google Cloud entitlement held by `userId` grants.
 * This runs inside the shared plan recompute that Microsoft and on-chain
 * payments also use, so a deployment that has not applied the Google Cloud
 * migration yet (Postgres 42P01, undefined table) grants nothing from this
 * channel instead of failing every other channel's recompute.
 */
export async function googleGrantedPlans(userId) {
	let rows;
	try {
		rows = await sql`
			select e.plan_id, e.state, a.user_id, a.deleted_at as account_deleted_at
			from google_cloud_entitlements e
			join google_cloud_accounts a on a.id = e.account_id
			where a.user_id = ${userId}
		`;
	} catch (err) {
		if (err?.code === '42P01') return [];
		throw err;
	}
	return rows.filter(grantsGooglePlan).map((r) => planForGooglePlan(r.plan_id));
}
