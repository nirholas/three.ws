// The one place that decides who rigs a model and what a rig job is worth.
//
// auto_rig_model on /mcp/3d (api/_mcp3d/tools/studio.js) starts and polls its
// jobs through this. Rigger order: the rig worker (GCP_UNIRIG_URL), then the
// free Space lane while its daily GPU quota lasts, then a paid Replicate rigger
// when REPLICATE_RERIG_MODEL is set. The limits are the ones
// POST /api/forge?action=rig applies, on the same buckets: a signed-in account
// has one rig allowance wherever it asks from.
//
// Not used by the x402 pipeline (pipeline.js) or by background rigging
// (auto-rig.js, reconstruct-finalize.js). Those must not spend the free quota
// people rig with, so they keep their own provider choice.

import { createRegenProvider as createGcpProvider } from '../_providers/gcp.js';
import { createRegenProvider as createReplicateProvider } from '../_providers/replicate.js';
import { createHfToolProvider, laneCooldownSeconds, readHandoff, saveHandoff } from '../_providers/hf-tools.js';
import { chargeSubjectGeneration, refundSubjectGeneration } from './acting-for.js';
import { acquireLock } from './cache.js';
import { createEditProvider, isHfToolJob } from './edit-provider.js';
import { noteGenerationCharge, recordChargeForJob, refundFailedGeneration } from './forge-charge-ledger.js';
import { decodeJobToken, encodeJobToken } from './forge-job-token.js';
import {
	UNREACHABLE_COOLDOWN_SECONDS,
	UNREACHABLE_REASON,
	laneUnreachable,
	markLaneUnhealthy,
} from './forge-lane-health.js';
import { SCALE_LIMITS, dailyPaidAllowed, dailyPaidRefund } from './forge-scale.js';
import { createCreation, findByJobAnyClient, hashClient, markFailed, materializeCreation } from './forge-store.js';
import { fetchProviderGlbBuffer } from './provider-result-url.js';
import { cdnUrl, keyFromPublicUrl, putObject } from './r2.js';
import { limits } from './rate-limit.js';

// The lane id the health report and api/forge.js give the rig worker.
const RIG_LANE_ID = 'rig';
const HANDOFF_LOCK_S = 3600;
// A handoff still "submitting" after this died with its process.
const HANDOFF_SUBMIT_MS = 60_000;
const MAX_SUBMIT_TRIES = 3;

const RIG_FAILED = 'the rigger could not finish this model. A single figure standing in a T-pose or A-pose works best';

function secondsUntil(resetAt) {
	return Math.max(1, Math.ceil((Number(resetAt) - Date.now()) / 1000) || 60);
}

/** The paid rigger, or null unless a model for it is configured. */
function replicateRigger() {
	try {
		const provider = createReplicateProvider();
		return provider.supportsMode('rerig') ? provider : null;
	} catch {
		return null;
	}
}

/**
 * The rigger the next job goes to.
 *
 * @returns {Promise<{ lane: 'worker'|'space'|'replicate', provider: object }
 *   | { lane: null, retryAfter: number }
 *   | { lane: null, retryAfter: null }>}
 *   No lane with a `retryAfter`: riggers exist and the free quota is spent.
 *   No lane without one: this deployment has no rigger at all.
 */
export async function pickRigger() {
	const workerDown = await laneUnreachable(RIG_LANE_ID).catch(() => false);
	try {
		const edit = createEditProvider({ workerDown });
		const lane = edit.laneFor('rerig');
		if (lane) return { lane, provider: edit };
	} catch {
		// Neither a worker nor a free lane: the paid rigger, if there is one.
	}
	const replicate = replicateRigger();
	if (replicate) return { lane: 'replicate', provider: replicate };
	return { lane: null, retryAfter: laneCooldownSeconds('rerig') || null };
}

