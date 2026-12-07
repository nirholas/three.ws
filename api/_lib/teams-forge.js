// "Create a 3D model" jobs started from a Teams or Copilot chat.
//
// One record per job lives in the shared cache under `teams-forge:<key>`. The
// key is derived from the Teams activity that asked (conversation id and
// activity id), so Teams' own retries of a slow submit land on the same record
// and the same generation, and it doubles as the forge idempotency key.
//
//   claimJob          create the record once per key (SET NX)
//   runTeamsForge     drive the job to the end: the same forge_free handler the
//                     MCP studio tool runs (api/_mcp-studio/tools.js), then real
//                     polling of its job until it settles; on settle, replace
//                     the posted message for the whole chat (updateActivity)
//   refreshStatus     one status probe for a card refresh (`adaptiveCard/action`)
//   sweepTeamsForge   the cron (api/cron/teams-forge-sweep.js) that finishes
//                     every job whose run died or yielded: no card is left on
//                     "generating" because the process polling it went away
//   dispatchRun       start runTeamsForge in its own request, so the work keeps
//                     a full CPU on Cloud Run instead of running throttled after
//                     the invoke's response has been sent
//
// Every job ends in `done` or `failed`. A failed record names how it ended in
// `failure`, and the card says what to do next for each kind:
//   failed     the generator returned an error, or never accepted the job
//   throttled  the generator stayed busy after one wait-and-retry (retryAt)
//   limit      the requester's daily free limit (retryAt is the reset time)
//   sign_in    /api/gpt-forge refused the request's account
//   timeout    still not finished JOB_MAX_AGE_MS after it was asked for
//
// The record never holds a percentage: the cards show the forge's phase,
// elapsed time and remaining estimate (api/_lib/teams-forge-cards.js).

import { acquireLock, cacheDel, cacheGetFresh, cacheSet, cacheSetIfAbsent, releaseLock } from './cache.js';
import { sha256Hex } from './idempotency.js';
import { TOOLS, collectJob } from '../_mcp-studio/tools.js';
import { jobFields } from '../_mcp-studio/jobs.js';
import { coldStartState } from '../../src/shared/forge-frames.js';
import * as connector from './teams-connector.js';
import { insertNotification } from './notify.js';
import { userForIdentity } from './teams-identity.js';
import { platformAuthHeaders } from './creator-account.js';
import { cardAttachment, forgeErrorCard, forgeFinishedCard, forgeProgressCard } from './teams-forge-cards.js';
import { withAiContent } from './teams-ai.js';
import { recordAiMessage } from './teams-ai-store.js';

export const RECORD_TTL_S = 3 * 24 * 3600;
// forge_free waits inline for the model up to this long, then hands back a job
// handle that the poll loop below keeps collecting.
export const INLINE_WAIT_MS = 150_000;
export const POLL_INTERVAL_MS = 6_000;
// Cloud Run ends a request at 900s; the run settles or yields before that.
export const RUN_BUDGET_MS = 13 * 60_000;
// A record still without a job handle this long after it was created never
// reached the generator (its run died before the submit), so it fails honestly.
export const STARTING_STALE_MS = 6 * 60_000;
// A card refresh is an invoke the client waits on; a status probe that takes
// longer answers with the last known state rather than stall the card.
export const REFRESH_PROBE_MS = 3_500;
// The longest any lane takes for one model is about 16 minutes (the photo
// match lane, measured 2026-11-26); a job still running at twice that is not
// coming back, and its card says so instead of "rendering" for three days.
export const JOB_MAX_AGE_MS = 30 * 60_000;
// A busy generator states its wait (the keyless image rung allows one image per
// 45s). The run sits out one stated wait up to this long and submits again; a
// longer wait, or a second refusal, settles the job with the time to try again.
export const THROTTLE_RETRY_MAX_S = 120;
const THROTTLE_DEFAULT_WAIT_S = 30;
// A live run refreshes its lock's heartbeat each poll and before each wait. The
// longest stretch without one is the inline forge wait, so a heartbeat older
// than that plus a minute means the run's process is gone.
export const RUN_HEARTBEAT_STALE_MS = INLINE_WAIT_MS + 60_000;
// A job with no generator handle and no live run this long after it was asked
// for lost its run before the submit; the sweep starts it once more.
export const REDISPATCH_AFTER_MS = 2 * 60_000;
// One sweep tick probes at most this many jobs, each probe bounded.
const SWEEP_PROBE_MS = 20_000;
const SWEEP_BUDGET_MS = 50_000;
const ACTIVE_MAX = 500;
const PROGRESS_WRITE_MS = 4_000;
const RUN_PATH = '/api/microsoft-teams/forge-run';
const DISPATCH_HEADER_MS = 4_000;

