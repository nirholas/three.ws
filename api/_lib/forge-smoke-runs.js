// @ts-check
// State the daily Forge smoke run keeps between runs (api/cron/forge-smoke.js):
// its run history, the lock that stops two runs overlapping, the in-flight
// markers that turn a crash into a reported failure, the model the rotating
// legs work on, and the cleanup of everything the smoke run made.
//
// All of it lives in the shared cache except the models themselves, which are
// forge_creations rows tagged source = 'smoke' (see createCreation). Keys are
// listed in docs/ops/redis.md under forge-smoke:.

import { cacheGetFresh, cacheSet, cacheDel, cacheSetIfAbsent } from './cache.js';
import { sql, isDbUnavailableError } from './db.js';
import { deleteObject } from './r2.js';
import { deleteCreation, forgeStoreEnabled } from './forge-store.js';
import { crashedRunRecord } from './forge-smoke-outcome.js';

export const RUNS_KEY = 'forge-smoke:runs';
export const LOCK_KEY = 'forge-smoke:lock';
export const SUBJECT_KEY = 'forge-smoke:subject';
export const EDIT_OUTPUTS_KEY = 'forge-smoke:edit-outputs';
const inflightKey = (slot) => `forge-smoke:inflight:${slot}`;

/** The two scheduled runs: the morning text run and the evening rotating run. */
export const SLOTS = Object.freeze(['text', 'rotate']);

export const MAX_RUNS = 60;
const RUNS_TTL_S = 90 * 24 * 60 * 60;
// Longer than the 330 s the scheduler tick gives a cron child, so a lock is
// never released by expiry while its run can still be alive.
export const LOCK_TTL_S = 360;
// A marker older than the lock has outlived every run that could own it.
export const CRASH_AFTER_MS = LOCK_TTL_S * 1000;
const INFLIGHT_TTL_S = 3 * 24 * 60 * 60;
// The text run's model feeds the evening leg, so it is kept a day and a half.
const SUBJECT_TTL_S = 36 * 60 * 60;
// A smoke row still generating is left alone until it is clearly abandoned.
const ABANDONED_AFTER_HOURS = 2;

/** Earlier runs, newest first. */
export async function readRuns() {
	const runs = await cacheGetFresh(RUNS_KEY);
	return Array.isArray(runs) ? runs : [];
}

/** Store one finished run at the head of the history. Returns the earlier runs. */
export async function appendRun(record) {
	const history = await readRuns();
	await cacheSet(RUNS_KEY, [record, ...history].slice(0, MAX_RUNS), RUNS_TTL_S);
	return history;
}

/**
 * Take the run lock. Returns null when it is ours, or what the holder wrote
 * when another run already has it. Without Redis the claim is per instance,
 * which still stops a retry on the same instance from overlapping.
 * @param {{ run_id: string, slot: string, started_at: number }} owner
 */
export async function takeLock(owner) {
	const won = await cacheSetIfAbsent(LOCK_KEY, owner, LOCK_TTL_S);
	if (won) return null;
	return (await cacheGetFresh(LOCK_KEY)) || { run_id: 'unknown', slot: 'unknown' };
}

export async function releaseLock(runId) {
	const held = await cacheGetFresh(LOCK_KEY);
	if (!held || held.run_id === runId) await cacheDel(LOCK_KEY);
}

/** Mark a run as started. Cleared by finishInflight; left behind by a crash. */
export async function startInflight(slot, marker) {
	await cacheSet(inflightKey(slot), marker, INFLIGHT_TTL_S);
}

export async function finishInflight(slot) {
	await cacheDel(inflightKey(slot));
}

/** The in-flight markers of every slot, for the ops view. */
export async function readInflight() {
	const markers = await Promise.all(SLOTS.map((slot) => cacheGetFresh(inflightKey(slot))));
	return SLOTS.map((slot, i) => (markers[i] ? { slot, ...markers[i] } : null)).filter(Boolean);
}

/**
 * Records for every run that started and never finished. Called by a run that
 * holds the lock, so no marker it finds can belong to a live run; the age check
 * is a second guard. Each marker is cleared once its record is written.
 * @param {number} now
 */