/**
 * Charge one rig: the account's hourly allowance, the X user a service account
 * acts for, the platform's hourly breaker, then the account's daily allowance.
 * Whatever was charged before a refusal is handed back.
 *
 * @param {{ account: string, actingFor?: string|null }} who `user:<id>` for a signed-in account
 * @returns {Promise<{ ok: true, note: object, refund: (opts?: { ran?: boolean }) => Promise<void> }
 *   | { ok: false, limit: 'account'|'subject'|'capacity'|'daily', retryAfter: number }>}
 *   `refund({ ran: true })` keeps the platform breaker's hit: a rigger that was
 *   called may have spent.
 */
export async function chargeRig({ account, actingFor = null }) {
	const taken = [];
	const giveBack = () => Promise.all(taken.map((undo) => Promise.resolve().then(undo).catch(() => {})));

	const hourly = await limits.mcp3dGenerate(account);
	if (!hourly.success) return { ok: false, limit: 'account', retryAfter: secondsUntil(hourly.reset) };
	taken.push(() => limits.mcp3dGenerateRefund(account));

	let subject = null;
	if (actingFor) {
		const charged = await chargeSubjectGeneration(actingFor);
		if (!charged.ok) {
			await giveBack();
			return { ok: false, limit: 'subject', retryAfter: charged.retryAfter };
		}
		subject = charged.bucketId;
		taken.push(() => refundSubjectGeneration(subject));
	}

	const platform = await limits.mcp3dGenerateGlobal();
	if (!platform.success) {
		await giveBack();
		return { ok: false, limit: 'capacity', retryAfter: secondsUntil(platform.reset) };
	}

	const daily = await dailyPaidAllowed(account, { limit: SCALE_LIMITS.paidDailyPerClient });
	if (!daily.ok) {
		taken.push(() => limits.mcp3dGenerateGlobalRefund());
		await giveBack();
		return { ok: false, limit: 'daily', retryAfter: secondsUntil(daily.resetAt) };
	}
	taken.push(() => dailyPaidRefund(account));

	const note = {};
	noteGenerationCharge(note, { hourly: { key: account, free: false }, dailyKey: account, ...(subject ? { subject } : {}) });
	return {
		ok: true,
		note,
		refund: async ({ ran = false } = {}) => {
			if (!ran) taken.push(() => limits.mcp3dGenerateGlobalRefund());
			await giveBack();
		},
	};
}

function rigBusy(retryAfter) {
	return Object.assign(new Error('rigging is busy'), { code: 'rig_busy', retryAfter });
}

/**
 * Submit a model to the first rigger that takes it and record the job.
 *
 * The lane can change under a request: the worker turns out to be unreachable,
 * or another job spends the last of the Space's quota. Then the next lane is
 * asked. Throws `rig_busy` (with `retryAfter`) or `rig_unconfigured` when none
 * is left, and the rigger's own error otherwise.
 *
 * @param {{ sourceUrl: string, subject?: string|null, account: string, userId?: string|null,
 *   actingFor?: string|null, note?: object }} job
 * @returns {Promise<{ jobId: string, creationId: string|null, eta: number|null, lane: string }>}
 */
export async function submitRig({ sourceUrl, subject = null, account, userId = null, actingFor = null, note = null }) {
	for (let attempt = 1; ; attempt += 1) {
		const { lane, provider, retryAfter } = await pickRigger();
		if (!lane) {
			if (retryAfter) throw rigBusy(retryAfter);
			throw Object.assign(new Error('no rigger is configured'), { code: 'rig_unconfigured' });
		}
		let job;
		try {
			// The subject is a hint only our own worker reads. A Replicate model
			// checks its input against a schema that has no such field.
			const params = subject && lane !== 'replicate' ? { subject } : {};
			job = await provider.submit({ mode: 'rerig', sourceUrl, params });
		} catch (err) {
			const laneGone = err?.code === 'mode_unconfigured' || err?.frontEndRefusal;
			if (err?.frontEndRefusal) {
				console.warn('[rig] the rig worker is unreachable; pausing it and trying the next rigger');
				await markLaneUnhealthy(RIG_LANE_ID, UNREACHABLE_COOLDOWN_SECONDS, UNREACHABLE_REASON);
			}
			if (laneGone && attempt < MAX_SUBMIT_TRIES) continue;
			throw err;
		}
		if (note) await recordChargeForJob(note, chargeId(job.extJobId));
		const creationId = await createCreation({
			clientKey: hashClient(account),
			userId,
			prompt: 'auto-rig',
			replicateJobId: job.extJobId,
			// The finalizer cron reads a row with no backend as a Replicate job. A
			// Space job looked up there comes back "not found" and is failed while
			// it is still running, so it is filed under the rig lane.
			backend: lane === 'space' ? RIG_LANE_ID : null,
			actingFor,
		});
		return {
			jobId: lane === 'replicate' ? encodeJobToken({ provider: 'replicate', kind: 'rig', taskId: job.extJobId }) : job.extJobId,
			creationId,
			eta: typeof job.eta === 'number' ? job.eta : null,
			lane,
		};
	}
}