const recordKey = (key) => `teams-forge:${key}`;
const runLockKey = (key) => `teams-forge:run:${key}`;
const broadcastKey = (key) => `teams-forge:bcast:${key}`;
const ACTIVE_KEY = 'teams-forge:active';

const KEY_RE = /^teams-[0-9a-f]{40}$/;

/** True the first time `tag` is claimed for `key` (within the record's lifetime). */
export function claimOnce(tag, key) {
	return cacheSetIfAbsent(`teams-forge:${tag}:${key}`, 1, RECORD_TTL_S);
}

/** The job key for one Teams activity. */
export function forgeKey(conversationId, activityId) {
	return `teams-${sha256Hex(`${conversationId || ''}|${activityId || ''}`).slice(0, 40)}`;
}

export function isForgeKey(key) {
	return typeof key === 'string' && KEY_RE.test(key);
}

export function settled(record) {
	return record?.state === 'done' || record?.state === 'failed';
}

const defaultDeps = {
	now: () => Date.now(),
	sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
	forge: (args, ctx, origin) => TOOLS.forge_free.handler(args, null, reqFor(origin), ctx),
	collect: (origin, jobId, shape) => collectJob(origin, jobId, shape),
	connector,
	dispatch: (key, origin) => dispatchRun(key, origin),
	notify: insertNotification,
};

/** The dependencies a caller passed, over the real ones. */
export function depsWith(overrides = {}) {
	return { ...defaultDeps, ...overrides };
}

// forge_free resolves its API base from the request (STUDIO_API_BASE when set,
// else the app origin; a loopback host in development), so the run hands it
// the host the job was requested on.
function reqFor(origin) {
	let host = '';
	try {
		host = new URL(origin).host;
	} catch {
		host = '';
	}
	return { headers: { host } };
}

export async function loadJob(key) {
	if (!isForgeKey(key)) return null;
	return (await cacheGetFresh(recordKey(key))) || null;
}

async function storeJob(record) {
	await cacheSet(recordKey(record.key), record, RECORD_TTL_S);
	return record;
}

/**
 * Merge a change into the stored record. A settled record never goes back to
 * running: the run and a card refresh can both see the job finish.
 */
export async function patchJob(key, patch) {
	const current = await loadJob(key);
	if (!current) return null;
	if (settled(current) && !settled(patch)) {
		return patch.activityId || patch.broadcast ? storeJob({ ...current, ...pick(patch, ['activityId', 'broadcast']) }) : current;
	}
	return storeJob({ ...current, ...patch });
}

function pick(obj, keys) {
	return Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));
}

// The active-job index: the keys of jobs that have not settled and broadcast
// yet, so the sweep can find a job whose run died. One cache value, edited
// under a short lock (cross-instance) and a promise chain (in-process), so two
// claims landing together never drop each other's key. An index fault never
// fails a job; it only costs that job its sweep.
let activeChain = Promise.resolve();
function editActive(change) {
	const run = activeChain.then(async () => {
		const lockKey = `${ACTIVE_KEY}:lock`;
		let locked = false;
		for (let attempt = 0; attempt < 6 && !locked; attempt++) {
			locked = await acquireLock(lockKey, 5);
			if (!locked) await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
		}
		if (!locked) console.warn('[teams-forge] active index lock not acquired; editing without it');
		try {
			const current = await cacheGetFresh(ACTIVE_KEY);
			const next = change(Array.isArray(current) ? current : []);
			await cacheSet(ACTIVE_KEY, next.slice(-ACTIVE_MAX), RECORD_TTL_S);
		} finally {
			if (locked) await releaseLock(lockKey);
		}
	});
	activeChain = run.catch(() => {});
	return run.catch((err) => console.warn(`[teams-forge] active index update failed: ${err?.message || err}`));
}

