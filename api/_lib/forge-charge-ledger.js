/**
 * What a generation charged the caller, kept beside the job so a job its lane
 * fails later can hand the allowance back.
 *
 * The submit charges the hourly generation allowance (and, on a paid lane, the
 * daily paid cap) before it knows whether the lane will deliver. A refusal or a
 * failure inside the submit request is handed back by refundUnlessServed in
 * rate-limit.js. A job the lane accepts and then fails is only discovered on a
 * later poll, by which time the submit request is gone. So the submit records
 * its charge under the job id it hands out, and the terminal failed poll pops
 * and refunds it.
 *
 * Exactly once: each charge is one list entry popped with LPOP, so two polls of
 * the same failed job (or two instances answering them) can never refund it
 * twice. A coalesced job (several identical requests sharing one handle) holds
 * one entry per charged request, and a failure refunds every one of them.
 *
 * Not refunded: a job that failed because the caller's own input was unusable
 * ("input image unusable: ..."), since the lane did its work on a bad photo.
 * The platform-wide paid breaker is not handed back either: it bounds spend,
 * and a lane that ran and failed may still have spent.
 *
 * Without Redis the ledger lives in this instance's memory, which still covers
 * the common case of the poll landing on the instance that took the submit.
 */

import { getRedis } from './redis.js';
import { limits } from './rate-limit.js';
import { dailyPaidRefund } from './forge-scale.js';
import { subjectDailyLimit } from './acting-for.js';
import { isUnusableInputError } from './forge-sketch-fallback.js';

const PREFIX = 'fc:charge:';
// Longer than any job's allowance (forge-job-deadline.js), so a job that fails
// on its last poll still finds its charge. A refund that lands after the hourly
// window rolled over is harmless: the window never rises above its limit.
const TTL_S = 6 * 3600;

const redis = getRedis();
const memory = new Map(); // jobId -> { entries: string[], expiresAt }

const CHARGE = Symbol.for('three.ws.forge.charge');
const WRITES = Symbol.for('three.ws.forge.chargeWrites');

/**
 * Remember on the response what this request charged, so the job id it answers
 * with can be bound to the charge (see bindChargeToJob).
 * @param {object} res
 * @param {{ hourly?: { key: string, free: boolean, multiplier?: number }, dailyKey?: string|null, subject?: string }} charge
 */
export function noteGenerationCharge(res, charge) {
	if (!res || !charge) return;
	res[CHARGE] = { ...(res[CHARGE] || {}), ...charge };
}

/** Forget a charge already handed back (the request was refused after charging). */
export function clearGenerationCharge(res) {
	if (res) delete res[CHARGE];
}

/**
 * Called with every JSON answer the submit handler sends. A 2xx that hands out a
 * job still running records this request's charge under that job id. A finished
 * model (a cache hit, a synchronous lane) keeps its charge and records nothing.
 */
export function bindChargeToJob(res, status, body) {
	const charge = res?.[CHARGE];
	if (!charge || status < 200 || status >= 300) return;
	const jobId = typeof body?.job_id === 'string' ? body.job_id : '';
	if (!jobId || body?.status === 'done' || body?.status === 'failed') return;
	delete res[CHARGE];
	const write = recordCharge(jobId, charge).catch((err) =>
		console.warn('[forge-charge] could not record a charge for refund:', err?.message || err),
	);
	(res[WRITES] ||= []).push(write);
}

/**
 * For a handler that sends its own answers (the editing tools): record the
 * charge noted on this response under the job id it is about to hand out.
 * Awaited before the 202 goes out, so a poll that follows at once still finds
 * it. Never throws.
 * @param {object} res
 * @param {string} jobId namespaced by the caller (e.g. `tool:<id>`)
 */
export async function recordChargeForJob(res, jobId) {
	const charge = res?.[CHARGE];
	if (!charge || !jobId) return;
	delete res[CHARGE];
	await recordCharge(jobId, charge).catch((err) =>
		console.warn('[forge-charge] could not record a charge for refund:', err?.message || err),
	);
}