const chargeId = (extJobId) => `rig:${extJobId}`;

function workerMode(extJobId) {
	try {
		return JSON.parse(Buffer.from(String(extJobId), 'base64url').toString('utf8'))?.mode || null;
	} catch {
		return null;
	}
}

/**
 * Which rigger a job id belongs to, or null when it is not a rig job. Takes the
 * ids submitRig hands out and the ones POST /api/forge?action=rig hands out for
 * worker and Space jobs.
 */
export function rigJobRef(jobId) {
	const token = decodeJobToken(jobId);
	if (token?.provider === 'replicate' && token.kind === 'rig') return { lane: 'replicate', extJobId: token.taskId };
	if (token && token.provider !== 'gcp') return null;
	const extJobId = token ? token.taskId : jobId;
	if (isHfToolJob(extJobId)) return { lane: 'space', extJobId };
	return workerMode(extJobId) === 'rerig' ? { lane: 'worker', extJobId } : null;
}

const handoffs = new Map(); // extJobId -> Promise, so polls at once share one submit

// Where a Space job that ran out of quota continues: a Replicate id, 'pending'
// while it is being submitted, or null when it ends here.
function continueOnReplicate(extJobId) {
	let running = handoffs.get(extJobId);
	if (!running) {
		running = handOff(extJobId).finally(() => handoffs.delete(extJobId));
		handoffs.set(extJobId, running);
	}
	return running;
}

function settleHandoff(handoff) {
	if (handoff?.state === 'submitted') return handoff.extJobId;
	return handoff?.state === 'submitting' && Date.now() - handoff.at < HANDOFF_SUBMIT_MS ? 'pending' : null;
}

async function handOff(extJobId) {
	const job = await readHandoff(extJobId);
	if (!job) return null;
	if (job.handoff) return settleHandoff(job.handoff);
	const replicate = replicateRigger();
	if (!replicate) return null;
	if (!(await acquireLock(`rig:handoff:${extJobId}`, HANDOFF_LOCK_S))) {
		// Another process has it. What it recorded is beside the job's outputs.
		const theirs = await readHandoff(extJobId, { fresh: true });
		return theirs?.handoff ? settleHandoff(theirs.handoff) : 'pending';
	}
	await saveHandoff(extJobId, { state: 'submitting', at: Date.now() });
	try {
		const next = await replicate.submit({ mode: 'rerig', sourceUrl: job.sourceUrl, params: {} });
		await saveHandoff(extJobId, { state: 'submitted', extJobId: next.extJobId });
		return next.extJobId;
	} catch (err) {
		console.warn(`[rig] ${extJobId} ran out of free quota and the paid rigger refused it: ${err?.message || err}`);
		await saveHandoff(extJobId, { state: 'failed' });
		return null;
	}
}

async function replicateStatus(extJobId) {
	let provider;
	try {
		provider = createReplicateProvider();
	} catch {
		return { status: 'failed', error: 'the rigger that ran this job is no longer configured' };
	}
	return provider.status(extJobId);
}