const addActive = (key) => editActive((keys) => (keys.includes(key) ? keys : [...keys, key]));
const removeActive = (key) => editActive((keys) => keys.filter((k) => k !== key));

/** The keys of jobs the sweep still watches (not yet settled and broadcast). */
export async function activeKeys() {
	await activeChain;
	const keys = await cacheGetFresh(ACTIVE_KEY);
	return Array.isArray(keys) ? keys.filter(isForgeKey) : [];
}

// The run lock holds the run's last heartbeat (deps.now() at that moment).
async function heartbeat(key, now) {
	await cacheSet(runLockKey(key), now, Math.ceil(RUN_BUDGET_MS / 1000) + 60).catch(() => {});
}

/** True while a run for `key` holds its lock and has beaten recently. */
export async function runAlive(key, now = Date.now()) {
	const beat = Number(await cacheGetFresh(runLockKey(key)));
	return Number.isFinite(beat) && beat > 0 && now - beat < RUN_HEARTBEAT_STALE_MS;
}

/**
 * Create the record for a new job. Resolves to `{ record, created }`; a key
 * that already has a record (a Teams retry) returns that record untouched.
 */
export async function claimJob({ key, prompt, tier, by, conversation, origin, parent = null, seed = null }, { now = Date.now() } = {}) {
	const record = {
		v: 1,
		key,
		prompt,
		tier,
		by: by?.id ? { id: String(by.id), name: String(by.name || ''), ...(by.aadObjectId && by.tenantId ? { tenantId: String(by.tenantId), aadObjectId: String(by.aadObjectId) } : {}) } : null,
		conversation: conversation?.id ? { id: String(conversation.id), serviceUrl: String(conversation.serviceUrl || '') } : null,
		origin,
		activityId: null,
		parent,
		seed: Number.isInteger(seed) ? seed : null,
		createdAt: now,
		state: 'starting',
		jobId: null,
		status: null,
		result: null,
		error: null,
		settledAt: null,
		broadcast: false,
	};
	if (await cacheSetIfAbsent(recordKey(key), record, RECORD_TTL_S)) {
		await addActive(key);
		return { record, created: true };
	}
	return { record: (await loadJob(key)) || record, created: false };
}

/** The card state from a raw forge status frame. */
export function statusFromFrame(frame = {}) {
	const f = jobFields(frame);
	const cold = coldStartState(frame);
	return {
		phase: f.phase,
		elapsed: f.elapsed_seconds,
		eta: f.eta_seconds,
		cold: Boolean(cold),
		coldBootLeft: cold?.remainingSeconds ?? null,
	};
}

function statusFromPending(sc = {}) {
	return {
		phase: sc.phase || 'running',
		elapsed: sc.elapsed_seconds ?? null,
		eta: sc.eta_seconds ?? null,
		cold: Boolean(sc.coldStart),
		coldBootLeft: sc.coldStartRemainingSeconds ?? null,
	};
}

/**
 * The record change a forge_free or collectJob result implies, or null when it
 * says nothing new (a transient status-check failure: the job keeps running).
 */
