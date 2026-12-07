// How long texture jobs really take, measured from finished jobs.
//
// Every texture result that passes the check (api/_lib/texture-job.js) records
// the seconds from submit to verified result, per worker mode, in a short Redis
// list. The Magic Brush health answer and the MCP texture tools read it back as
// a median and a 90th percentile, so the wait a user is told before they start
// is what recent jobs on this deployment took, cold starts included. With too
// few samples there is no number: callers say that nothing has been timed yet
// instead of inventing one.
//
// Redis is a boundary: when it is absent or failing, recording is skipped and
// the estimate is null. A job is recorded once however many times it is polled
// (a SET NX marker keyed by a hash of its handle).

import { createHash } from 'node:crypto';
import { getRedis } from './redis.js';

export const TIMING_SAMPLES = 50;
export const MIN_SAMPLES = 3;
// A duration outside this window is a clock or handle problem, not a job.
const MIN_SECONDS = 1;
const MAX_SECONDS = 60 * 60;
const MARK_TTL_SECONDS = 24 * 60 * 60;

const listKey = (mode) => `texture:durations:${mode}`;
const markKey = (handle) => `texture:timed:${createHash('sha1').update(String(handle)).digest('hex')}`;

function quantile(sorted, q) {
	const i = (sorted.length - 1) * q;
	const lo = Math.floor(i);
	const hi = Math.ceil(i);
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/**
 * @param {number[]} seconds recorded durations, newest first
 * @returns {{ samples: number, median_s: number, p90_s: number }|null}
 */
export function summarizeDurations(seconds) {
	const clean = (seconds || [])
		.map(Number)
		.filter((s) => Number.isFinite(s) && s >= MIN_SECONDS && s <= MAX_SECONDS)
		.sort((a, b) => a - b);
	if (clean.length < MIN_SAMPLES) return null;
	return {
		samples: clean.length,
		median_s: Math.round(quantile(clean, 0.5)),
		p90_s: Math.round(quantile(clean, 0.9)),
	};
}

/** Record one verified job. Returns true when a sample was written. */
export async function recordTextureDuration({ mode, t0, handle, now = Date.now() }) {
	if (!mode || !Number.isFinite(t0) || !handle) return false;
	const seconds = (now - t0) / 1000;
	if (!(seconds >= MIN_SECONDS && seconds <= MAX_SECONDS)) return false;
	const r = getRedis();
	if (!r) return false;
	try {
		const first = await r.set(markKey(handle), '1', { nx: true, ex: MARK_TTL_SECONDS });
		if (!first) return false;
		await r.lpush(listKey(mode), Math.round(seconds));
		await r.ltrim(listKey(mode), 0, TIMING_SAMPLES - 1);
		return true;
	} catch (err) {
		console.warn('[texture-timing] could not record a duration:', err?.message);
		return false;
	}
}

/** The measured wait for a mode, or null when there is not enough to say. */
export async function textureTimeEstimate(mode) {
	const r = getRedis();
	if (!r) return null;
	try {
		return summarizeDurations(await r.lrange(listKey(mode), 0, TIMING_SAMPLES - 1));
	} catch (err) {
		console.warn('[texture-timing] could not read durations:', err?.message);
		return null;
	}
}

/** One sentence for a person about to start a job of this mode. */
export function describeTextureWait(estimate, noun = 'texture job') {
	if (!estimate) {
		return `No ${noun} has been timed on this server yet. The first one after a quiet spell also waits for the GPU to start.`;
	}
	const median = estimate.median_s;
	const p90 = estimate.p90_s;
	const span = p90 > median ? `, up to about ${formatSeconds(p90)}` : '';
	return `Usually about ${formatSeconds(median)}${span} (the last ${estimate.samples} on this server, GPU start-ups included).`;
}

export function formatSeconds(s) {
	if (s < 90) return `${s} seconds`;
	const m = Math.round(s / 60);
	return `${m} minute${m === 1 ? '' : 's'}`;
}