async function laneStatus({ lane, extJobId }) {
	if (lane === 'worker') {
		let gcp;
		try {
			gcp = createGcpProvider();
		} catch {
			return { status: 'failed', error: 'the rigger that ran this job is no longer configured' };
		}
		return gcp.status(extJobId);
	}
	if (lane === 'replicate') return replicateStatus(extJobId);
	const state = await createHfToolProvider().status(extJobId);
	if (state.status !== 'failed' || state.errorKind !== 'quota') return state;
	const next = await continueOnReplicate(extJobId);
	if (next === 'pending') return { status: 'queued' };
	return next ? replicateStatus(next) : state;
}

// What the caller is told about a failed rig. A hosted rigger's own words can
// name the vendor, its quota page or a task id, so they go to the log only.
function explainFailure(lane, state) {
	if (state.errorKind === 'quota') {
		return { status: 'failed', errorKind: 'quota', retryAfter: state.retryAfter || laneCooldownSeconds('rerig') || 3600 };
	}
	if (state.error === 'malformed job id') return { status: 'failed', error: 'malformed ext_job_id' };
	if (lane === 'worker' || state.code === 'hf_job_missing') return state;
	return { status: 'failed', error: RIG_FAILED };
}

// Store the rigged model for good, the way a finished Forge rig is stored: on
// the job's creation row. Without a row (no database) it is copied to our bucket.
async function keepRig({ extJobId, row, glbUrl }) {
	if (row) {
		const kept = await materializeCreation({
			replicateJobId: extJobId,
			clientKey: row.client_key,
			glbUrl,
			quality: true,
			rejectInvalidModel: true,
		});
		if (kept?.invalidModel) return { invalid: kept.error || 'the rigger returned a file that is not a model' };
		if (kept?.glbUrl) return { glbUrl: kept.glbUrl, durable: true };
	}
	// A Space job's output is already in our bucket (api/_providers/hf-tools.js).
	if (keyFromPublicUrl(glbUrl)) return { glbUrl, durable: true };
	try {
		const key = `forge/rigs/${hashClient(`rig:${extJobId}`).slice(0, 40)}.glb`;
		await putObject({ key, body: await fetchProviderGlbBuffer(glbUrl), contentType: 'model/gltf-binary', metadata: { source: 'auto-rig' } });
		return { glbUrl: cdnUrl(key), durable: true };
	} catch (err) {
		console.warn(`[rig] could not store the result of ${extJobId}, handing out the rigger's own link: ${err?.message || err}`);
		return { glbUrl, durable: false };
	}
}

/**
 * Poll a rig job (a rigJobRef). A finished one comes back stored, with a link
 * that outlives the job; a failed one has had its charge handed back.
 *
 * @returns {Promise<{ status: 'queued'|'running' }
 *   | { status: 'done', resultGlbUrl: string, rigged: true, durable: boolean, creationId: string|null }
 *   | { status: 'failed', error?: string, errorKind?: 'quota', retryAfter?: number, code?: string }>}
 */
export async function rigJobStatus({ lane, extJobId }) {
	const state = await laneStatus({ lane, extJobId });
	let failure = null;
	if (state.status === 'done' && state.resultGlbUrl) {
		const row = await findByJobAnyClient({ replicateJobId: extJobId });
		const kept = await keepRig({ extJobId, row, glbUrl: state.resultGlbUrl });
		if (!kept.invalid) {
			return { status: 'done', resultGlbUrl: kept.glbUrl, rigged: true, durable: kept.durable, creationId: row?.id ?? null };
		}
		failure = { raw: kept.invalid, told: { status: 'failed', error: RIG_FAILED } };
	} else if (state.status === 'failed') {
		failure = { raw: state.error, told: explainFailure(lane, state) };
	}
	if (!failure) return state;

	console.warn(`[rig] ${lane} job ${extJobId} failed: ${failure.raw}`);
	await refundFailedGeneration(chargeId(extJobId), failure.raw);
	const row = await findByJobAnyClient({ replicateJobId: extJobId });
	if (row && row.status !== 'failed') {
		await markFailed({ replicateJobId: extJobId, clientKey: row.client_key, error: failure.raw });
	}
	return failure.told;
}