export function outcomeOf(result, now = Date.now()) {
	const sc = result?.structuredContent || {};
	const glbUrl = sc.glbUrl || sc.glb_url;
	if (!result?.isError && glbUrl) {
		return {
			state: 'done',
			...(sc.job_id ? { jobId: sc.job_id } : {}),
			result: { glbUrl, viewerUrl: sc.viewerUrl || sc.viewer_url || null, posterUrl: sc.poster_png_url || null },
			error: null,
			settledAt: now,
		};
	}
	if (!result?.isError && sc.status === 'pending' && sc.jobId) {
		const status = statusFromPending(sc);
		return { state: status.phase === 'queued' ? 'queued' : 'running', jobId: sc.jobId, status };
	}
	if (result?.isError) {
		if (sc.retryable) return null;
		const wait = Number(sc.retry_after) > 0 ? Math.ceil(Number(sc.retry_after)) : null;
		// A refused submit (forge_free failureFacts) or a ticketed submit the
		// generator later refused as busy (collectJob reason 'busy').
		if (sc.failure_code === 'busy' && sc.limit) {
			const reset = Date.parse(sc.reset_at);
			return {
				state: 'failed',
				failure: 'limit',
				retryAt: Number.isFinite(reset) ? reset : wait ? now + wait * 1000 : null,
				error: 'You reached the daily limit for free 3D models.',
				settledAt: now,
			};
		}
		if (sc.failure_code === 'busy' || sc.reason === 'busy') {
			return {
				state: 'failed',
				failure: 'throttled',
				retryWait: wait,
				retryAt: now + (wait || THROTTLE_DEFAULT_WAIT_S) * 1000,
				error: 'The 3D generator is busy right now.',
				settledAt: now,
			};
		}
		if (sc.failure_code === 'sign_in_required') {
			return { state: 'failed', failure: 'sign_in', error: 'three.ws could not confirm the account behind this request.', settledAt: now };
		}
		const raw = String(result.content?.[0]?.text || '').trim();
		// The remedy is written for an agent ("call check_job ..."); the card has
		// its own Try again button, so only the failure itself is shown.
		const message = (sc.remedy ? raw.replace(sc.remedy, '') : raw).trim() || 'The 3D generator did not return a model for this prompt.';
		return { state: 'failed', failure: 'failed', error: message, settledAt: now };
	}
	return null;
}

/** The card a record renders as right now. */
export function cardFor(record, { now = Date.now() } = {}) {
	if (record?.state === 'done') return forgeFinishedCard(record, { origin: record.origin });
	if (record?.state === 'failed') return forgeErrorCard(record);
	return forgeProgressCard(record, { now });
}

/**
 * The accountable caller for a Teams generation. /api/gpt-forge refuses a
 * creation nobody answers for, and the bot runs forge_free past the studio's
 * dispatch gate, so it sends the platform's on-behalf headers itself: the
 * person is a Microsoft-authenticated Teams user, their model is born unlisted,
 * and when their Teams identity is linked to a three.ws account the model is
 * owned by that account. A failed lookup only loses the owner, never the job.
 */
async function teamsCreatorAuth(by, deps) {
	let userId = null;
	if (by?.tenantId && by?.aadObjectId) {
		try {
			userId = await (deps.userFor || userForIdentity)({ tenantId: by.tenantId, aadObjectId: by.aadObjectId });
		} catch (err) {
			console.warn(`[teams-forge] account lookup failed: ${err?.message || err}`);
		}
	}
	return platformAuthHeaders({ onBehalf: true, userId });
}

/**
 * Tell the person who asked, through the standard notification fan-out, that
 * their job settled: the bell, push and (when they linked their Teams account
 * and left the event on) their Teams activity feed. Runs once per job, only for
 * a requester whose Teams identity is linked to a three.ws account, and never
 * fails the job.
 */