export async function collectCrashes(now = Date.now()) {
	const crashes = [];
	for (const slot of SLOTS) {
		const marker = await cacheGetFresh(inflightKey(slot));
		if (!marker) continue;
		if (now - (Number(marker.started_at) || 0) < CRASH_AFTER_MS) continue;
		crashes.push(crashedRunRecord(marker, now));
		await cacheDel(inflightKey(slot));
	}
	return crashes;
}

const waitKey = (leg) => `forge-smoke:wait:${leg}`;

/**
 * Remember a wait a provider or the waiting line stated, so a run of the same
 * leg started inside it (an operator re-running the cron by hand) records
 * "skipped" instead of asking again early.
 */
export async function noteStatedWait(leg, seconds, now = Date.now()) {
	const s = Math.round(Number(seconds));
	if (!Number.isFinite(s) || s <= 0) return;
	await cacheSet(waitKey(leg), { until: now + s * 1000 }, s);
}

/** The time (ms) a leg was asked to wait until, or null when it may run. */
export async function statedWaitUntil(leg, now = Date.now()) {
	const wait = await cacheGetFresh(waitKey(leg));
	const until = Number(wait?.until);
	return Number.isFinite(until) && until > now ? until : null;
}

/** The model the text run made, for the photo and editing legs. */
export async function readSubject() {
	const subject = await cacheGetFresh(SUBJECT_KEY);
	return subject && typeof subject === 'object' ? subject : null;
}

export async function storeSubject(subject) {
	await cacheSet(SUBJECT_KEY, subject, SUBJECT_TTL_S);
}

/** Remember an editing-leg output so the next cleanup removes it. */
export async function noteEditOutput(jobId) {
	const id = /^opt_([a-f0-9]{40})$/.exec(String(jobId || ''))?.[1];
	if (!id) return;
	const pending = (await cacheGetFresh(EDIT_OUTPUTS_KEY)) || [];
	await cacheSet(EDIT_OUTPUTS_KEY, [...new Set([...pending, id])].slice(-20), RUNS_TTL_S);
}

/**
 * Delete what earlier smoke runs made: every smoke-tagged creation except the
 * model the evening leg still needs, and the editing leg's stored outputs.
 * deleteCreation keeps any file another live model still points at, so a
 * photo-leg model that shares the kept model's reference image is safe to
 * remove. Never throws: cleanup failing must not turn a good run red, it is
 * reported in the run's response instead.
 * @param {{ keepCreationId?: string|null }} [opts]
 */
export async function cleanupSmokeArtifacts({ keepCreationId = null } = {}) {
	const out = { creations_deleted: 0, edit_outputs_deleted: 0, errors: [] };
	if (forgeStoreEnabled()) {
		try {
			const rows = await sql`
				select id from forge_creations
				where source = 'smoke'
					and (${keepCreationId}::text is null or id::text <> ${keepCreationId}::text)
					and (status <> 'generating' or created_at < now() - make_interval(hours => ${ABANDONED_AFTER_HOURS}))
				order by created_at
				limit 20
			`;
			for (const row of rows) {
				const result = await deleteCreation({ id: row.id, moderator: true });
				if (result === 'deleted') out.creations_deleted += 1;
				else out.errors.push(`creation ${row.id}: ${result}`);
			}
		} catch (err) {
			out.errors.push(isDbUnavailableError(err) ? 'database unavailable' : `creations: ${err?.message || err}`);
		}
	}
	const pending = (await cacheGetFresh(EDIT_OUTPUTS_KEY)) || [];
	const left = [];
	for (const id of pending) {
		try {
			await deleteObject(`forge/optimized/${id}.glb`);
			await deleteObject(`forge/optimized/${id}.json`);
			out.edit_outputs_deleted += 1;
		} catch (err) {
			left.push(id);
			out.errors.push(`edit output ${id}: ${err?.message || err}`);
		}
	}
	if (pending.length) {
		if (left.length) await cacheSet(EDIT_OUTPUTS_KEY, left, RUNS_TTL_S);
		else await cacheDel(EDIT_OUTPUTS_KEY);
	}
	return out;
}
