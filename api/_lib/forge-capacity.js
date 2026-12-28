/**
 * What Forge can still build with, and how long until it can build again.
 *
 * Two facts the lanes learn the hard way are remembered here, fleet-wide, so one
 * request pays for them instead of every request:
 *
 *   - The platform's paid account cannot run a job (out of credit, or throttled
 *     to a crawl because of it). It does not heal by itself, and asking it costs
 *     each caller up to 30 s of throttle retries before the same refusal.
 *   - The free Spaces account has used its daily GPU time, and when Hugging Face
 *     says it comes back.
 *
 * Both handlers (api/forge.js, api/gpt-forge.js) read these to skip a dead lane
 * and to state a wait that is true. No vendor is named in anything a person reads.
 */

import {
	markProviderCooldown,
	clearProviderCooldown,
	providersInCooldown,
	providerCooldownEntry,
	providerCooldownUntil,
} from './provider-health.js';
import { laneCooldownKey, markLaneUnhealthy, HF_LANE_COOLDOWN_SECONDS } from './forge-lane-health.js';
import { SPEND_LIMITED } from './spend-guard.js';

export const REPLICATE_PAID_COOLDOWN_KEY = 'forge-replicate-paid';

// How long an account failure (out of credit, or the platform key rejected)
// keeps the paid lane out of rotation. Neither heals by itself: someone has to
// top the account up or replace the key. Five minutes (the value until
// 2026-12-27) let one real request in every five minutes pay up to 30 s of
// throttle retries for the same 402, about 200 times a day in production. The
// health probe re-trips the lane while the account stays dry and clears the
// trip the moment it works again (notePaidLaneProbe), so a topped-up account
// rejoins within a probe cycle instead of waiting out the window.
export const PAID_ACCOUNT_COOLDOWN_SECONDS = 1800;
export const REPLICATE_PAID_COOLDOWN_SECONDS = PAID_ACCOUNT_COOLDOWN_SECONDS;

// The paid lane's id in BACKENDS. The trip is written under its lane cooldown
// key too, which is what the health report's rotation column, the lane-health
// router and submitLaneUsable read; the account key alone was invisible to them.
const PAID_LANE_ID = 'trellis';

/** When the free Spaces account's daily GPU time comes back (forge-lane cooldowns only say when to probe). */
export const HF_QUOTA_RESET_KEY = 'forge-hf-quota';

// With no other engine to route to, a long pause protects nobody: it only turns
// one failure into minutes of certain refusals.
export const HF_SOLE_LANE_COOLDOWN_SECONDS = 60;

const CREDIT_TEXT = /insufficient credit|purchase credit|account\/billing|out of credit|not enough credit|in credit|payment method/i;

/** A refusal caused by the paid account's balance rather than by load. */
export function isPaidCreditRefusal(err) {
	if (err?.providerStatus === 402) return true;
	return CREDIT_TEXT.test(`${err?.message || ''} ${err?.providerDetail || ''}`);
}

/**
 * A refusal the paid account cannot recover from on its own: out of credit
 * (402), or the platform key missing, revoked or wrong (401 / 403, or a
 * provider error coded invalid_key). A throttle (429), a 5xx or a network
 * failure is load, not the account, and is left to the ordinary short cooldown.
 */
export function isPaidAccountRefusal(err) {
	if (isPaidCreditRefusal(err)) return true;
	if (err?.code === 'invalid_key') return true;
	return err?.providerStatus === 401 || err?.providerStatus === 403;
}

async function tripPaidLane() {
	await Promise.all([
		markProviderCooldown(REPLICATE_PAID_COOLDOWN_KEY, PAID_ACCOUNT_COOLDOWN_SECONDS, 'auth').catch(() => {}),
		markLaneUnhealthy(PAID_LANE_ID, PAID_ACCOUNT_COOLDOWN_SECONDS, 'auth').catch(() => {}),
	]);
}

/** Remember a paid-account refusal. Any other failure is left to the caller. Never throws. */
export async function notePaidLaneFailure(err) {
	// A submit skipped because the lane is already down is not a new refusal. Counted
	// as one, every request that skipped it restarted the half-hour pause, so under
	// steady traffic a topped-up account waited on a health probe to be asked again.
	if (err?.skipped) return false;
	if (!isPaidAccountRefusal(err)) return false;
	await tripPaidLane();
	return true;
}

/**
 * Fold the health probe's answer for the paid account into the breaker. 401,
 * 402 and 403 trip it exactly as a refused submit does, so the router stops
 * offering the lane before any person's request finds out. A probe the account
 * passed (anything else under 500 that is not a throttle) clears an account
 * trip at once: a topped-up account is back in rotation on the next probe.
 * A cooldown with another cause (a 5xx, a stall) is left alone. Never throws.
 */
export async function notePaidLaneProbe(httpStatus) {
	const status = Number(httpStatus);
	if (!Number.isFinite(status)) return;
	if (status === 401 || status === 402 || status === 403) {
		await tripPaidLane();
		return;
	}
	if (status === 429 || status >= 500) return;
	const [account, lane] = await Promise.all([
		providerCooldownEntry(REPLICATE_PAID_COOLDOWN_KEY),
		providerCooldownEntry(laneCooldownKey(PAID_LANE_ID)),
	]);
	await Promise.all([
		account?.reason === 'auth' ? clearProviderCooldown(REPLICATE_PAID_COOLDOWN_KEY) : null,
		lane?.reason === 'auth' ? clearProviderCooldown(laneCooldownKey(PAID_LANE_ID)) : null,
	]);
}