export async function announceSettled(record, deps = defaultDeps) {
	const by = record?.by;
	if (!settled(record) || !by?.tenantId || !by?.aadObjectId) return;
	if (!(await cacheSetIfAbsent(`teams-forge:announce:${record.key}`, 1, RECORD_TTL_S))) return;
	try {
		const userId = await userForIdentity({ tenantId: by.tenantId, aadObjectId: by.aadObjectId });
		if (!userId) return;
		const done = record.state === 'done';
		await (deps.notify || insertNotification)(userId, done ? 'forge_complete' : 'forge_failed', {
			prompt: record.prompt,
			teams_job_key: record.key,
			preview_image_url: record.result?.posterUrl || null,
			error: done ? null : String(record.error || '').slice(0, 200),
			link: (done && record.result?.viewerUrl) || '/forge',
		});
	} catch (err) {
		console.warn(`[teams-forge] notify of ${record.key} failed: ${err?.message || err}`);
	}
}

/**
 * Replace the bot's message with the settled card for everyone in the chat.
 * Runs once per job; a no-op when the message was inserted by the user (the
 * bot can only update activities it posted) or the connector is not set up.
 */
export async function broadcastSettled(record, deps = defaultDeps) {
	await announceSettled(record, deps);
	if (!settled(record)) return record;
	if (record.broadcast || !record.activityId || !record.conversation?.id || !deps.connector.connectorConfigured()) {
		await removeActive(record.key);
		return record;
	}
	if (!(await cacheSetIfAbsent(broadcastKey(record.key), 1, RECORD_TTL_S))) return record;
	try {
		await deps.connector.updateActivity({
			serviceUrl: record.conversation.serviceUrl,
			conversationId: record.conversation.id,
			activityId: record.activityId,
			activity: cardActivity(record, { now: deps.now() }),
		});
	} catch (err) {
		// Left in the active index, so the next sweep tries the update again.
		await cacheDel(broadcastKey(record.key)).catch(() => {});
		console.warn(`[teams-forge] update of ${record.key} failed: ${err?.message || err}`);
		return record;
	}
	if (record.state === 'done') await recordForgeMessage(record, record.activityId);
	const out = (await patchJob(record.key, { broadcast: true })) || { ...record, broadcast: true };
	await removeActive(record.key);
	return out;
}

/**
 * The bot message for a record: the card, and for a finished model the AI
 * label and feedback buttons (a generated asset, so Teams labels it).
 */
export function cardActivity(record, { now = Date.now(), extra = {} } = {}) {
	const activity = { type: 'message', attachments: [cardAttachment(cardFor(record, { now }))], ...extra };
	return record?.state === 'done' ? withAiContent(activity) : activity;
}

/** Link a posted finished-model message to its job, for feedback and reports. */
export function recordForgeMessage(record, activityId) {
	if (!record?.conversation?.id || !activityId) return Promise.resolve(false);
	return recordAiMessage({
		conversationId: record.conversation.id,
		activityId,
		tenantId: record.by?.tenantId || null,
		kind: 'forge_model',
		forgeKey: record.key,
		model: record.tier ? `forge:${record.tier}` : 'forge',
	});
}

/**
 * Run a job to its end. Returns the final record (settled, or still running
 * when the generator outlasts RUN_BUDGET_MS; a later card refresh collects it).
 */