/** Await the ledger writes this response started, so they land before the request ends. */
export async function settleChargeWrites(res) {
	const writes = res?.[WRITES];
	if (!writes?.length) return;
	delete res[WRITES];
	await Promise.all(writes);
}

async function recordCharge(jobId, charge) {
	const entry = JSON.stringify(charge);
	if (redis) {
		try {
			await redis.rpush(PREFIX + jobId, entry);
			await redis.expire(PREFIX + jobId, TTL_S);
			return;
		} catch (err) {
			console.warn('[forge-charge] redis unavailable, keeping the charge in memory:', err?.message || err);
		}
	}
	sweepMemory();
	const slot = memory.get(jobId) || { entries: [], expiresAt: 0 };
	slot.entries.push(entry);
	slot.expiresAt = Date.now() + TTL_S * 1000;
	memory.set(jobId, slot);
}

function sweepMemory(now = Date.now()) {
	if (memory.size < 1000) return;
	for (const [k, v] of memory) if (v.expiresAt <= now) memory.delete(k);
}

async function popCharge(jobId) {
	if (redis) {
		try {
			const raw = await redis.lpop(PREFIX + jobId);
			if (raw) return typeof raw === 'string' ? JSON.parse(raw) : raw;
		} catch (err) {
			console.warn('[forge-charge] redis unavailable while refunding, checking memory:', err?.message || err);
		}
	}
	const slot = memory.get(jobId);
	if (!slot || slot.expiresAt <= Date.now()) {
		memory.delete(jobId);
		return null;
	}
	const raw = slot.entries.shift();
	if (!slot.entries.length) memory.delete(jobId);
	return raw ? JSON.parse(raw) : null;
}

async function refundOne(charge) {
	const tasks = [];
	const h = charge?.hourly;
	if (h?.key) {
		tasks.push(h.free ? limits.mcp3dGenerateFreeRefund(h.key, h.multiplier || 1) : limits.mcp3dGenerateRefund(h.key));
	}
	if (charge?.dailyKey) tasks.push(dailyPaidRefund(charge.dailyKey));
	// The X user a service account acted for (acting-for.js): their dated daily
	// bucket id, so the refund lands in the day the charge was taken from.
	if (typeof charge?.subject === 'string' && charge.subject) {
		tasks.push(limits.forgeSubjectDailyRefund(charge.subject, subjectDailyLimit()));
	}
	await Promise.all(tasks.map((t) => Promise.resolve(t).catch(() => {})));
}

/**
 * The job ended failed. Hand back every charge recorded under it, unless the
 * caller's input was the reason. Returns how many charges were refunded.
 * Never throws: a refund problem must not turn a poll answer into an error.
 */
export async function refundFailedGeneration(jobId, error) {
	if (!jobId || isUnusableInputError(error)) return 0;
	let n = 0;
	try {
		for (let charge = await popCharge(jobId); charge; charge = await popCharge(jobId)) {
			await refundOne(charge);
			n += 1;
		}
	} catch (err) {
		console.warn('[forge-charge] refund for a failed job failed:', err?.message || err);
	}
	return n;
}

/**
 * The job moved to another engine under a new id (api/forge-motion.js hands a
 * failed motion job to its backup engine): carry every charge recorded under
 * the old id over to the new one, so the new job's failure refunds it and its
 * success keeps it. Each entry is popped once, so two polls racing the same
 * handover move each charge exactly once. Never throws. Returns how many moved.
 */
export async function moveCharges(fromJobId, toJobId) {
	if (!fromJobId || !toJobId || fromJobId === toJobId) return 0;
	let n = 0;
	try {
		for (let charge = await popCharge(fromJobId); charge; charge = await popCharge(fromJobId)) {
			await recordCharge(toJobId, charge);
			n += 1;
		}
	} catch (err) {
		console.warn('[forge-charge] could not move a charge to the new job:', err?.message || err);
	}
	return n;
}