/** True while the paid account is known to be unable to run a job. */
export async function paidLaneDown() {
	return (await providersInCooldown([REPLICATE_PAID_COOLDOWN_KEY])).has(REPLICATE_PAID_COOLDOWN_KEY);
}

/** The error a skipped paid submit raises: upstream-unavailable, and a credit failure. */
export function paidLaneSkippedError() {
	return Object.assign(new Error('paid reconstruct lane skipped: the account was out of credit moments ago'), {
		code: 'provider_unreachable',
		status: 502,
		providerStatus: 402,
		skipped: true,
	});
}

/**
 * The error raised instead of a paid submit for one of our own background jobs
 * while the prepaid balance is kept for people. It says nothing about the
 * account, so it must never read as a credit refusal and trip the lane.
 */
export function paidLaneReservedError() {
	return Object.assign(new Error('paid engine kept for people; background jobs use the free engines'), {
		code: 'provider_unreachable',
		status: 502,
	});
}

/** Record when the free GPU time comes back. Never throws. */
export async function noteFreeQuotaReset(seconds) {
	if (!(Number(seconds) > 0)) return;
	await markProviderCooldown(HF_QUOTA_RESET_KEY, Math.ceil(seconds), 'quota').catch(() => {});
}

/**
 * The free account just built a model, so its GPU time is back: drop the note.
 * Left standing it outlives the outage, and the next brief pause tells people to
 * come back in hours. Never throws.
 */
export async function clearFreeQuotaReset() {
	await clearProviderCooldown(HF_QUOTA_RESET_KEY).catch(() => {});
}

/**
 * How long to pause the Spaces lane after a chain-wide failure that was not
 * quota; 0 means do not pause. With another engine to route to, five minutes.
 * With none, a minute, and only when no Space answered at all: a Space that took
 * the job and failed it (a photo it could not read, one crashed run) says nothing
 * about the next person's job, and pausing the only engine refuses them all.
 */
export function hfPauseSeconds(alternatives = [], err = null) {
	if (!alternatives.length && !err?.quotaExhausted && err?.failures?.some((f) => f.reachable && !f.quotaLike)) return 0;
	return alternatives.length ? HF_LANE_COOLDOWN_SECONDS : HF_SOLE_LANE_COOLDOWN_SECONDS;
}

/** "45 seconds", "12 minutes", "3 hours": a wait as a person would say it. */
export function spokenWait(seconds) {
	const s = Math.max(1, Math.round(Number(seconds) || 0));
	const say = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
	if (s < 90) return say(s, 'second');
	if (s < 90 * 60) return say(Math.round(s / 60), 'minute');
	return say(Math.round(s / 3600), 'hour');
}

/** Our own spending limit refused the job. The engine is fine, and so is everyone else's request. */
export function isSpendLimited(err) {
	return err?.code === SPEND_LIMITED;
}

/**
 * The answer when a spending limit refused the job and no other engine could
 * take it: a 429 whose wait is the limit's real reset. `result` and `extra` are
 * the arguments rateLimited() takes. Names no provider and no money.
 */
export function spendLimitedAnswer(err, now = Date.now()) {
	const stated = Date.parse(err?.resetAt || '');
	const reset = Number.isFinite(stated) && stated > now ? stated : now + Math.max(1, Number(err?.retryAfter) || 60) * 1000;
	const seconds = Math.ceil((reset - now) / 1000);
	const message = `3D generation is at capacity for now. It frees up in about ${spokenWait(seconds)}.`;
	return {
		result: { limit: 1, remaining: 0, reset },
		message,
		// `message` again in the body: the assistant clients and the submit ticket
		// read it there. `queued: false` is how the pages tell a busy engine from a
		// person's own allowance (src/forge-throttle.js).
		extra: { reason: SPEND_LIMITED, limit: 'capacity', message, queued: false, reset_at: new Date(reset).toISOString() },
	};
}

/**
 * The free Spaces lane's own state: { usedUp, retryAfter } in seconds, or null
 * when nothing is known to be wrong with it. `usedUp` means the daily GPU time
 * is gone, so nothing but the clock brings it back.
 */
export async function freeLaneOutage(now = Date.now()) {
	const [quota, pausedUntil] = await Promise.all([
		providerCooldownEntry(HF_QUOTA_RESET_KEY),
		providerCooldownUntil(laneCooldownKey('huggingface')),
	]);
	const left = (until) => Math.ceil((until - now) / 1000);
	if (quota && left(quota.until) > 0) return { usedUp: true, retryAfter: left(quota.until) };
	if (pausedUntil && left(pausedUntil) > 0) return { usedUp: false, retryAfter: left(pausedUntil) };
	return null;
}

export function freeTimeUsedUpMessage(retryAfter) {
	return `Today's free 3D generation time is used up. It comes back in about ${spokenWait(retryAfter)}.`;
}