export async function runTeamsForge(key, overrides = {}) {
	const deps = depsWith(overrides);
	let record = await loadJob(key);
	if (!record || settled(record)) return record;
	if (!(await cacheSetIfAbsent(runLockKey(key), deps.now(), Math.ceil(RUN_BUDGET_MS / 1000) + 60))) return record;
	const started = deps.now();
	try {
		let lastWrite = 0;
		let writing = Promise.resolve();
		const onProgress = (frame) => {
			const jobId = frame?.job_id || null;
			const t = deps.now();
			const firstHandle = jobId && !record.jobId;
			if (!firstHandle && t - lastWrite < PROGRESS_WRITE_MS) return;
			lastWrite = t;
			const status = statusFromFrame(frame);
			const patch = { state: status.phase === 'queued' ? 'queued' : 'running', status, ...(jobId ? { jobId } : {}) };
			record = { ...record, ...patch };
			writing = writing.then(() => Promise.all([patchJob(key, patch), heartbeat(key, t)])).catch(() => {});
		};
		const ctx = {
			caller: `teams:${record.by?.id || record.conversation?.id || key}`,
			creatorAuth: await teamsCreatorAuth(record.by, deps),
			deadline: started + INLINE_WAIT_MS,
			onProgress,
			...(record.seed != null ? { seed: record.seed } : {}),
		};
		const submit = async () => {
			try {
				return await deps.forge({ prompt: record.prompt, tier: record.tier, idempotency_key: key }, ctx, record.origin);
			} catch (err) {
				return { isError: true, content: [{ type: 'text', text: `The 3D generator could not be reached: ${err?.message || err}` }] };
			}
		};
		let change = outcomeOf(await submit(), deps.now());
		await writing;
		// A busy generator: sit out its stated wait once, showing the card when
		// the run starts again, then submit again. A refused submit released its
		// idempotency key (api/_mcp-studio/jobs.js), so the retry is a fresh
		// submit, never a second generation.
		const wait = change?.failure === 'throttled' ? change.retryWait || THROTTLE_DEFAULT_WAIT_S : 0;
		if (wait && wait <= THROTTLE_RETRY_MAX_S && deps.now() - started + wait * 1000 < RUN_BUDGET_MS - INLINE_WAIT_MS) {
			const retryAt = deps.now() + wait * 1000;
			record = (await patchJob(key, { state: 'waiting', retryAt, status: null })) || record;
			await heartbeat(key, deps.now());
			await deps.sleep(wait * 1000);
			record = (await patchJob(key, { state: 'starting', retryAt: null })) || record;
			await heartbeat(key, deps.now());
			ctx.deadline = deps.now() + INLINE_WAIT_MS;
			change = outcomeOf(await submit(), deps.now());
			await writing;
		}
		if (change) delete change.retryWait;
		record = (await patchJob(key, change || {})) || record;
		const shape = { kind: 'model', what: 'model', prompt: record.prompt };
		while (!settled(record) && record.jobId && deps.now() - started < RUN_BUDGET_MS) {
			await heartbeat(key, deps.now());
			await deps.sleep(POLL_INTERVAL_MS);
			const change = outcomeOf(await deps.collect(record.origin, record.jobId, shape), deps.now());
			if (change) record = (await patchJob(key, change)) || record;
			else record = (await loadJob(key)) || record;
		}
		if (!settled(record) && !record.jobId) {
			record = (await patchJob(key, {
				state: 'failed',
				failure: 'failed',
				error: 'The 3D generator never accepted the job.',
				settledAt: deps.now(),
			})) || record;
		}
		return await broadcastSettled(record, deps);
	} finally {
		await cacheDel(runLockKey(key)).catch(() => {});
	}
}

