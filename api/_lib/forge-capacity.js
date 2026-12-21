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

import { markProviderCooldown, providersInCooldown, providerCooldownEntry, providerCooldownUntil } from './provider-health.js';
import { laneCooldownKey, HF_LANE_COOLDOWN_SECONDS } from './forge-lane-health.js';

export const REPLICATE_PAID_COOLDOWN_KEY = 'forge-replicate-paid';
export const REPLICATE_PAID_COOLDOWN_SECONDS = 300;

/** When the free Spaces account's daily GPU time comes back (forge-lane cooldowns only say when to probe). */
export const HF_QUOTA_RESET_KEY = 'forge-hf-quota';

// With no other engine to route to, a long pause protects nobody: it only turns
// one failure into minutes of certain refusals.
export const HF_SOLE_LANE_COOLDOWN_SECONDS = 60;

const CREDIT_TEXT = /insufficient credit|purchase credit|account\/billing|out of credit|not enough credit|in credit|payment method/i;

/** A refusal caused by the paid account's balance rather than by load. */
export function isPaidAccountRefusal(err) {
	if (err?.providerStatus === 402) return true;
	return CREDIT_TEXT.test(`${err?.message || ''} ${err?.providerDetail || ''}`);
}

/** Remember a paid-account refusal. Any other failure is left to the caller. Never throws. */
export async function notePaidLaneFailure(err) {
	if (!isPaidAccountRefusal(err)) return false;
	await markProviderCooldown(REPLICATE_PAID_COOLDOWN_KEY, REPLICATE_PAID_COOLDOWN_SECONDS, 'auth').catch(() => {});
	return true;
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
	});
}

/** Record when the free GPU time comes back. Never throws. */
export async function noteFreeQuotaReset(seconds) {
	if (!(Number(seconds) > 0)) return;
	await markProviderCooldown(HF_QUOTA_RESET_KEY, Math.ceil(seconds), 'quota').catch(() => {});
}

/** How long to pause the Spaces lane after a chain-wide failure that was not quota. */
export function hfPauseSeconds(alternatives = []) {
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
