// Getting a turn on the free Hugging Face Spaces lane.
//
// Each job holds its request open while the Space works, so the fleet runs a
// fixed number at once (FORGE_HF_MAX_CONCURRENT). Until 2026-12-28 a request that
// found every slot taken was told "not served" in the same words as a lane that
// had failed. With the paid engine out of credit and the NVIDIA one cooling there
// was nothing else to ask, so it ended as all_lanes_failed before a job existed,
// while the lane itself was healthy and in rotation.
//
// Now the request waits a short time for a slot. If none frees, it is remembered
// as "full", which is not a failure: the answer says so and states a short wait.

import { acquireBlockingSlot, SCALE_LIMITS } from './forge-scale.js';

const DEFAULT_WAIT_MS = 20_000;
const POLL_MS = 500;

/** The wait stated to a caller who found every slot taken: about one job's turnover. */
export const HF_FULL_RETRY_S = 20;

// Requests that found the lane full. Weak: an entry goes when its request does.
const foundFull = new WeakSet();

/** How long a request waits for a slot (FORGE_HF_SLOT_WAIT_MS, 0 to not wait). */
export function hfSlotWaitMs() {
	const raw = process.env.FORGE_HF_SLOT_WAIT_MS;
	const n = raw == null || raw === '' ? NaN : Number(raw);
	return Number.isFinite(n) && n >= 0 ? n : DEFAULT_WAIT_MS;
}

/**
 * Take a Spaces slot for `req`, waiting up to `waitMs` for one. A request that
 * already waited in vain tries once more without waiting again.
 * @returns {Promise<{ ok: boolean, release: () => Promise<void> }>}
 */
export async function acquireHfSlot(req, { waitMs = hfSlotWaitMs(), pollMs = POLL_MS } = {}) {
	const take = () => acquireBlockingSlot('hf', { max: SCALE_LIMITS.hfConcurrent, ttlMs: SCALE_LIMITS.hfSlotTtlMs });
	const deadline = Date.now() + (foundFull.has(req) ? 0 : waitMs);
	let slot = await take();
	while (!slot.ok && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(1, deadline - Date.now()))));
		slot = await take();
	}
	if (slot.ok) foundFull.delete(req);
	else foundFull.add(req);
	return slot;
}

/** True when `req` was turned away because every slot was taken, not by a failure. */
export function hfLaneWasFull(req) {
	return foundFull.has(req);
}

/** The body of a "the free engine is full" answer; `reason` is what the counters record. */
export function hfFullBody() {
	return {
		error: 'provider_busy',
		reason: 'free_lane_full',
		backend: 'huggingface',
		message: `The free 3D engine is working on other models right now. Try again in about ${HF_FULL_RETRY_S} seconds; your prompt and settings are kept.`,
		retry_after: HF_FULL_RETRY_S,
		retryable: true,
	};
}