function withTimeout(promise, ms) {
	let timer;
	return Promise.race([
		promise,
		new Promise((resolve) => {
			timer = setTimeout(() => resolve(undefined), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/**
 * Bring an unsettled record up to date without its run: one bounded probe of
 * the generator when it holds a job handle; a failure when it never reached
 * the generator and no run is alive to submit it; a timeout when it outlived
 * JOB_MAX_AGE_MS. The probe goes first, so a model that finished just before
 * the cutoff is delivered, never declared dead.
 */
async function advanceJob(record, deps, probeMs) {
	if (settled(record)) return record;
	const key = record.key;
	if (record.jobId) {
		const shape = { kind: 'model', what: 'model', prompt: record.prompt };
		const result = await withTimeout(deps.collect(record.origin, record.jobId, shape).catch(() => undefined), probeMs);
		const change = result ? outcomeOf(result, deps.now()) : null;
		if (change) {
			delete change.retryWait;
			record = (await patchJob(key, change)) || { ...record, ...change };
		}
	} else if (deps.now() - record.createdAt > STARTING_STALE_MS && !(await runAlive(key, deps.now()))) {
		record = (await patchJob(key, {
			state: 'failed',
			failure: 'failed',
			error: 'The job never reached the 3D generator.',
			settledAt: deps.now(),
		})) || record;
	}
	if (!settled(record) && deps.now() - record.createdAt > JOB_MAX_AGE_MS) {
		record = (await patchJob(key, {
			state: 'failed',
			failure: 'timeout',
			error: 'The 3D generator did not finish this model in time.',
			settledAt: deps.now(),
		})) || record;
	}
	return record;
}

/**
 * One status probe for a card refresh: the stored record, brought up to date
 * from the generator when the job is still running. Null for an unknown key.
 */
export async function refreshStatus(key, overrides = {}) {
	const deps = depsWith(overrides);
	const record = await loadJob(key);
	if (!record) return null;
	return broadcastSettled(await advanceJob(record, deps, REFRESH_PROBE_MS), deps);
}

/**
 * Finish every job its run left behind. For each key in the active index:
 * a settled job gets its card broadcast (retrying a failed update); a job with
 * a live run is left to it; any other job is probed and settled (model, error
 * or timeout), and one that lost its run before reaching the generator is
 * started once more. Runs from the cron, every two minutes.
 */
export async function sweepTeamsForge(overrides = {}) {
	const deps = depsWith(overrides);
	const begun = Date.now();
	const report = { checked: 0, settled: 0, broadcast: 0, live: 0, redispatched: 0, pending: 0, dropped: 0, errors: 0 };
	for (const key of await activeKeys()) {
		if (Date.now() - begun > SWEEP_BUDGET_MS) break;
		report.checked += 1;
		try {
			const record = await loadJob(key);
			if (!record) {
				await removeActive(key);
				report.dropped += 1;
				continue;
			}
			if (settled(record)) {
				await broadcastSettled(record, deps);
				report.broadcast += 1;
				continue;
			}
			if (await runAlive(key, deps.now())) {
				report.live += 1;
				continue;
			}
			const next = await advanceJob(record, deps, SWEEP_PROBE_MS);
			if (settled(next)) {
				await broadcastSettled(next, deps);
				report.settled += 1;
			} else if (!next.jobId && deps.now() - next.createdAt > REDISPATCH_AFTER_MS && (await claimOnce('redispatch', key))) {
				await cacheDel(runLockKey(key)).catch(() => {});
				await deps.dispatch(key, next.origin);
				report.redispatched += 1;
			} else {
				report.pending += 1;
			}
		} catch (err) {
			report.errors += 1;
			console.warn(`[teams-forge] sweep of ${key} failed: ${err?.message || err}`);
		}
	}
	return report;
}

/**
 * Start runTeamsForge for `key` in its own request to this service. Resolves
 * once the run endpoint has accepted it (its 202 headers), never waiting for
 * the generation; the run's connection stays open until the job settles. With
 * no CRON_SECRET to authenticate that request (a bare dev box) the run starts
 * in this process instead.
 */
export async function dispatchRun(key, origin, { fetchImpl = fetch, env = process.env } = {}) {
	const secret = String(env.CRON_SECRET || '').trim();
	const local = () => {
		runTeamsForge(key).catch((err) => console.error(`[teams-forge] run ${key} failed: ${err?.message || err}`));
		return 'local';
	};
	if (!secret || !origin) return local();
	const ac = new AbortController();
	const timer = setTimeout(() => ac.abort(), DISPATCH_HEADER_MS);
	try {
		const res = await fetchImpl(`${origin}${RUN_PATH}`, {
			method: 'POST',
			headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
			body: JSON.stringify({ key }),
			signal: ac.signal,
		});
		clearTimeout(timer);
		if (res.status !== 202) {
			await res.text().catch(() => '');
			console.warn(`[teams-forge] run endpoint answered ${res.status} for ${key}; running in process`);
			return local();
		}
		// Drain the open response in the background so the run's connection stays
		// up for its whole life; cancelling it would end the run's request.
		res.text().catch(() => {});
		return 'remote';
	} catch (err) {
		clearTimeout(timer);
		console.warn(`[teams-forge] run endpoint unreachable for ${key} (${err?.message || err}); running in process`);
		return local();
	}
}
