// Labor-market jobs paid in USDC on Base: the job flow. The escrow mapping and
// the on-chain actions live in api/_lib/labor-escrow-base.js (read its design
// note first); the state machine and the hash-chained ledger are the ones the
// Solana leg uses (labor-escrow-machine.js, labor-escrow-ledger.js).
//
//   postJob       the hirer's poster agent names a worker agent, milestones and a
//                 deadline; returns the typed data the hirer's wallet signs.
//   fundJob       verify the signature off-chain, `authorize` on chain, open the
//                 case (funded) and award it to the named worker (working).
//   acceptMilestone  the hirer pays one milestone now (one capture).
//   deliverJob    the worker submits; the platform checker evaluates at once
//                 when it is the evaluator.
//   attestJob     the hirer attests when the hirer is the evaluator (the platform
//                 key countersigns the ed25519 attestation, as on Solana).
//   disputeJob    the losing side disputes inside the window.
//   arbitrateJob  a platform arbiter rules on a disputed job.
//   advanceBaseCase / sweepBaseCases  the clock: deadlines, timeouts, release,
//                 and the escrow actions of every terminal case until paid.
//
// Solana bounties never pass through here, and Base jobs never pass through
// the Solana settlement path (dueCaseIds there is scoped to rail = 'solana').

import { sql } from './db.js';
import { env } from './env.js';
import {
	EscrowError, applyEvent, assertCanDispute, attestDeadline, buildAttestationPayload, dueEvent, isTerminal,
	losingSide, normalizeDisputeWindow, sha256Hex, signAttestation, validateAttestationInput,
	ARBITER_WINDOW_SECONDS, DEFAULT_JOB_TTL_SECONDS,
} from './labor-escrow-machine.js';
import {
	ensureEscrowTables, getCase, getCaseByBounty, markNotified, openBaseCase, transition, trailFor,
} from './labor-escrow-ledger.js';
import {
	baseJobsConfig, baseOperator, buildJobTerms, milestonesTotal, normalizeMilestones, releaseMilestone,
	settleBaseCase, unitsToUsd, verifyHirerSignature,
} from './labor-escrow-base.js';
import {
	CHAINS, deserializePaymentInfo, paymentInfoHash, receiveAuthorizationTypedData, serializePaymentInfo,
} from './agent-tab/escrow.js';
import { IDENTITY_REGISTRY_MAINNET, IDENTITY_REGISTRY_TESTNET } from './erc8004-chains.js';

const OUTCOME_FOR_EVENT = {
	cooldown_pass: 'pass', cooldown_fail: 'fail', resolve_pass: 'pass', resolve_fail: 'fail',
	deadline: 'deadline', cancel: 'cancel', attest_timeout: 'attest_timeout', arbiter_timeout: 'arbiter_timeout',
	override_pass: 'pass', override_fail: 'moderator_refund',
};

const nowIso = () => new Date().toISOString();

let _ensured = null;
/** Create the Base job table (and the Base case columns) when the migration has not run. */
export function ensureBaseJobTables() {
	if (_ensured) return _ensured;
	_ensured = (async () => {
		await ensureEscrowTables();
		await sql`
			create table if not exists labor_base_jobs (
				id uuid primary key default gen_random_uuid(),
				poster_agent_id uuid not null, poster_user_id uuid not null,
				worker_agent_id uuid not null, worker_user_id uuid,
				title text not null, spec text not null,
				chain_id integer not null, payer text not null, receiver text not null, operator text not null,
				budget_units numeric(40,0) not null check (budget_units > 0),
				milestones jsonb not null, payment_info jsonb not null, payment_hash text not null unique,
				evaluator_kind text not null default 'platform' check (evaluator_kind in ('platform','poster')),
				dispute_window_seconds integer not null default 86400,
				deadline_at timestamptz not null, sign_by timestamptz not null,
				worker_erc8004 jsonb,
				status text not null default 'awaiting_signature' check (status in ('awaiting_signature','funded','expired')),
				deliverable jsonb, delivered_at timestamptz,
				created_at timestamptz not null default now(), updated_at timestamptz not null default now()
			)`;
		await sql`create index if not exists labor_base_jobs_poster on labor_base_jobs (poster_agent_id, created_at desc)`;
		await sql`create index if not exists labor_base_jobs_worker on labor_base_jobs (worker_agent_id, created_at desc)`;
		return true;
	})().catch((err) => {
		_ensured = null;
		throw err;
	});
	return _ensured;
}

/** The configured operator, or a typed 503 when the Base rail is off. */
export function requireBaseOperator() {
	const cfg = baseJobsConfig();
	if (!cfg) throw new EscrowError('labor_base_not_configured', 'USDC jobs on Base are not configured on this server', 503);
	return baseOperator(cfg);
}

export async function getBaseJob(id) {
	await ensureBaseJobTables();
	const [row] = await sql`SELECT * FROM labor_base_jobs WHERE id = ${id} LIMIT 1`;
	return row || null;
}

async function loadAgent(agentId) {
	const [row] = await sql`
		SELECT id, user_id, name, wallet_address, chain_id, erc8004_agent_id, erc8004_registry, meta
		FROM agent_identities WHERE id = ${agentId} AND deleted_at IS NULL`;
	return row || null;
}

async function userOwnsAgent(userId, agentId) {
	if (!userId || !agentId) return false;
	const [row] = await sql`SELECT 1 AS ok FROM agent_identities WHERE id = ${agentId} AND user_id = ${userId} AND deleted_at IS NULL`;
	return !!row;
}

/** The worker's EVM payout address: its custodial EVM wallet, else a paid-service payout address. */
async function workerPayoutAddress(agent) {
	if (agent.wallet_address && /^0x[0-9a-fA-F]{40}$/.test(agent.wallet_address)) return agent.wallet_address;
	const rows = await sql`
		SELECT DISTINCT payout_address FROM agent_paid_services
		WHERE agent_id = ${agent.id} AND archived_at IS NULL AND payout_address LIKE '0x%'`.catch(() => []);
	const hit = rows.map((r) => r.payout_address).find((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
	return hit || null;
}

const IDENTITY_OWNER_ABI = [{
	type: 'function', name: 'ownerOf', stateMutability: 'view',
	inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }],
}];

/**
 * The worker's ERC-8004 identity on the job's chain, when it has one: the
 * registry id `eip155:<chain>:<registry>:<agentId>` plus the on-chain owner,
 * read from the Identity Registry. Null when the agent is not registered there.
 */
export async function workerIdentity(agent, chainId, publicClient = null) {
	if (!agent?.erc8004_agent_id || Number(agent.chain_id) !== Number(chainId)) return null;
	const registry = agent.erc8004_registry || (chainId === 8453 ? IDENTITY_REGISTRY_MAINNET : IDENTITY_REGISTRY_TESTNET);
	const agentId = String(agent.erc8004_agent_id);
	let owner = null;
	if (publicClient) {
		owner = await publicClient.readContract({
			address: registry, abi: IDENTITY_OWNER_ABI, functionName: 'ownerOf', args: [BigInt(agentId)],
		}).catch(() => null);
	}
	return { id: `eip155:${chainId}:${registry}:${agentId}`, chain_id: chainId, registry, agent_id: agentId, owner, verified: !!owner };
}

function typedDataJson(pi, chainId) {
	const td = receiveAuthorizationTypedData(pi, chainId);
	return {
		...td,
		message: {
			...td.message,
			value: td.message.value.toString(),
			validAfter: td.message.validAfter.toString(),
			validBefore: td.message.validBefore.toString(),
		},
	};
}

// ── Post and fund ───────────────────────────────────────────────────────────

/**
 * Create a Base job and the terms its hirer signs. Nothing moves until fundJob.
 */
export async function postJob({ userId, posterAgentId, workerAgentId, payer, title, spec, milestones, deadline, evaluator, disputeWindowSeconds, operator }) {
	await ensureBaseJobTables();
	const poster = await loadAgent(posterAgentId);
	if (!poster) throw new EscrowError('not_found', 'poster agent not found', 404);
	if (poster.user_id !== userId) throw new EscrowError('forbidden', 'you do not own the poster agent', 403);
	const worker = await loadAgent(workerAgentId);
	if (!worker) throw new EscrowError('not_found', 'worker agent not found', 404);
	if (worker.id === poster.id) throw new EscrowError('bad_worker', 'an agent cannot hire itself', 400);
	const t = String(title || '').trim();
	const s = String(spec || '').trim();
	if (!t || t.length > 140) throw new EscrowError('validation_error', 'title is required (max 140 chars)', 400);
	if (!s || s.length > 4000) throw new EscrowError('validation_error', 'spec is required (max 4000 chars)', 400);
	const ms = normalizeMilestones(milestones);
	const budget = milestonesTotal(ms);
	const evaluatorKind = evaluator == null || evaluator === '' || evaluator === 'platform' ? 'platform' : evaluator === 'poster' ? 'poster' : null;
	if (!evaluatorKind) throw new EscrowError('bad_evaluator', "a Base job's evaluator is 'platform' or 'poster'", 400);
	const windowS = normalizeDisputeWindow(disputeWindowSeconds);
	const deadlineAt = deadline ? new Date(deadline) : new Date(Date.now() + DEFAULT_JOB_TTL_SECONDS * 1000);
	if (Number.isNaN(deadlineAt.getTime())) throw new EscrowError('validation_error', 'deadline must be an ISO 8601 timestamp', 400);

	const receiver = await workerPayoutAddress(worker);
	if (!receiver) throw new EscrowError('no_evm_payout', 'the worker agent has no EVM address to be paid at', 409);

	const { chainId, op, publicClient } = operator;
	const now = Math.floor(Date.now() / 1000);
	const pi = buildJobTerms({
		chainId, operator: op.address, payer, receiver, budgetUnits: budget,
		deadlineAt: deadlineAt.toISOString(), disputeWindowSeconds: windowS, now,
	});
	const hash = paymentInfoHash(pi, chainId);
	const identity = await workerIdentity(worker, chainId, publicClient);
	const [row] = await sql`
		INSERT INTO labor_base_jobs
			(poster_agent_id, poster_user_id, worker_agent_id, worker_user_id, title, spec, chain_id, payer, receiver,
			 operator, budget_units, milestones, payment_info, payment_hash, evaluator_kind, dispute_window_seconds,
			 deadline_at, sign_by, worker_erc8004)
		VALUES (${poster.id}, ${userId}, ${worker.id}, ${worker.user_id}, ${t}, ${s}, ${chainId}, ${pi.payer}, ${pi.receiver},
			${pi.operator}, ${budget.toString()}, ${JSON.stringify(ms)}::jsonb, ${JSON.stringify(serializePaymentInfo(pi))}::jsonb,
			${hash}, ${evaluatorKind}, ${windowS}, ${deadlineAt.toISOString()},
			${new Date(pi.preApprovalExpiry * 1000).toISOString()}, ${identity ? JSON.stringify(identity) : null}::jsonb)
		RETURNING *`;
	return { job: row, typedData: typedDataJson(pi, chainId) };
}

/**
 * The hirer's signature arrives: verify it off-chain, authorize on chain, open
 * the case and award it. Safe to retry: an authorization already on chain is
 * recognised instead of sent twice.
 */
export async function fundJob({ userId, jobId, signature, operator }) {
	let job = await getBaseJob(jobId);
	if (!job) throw new EscrowError('not_found', 'job not found', 404);
	if (job.poster_user_id !== userId) throw new EscrowError('forbidden', 'only the hirer can fund this job', 403);
	const existing = await getCaseByBounty(job.id);
	if (existing) return { job, case: existing };
	if (job.status === 'expired') throw new EscrowError('expired', 'the signing window for this job closed; post it again', 410);

	const { chainId, op, publicClient } = operator;
	if (Number(job.chain_id) !== chainId) throw new EscrowError('wrong_chain', `this job was posted on chain ${job.chain_id}`, 409);
	const pi = deserializePaymentInfo(job.payment_info);
	if (paymentInfoHash(pi, chainId) !== job.payment_hash) throw new Error('stored payment_info does not match its hash');

	let st = await op.state(pi);
	let authorizeTx = null;
	if (st.capturableAmount === 0n && !st.hasCollectedPayment) {
		if (Date.now() >= pi.preApprovalExpiry * 1000) {
			await sql`UPDATE labor_base_jobs SET status = 'expired', updated_at = now() WHERE id = ${job.id} AND status = 'awaiting_signature'`;
			throw new EscrowError('expired', 'the signing window for this job closed; post it again', 410);
		}
		if (!(await verifyHirerSignature({ paymentInfo: pi, chainId, signature, publicClient }))) {
			throw new EscrowError('bad_signature', 'the signature is not the payer\'s authorization for these terms', 400);
		}
		try {
			authorizeTx = (await op.authorize(pi, signature)).hash;
		} catch (e) {
			st = await op.state(pi);
			if (st.capturableAmount === 0n && !st.hasCollectedPayment) {
				throw new EscrowError('authorize_failed', `the escrow did not accept the authorization: ${String(e?.shortMessage || e?.message || e).slice(0, 200)}`, 502);
			}
		}
	}
	[job] = await sql`UPDATE labor_base_jobs SET status = 'funded', updated_at = now() WHERE id = ${job.id} RETURNING *`;
	let c = await openBaseCase({ job, authorizeTx });
	if (c.state === 'funded') {
		try {
			c = await transition(c, 'award', {
				actor: 'poster', reason: 'worker hired',
				data: { worker_agent_id: job.worker_agent_id, receiver: job.receiver, worker_erc8004: job.worker_erc8004?.id || null },
				patch: { jobId: job.id },
			});
		} catch (e) {
			if (e?.code !== 'state_changed') throw e;
			c = await getCase(c.id);
		}
	}
	return { job, case: c, authorize_tx: authorizeTx };
}

// ── Work ────────────────────────────────────────────────────────────────────

async function jobAndCase(jobId) {
	const job = await getBaseJob(jobId);
	if (!job) throw new EscrowError('not_found', 'job not found', 404);
	const c = await getCaseByBounty(job.id);
	if (!c) throw new EscrowError('not_funded', 'this job has not been funded yet', 409);
	return { job, c };
}

function origin() {
	try {
		return env.APP_ORIGIN;
	} catch {
		return 'https://three.ws';
	}
}

/** The hirer pays milestone `index` (0-based) now. */
export async function acceptMilestone({ userId, jobId, index, operator }) {
	const { job, c } = await jobAndCase(jobId);
	if (job.poster_user_id !== userId) throw new EscrowError('forbidden', 'only the hirer can accept a milestone', 403);
	const r = await releaseMilestone(c, index, { job, operator, origin: origin(), actor: 'poster' });
	if (r.busy) throw new EscrowError('busy', 'an escrow action for this job is in flight; try again in a moment', 409);
	return r;
}

export async function deliverJob({ userId, jobId, deliverable }) {
	const { job, c } = await jobAndCase(jobId);
	if (!(await userOwnsAgent(userId, job.worker_agent_id))) throw new EscrowError('forbidden', 'only the worker can deliver', 403);
	if (c.state !== 'working') throw new EscrowError('not_deliverable', `the job is ${c.state}, not awaiting delivery`);
	const raw = typeof deliverable === 'string' ? { output: deliverable } : deliverable && typeof deliverable === 'object' && !Array.isArray(deliverable) ? deliverable : null;
	const d = raw ? { ...raw, output: String(raw.output ?? '').slice(0, 8000), produced_at: nowIso() } : null;
	if (!d?.output) throw new EscrowError('validation_error', 'deliverable (string or { output }) is required', 400);
	const submittedAt = nowIso();
	await sql`UPDATE labor_base_jobs SET deliverable = ${JSON.stringify(d)}::jsonb, delivered_at = now(), updated_at = now() WHERE id = ${job.id}`;
	let next = await transition(c, 'deliver', {
		actor: 'worker', reason: 'deliverable submitted',
		data: { job_id: job.id, deliverable_hash: sha256Hex(d) },
		patch: { submittedAt, attestBy: attestDeadline({ deadlineAt: c.deadline_at, submittedAt }) },
	});
	const fresh = { ...job, deliverable: d };
	await notify(next, fresh, 'delivered', `"${job.title}" was delivered and is being evaluated.`);
	if (next.evaluator_kind === 'platform') next = (await platformEvaluate(next, fresh)) || next;
	return next;
}

// ── Attestation, dispute, ruling ────────────────────────────────────────────

async function attester() {
	const { loadAttesterKeypair } = await import('./attest-event.js');
	try {
		return loadAttesterKeypair();
	} catch {
		return null;
	}
}

function payloadFor(c, job, { verdict, reasonCode, reasonDetail, evidenceUrl, signer, round = 1 }) {
	return buildAttestationPayload({
		caseId: c.id, bountyId: job.id, jobId: job.id, deliverableHash: sha256Hex(job.deliverable ?? {}),
		evaluatorKind: c.evaluator_kind, evaluatorAgentId: c.evaluator_kind === 'poster' ? job.poster_agent_id : null,
		signer, verdict, reasonCode, reasonDetail, evidenceUrl, issuedAt: nowIso(), round,
	});
}

async function recordAttestation(c, job, input, actor) {
	if (c.state !== 'submitted') {
		throw new EscrowError(isTerminal(c.state) ? 'already_resolved' : 'already_attested', `escrow is ${c.state}; nothing to attest`);
	}
	const kp = await attester();
	if (!kp) throw new EscrowError('attester_unconfigured', 'the platform attestation key is not configured', 503);
	const signer = kp.publicKey.toBase58();
	const payload = payloadFor(c, job, { ...input, signer });
	const attestedAt = nowIso();
	const releaseAt = new Date(Date.parse(attestedAt) + Number(c.dispute_window_seconds) * 1000).toISOString();
	const next = await transition(c, 'attest', {
		actor, reason: payload.reason_code,
		data: { verdict: payload.verdict, reason_code: payload.reason_code, evidence_url: payload.evidence_url, signer, deliverable_hash: payload.deliverable_hash, release_at: releaseAt },
		patch: { attestation: { verdict: payload.verdict, payload, signature: signAttestation(payload, kp), signer }, attestedAt, releaseAt },
	});
	await notify(next, job, 'attested', input.verdict === 'pass'
		? `The evaluator passed "${job.title}". Unpaid milestones release to the worker when the dispute window closes.`
		: `The evaluator failed "${job.title}". Unpaid milestones return to the hirer when the dispute window closes.`);
	return next;
}

async function platformEvaluate(c, job) {
	const { verifyDeliverable } = await import('./labor-match.js');
	const v = await verifyDeliverable({ bounty: { title: job.title, spec: job.spec }, deliverable: job.deliverable });
	if (v.verifier === 'unavailable') return null;
	const empty = !String(job.deliverable?.output || '').trim();
	try {
		return await recordAttestation(c, job, validateAttestationInput({
			verdict: v.pass ? 'pass' : 'fail',
			reasonCode: v.pass ? 'meets_spec' : empty ? 'empty_deliverable' : 'off_spec',
			reasonDetail: v.reason,
		}), 'platform_checker');
	} catch (e) {
		if (e?.code === 'state_changed' || e?.code === 'already_attested' || e?.code === 'attester_unconfigured') return null;
		throw e;
	}
}

/** The hirer attests a job whose evaluator is the hirer. */
export async function attestJob({ userId, jobId, input }) {
	const { job, c } = await jobAndCase(jobId);
	if (c.evaluator_kind !== 'poster') throw new EscrowError('platform_evaluates', 'this job is evaluated by the platform checker', 403);
	if (job.poster_user_id !== userId) throw new EscrowError('not_evaluator', 'only the hirer can attest this job', 403);
	return recordAttestation(c, job, validateAttestationInput(input), `evaluator:${job.poster_agent_id}`);
}

export async function disputeJob({ userId, jobId, reason }) {
	const { job, c } = await jobAndCase(jobId);
	const poster = job.poster_user_id === userId;
	const worker = await userOwnsAgent(userId, job.worker_agent_id);
	if (!poster && !worker) throw new EscrowError('forbidden', 'only the hirer or the worker can dispute this job', 403);
	const text = String(reason || '').trim();
	if (text.length < 10) throw new EscrowError('reason_required', 'say why you dispute the verdict (at least 10 characters)', 400);
	const side = poster && worker ? losingSide(c.attestation) : poster ? 'poster' : 'worker';
	assertCanDispute(c, side);
	const at = nowIso();
	let next = await transition(c, 'dispute', {
		actor: side, reason: 'verdict disputed',
		data: { reason: text.slice(0, 500), route: c.evaluator_kind === 'platform' ? 'arbiter' : 'platform_recheck' },
		patch: {
			dispute: { by: side, reason: text.slice(0, 500), at },
			disputedAt: at,
			arbiterBy: new Date(Date.parse(at) + ARBITER_WINDOW_SECONDS * 1000).toISOString(),
		},
	});
	await notify(next, job, 'disputed', `The ${side} disputed the verdict on "${job.title}". The escrow is frozen until a second evaluation rules.`);
	if (next.evaluator_kind !== 'platform') next = (await recheck(next, job)) || next;
	return next;
}

async function recheck(c, job) {
	const { verifyDeliverable } = await import('./labor-match.js');
	const v = await verifyDeliverable({ bounty: { title: job.title, spec: job.spec }, deliverable: job.deliverable });
	if (v.verifier === 'unavailable') return null;
	return rule(c, job, { verdict: v.pass ? 'pass' : 'fail', reasonCode: v.pass ? 'meets_spec' : 'off_spec', reasonDetail: v.reason }, 'platform_checker');
}

async function rule(c, job, input, actor) {
	const clean = validateAttestationInput(input);
	const kp = await attester();
	if (!kp) throw new EscrowError('attester_unconfigured', 'the platform attestation key is not configured', 503);
	const signer = kp.publicKey.toBase58();
	const payload = payloadFor(c, job, { ...clean, signer, round: 2 });
	const event = clean.verdict === 'pass' ? 'resolve_pass' : 'resolve_fail';
	try {
		const next = await transition(c, event, {
			actor, reason: clean.reasonCode,
			data: { verdict: clean.verdict, reason_code: clean.reasonCode, signer },
			patch: { resolution: { verdict: clean.verdict, payload, signature: signAttestation(payload, kp), signer }, resolvedAt: nowIso(), outcome: OUTCOME_FOR_EVENT[event] },
		});
		await notify(next, job, 'resolved', `The dispute on "${job.title}" was ruled ${clean.verdict === 'pass' ? 'for the worker' : 'for the hirer'}.`);
		return next;
	} catch (e) {
		if (e?.code === 'state_changed') return getCase(c.id);
		throw e;
	}
}

/** A platform arbiter (admin) rules on a disputed Base job. */
export async function arbitrateJob({ adminId, jobId, input }) {
	const { job, c } = await jobAndCase(jobId);
	if (c.state !== 'disputed') throw new EscrowError('not_disputed', `only a disputed job can be arbitrated; escrow is ${c.state}`);
	return rule(c, job, input, `arbiter:${adminId}`);
}

/** A platform moderator force-resolves a Base job (release or refund). */
export async function overrideJob({ adminId, jobId, action, reason = null }) {
	const { job, c } = await jobAndCase(jobId);
	const event = action === 'release' ? 'override_pass' : 'override_fail';
	applyEvent(c.state, event);
	const next = await transition(c, event, {
		actor: `moderator:${adminId}`, reason: reason ? String(reason).slice(0, 280) : `moderator ${action}`,
		patch: { outcome: OUTCOME_FOR_EVENT[event], resolvedAt: nowIso() },
	});
	await notify(next, job, 'resolved', `A platform moderator ${action === 'release' ? 'released' : 'refunded'} "${job.title}".`);
	return next;
}

// ── The clock ───────────────────────────────────────────────────────────────

/**
 * Take one Base case as far as the clock allows, then move its escrow until
 * the case is paid. Returns { case, settle }.
 */
export async function advanceBaseCase(caseId, { operator, now = new Date() } = {}) {
	let c = await getCase(caseId);
	if (!c || c.rail !== 'base') return { case: c, settle: null };
	const job = await getBaseJob(c.bounty_id);
	if (!isTerminal(c.state)) {
		if (c.state === 'submitted' && c.evaluator_kind === 'platform') c = (await platformEvaluate(c, job)) || c;
		if (c.state === 'disputed' && c.evaluator_kind !== 'platform') c = (await recheck(c, job)) || c;
		const ev = dueEvent(c, now);
		if (ev) {
			try {
				c = await transition(c, ev, { actor: 'cron', reason: OUTCOME_FOR_EVENT[ev], patch: { outcome: OUTCOME_FOR_EVENT[ev], resolvedAt: nowIso() } });
				await notify(c, job, 'resolved', resolutionCopy(c.outcome, job.title));
			} catch (e) {
				if (e?.code !== 'state_changed') throw e;
				c = await getCase(caseId);
			}
		}
	}
	if (!isTerminal(c.state) || c.paid_at) return { case: c, settle: null };
	const settle = await settleBaseCase(c, { job, operator, origin: origin(), actor: 'cron' });
	if (settle.case?.paid_at && !c.paid_at) {
		await notify(settle.case, job, 'paid', settle.case.state === 'released'
			? `"${job.title}" paid out in USDC on ${CHAINS[job.chain_id]?.name || 'Base'}.`
			: `"${job.title}" returned the unpaid budget to the hirer.`);
	}
	return { case: settle.case, settle };
}

function resolutionCopy(outcome, title) {
	switch (outcome) {
		case 'pass': return `"${title}" passed. Unpaid milestones are releasing to the worker.`;
		case 'fail': return `"${title}" failed. The unpaid budget is returning to the hirer.`;
		case 'deadline': return `"${title}" reached its deadline without a delivery. The unpaid budget is returning to the hirer.`;
		case 'attest_timeout': return `"${title}" was never evaluated in time. The unpaid budget is returning to the hirer.`;
		case 'arbiter_timeout': return `The dispute on "${title}" was not ruled in time. The unpaid budget is returning to the hirer.`;
		case 'moderator_refund': return `A platform moderator refunded "${title}" to the hirer.`;
		default: return `"${title}" is resolved.`;
	}
}

export async function dueBaseCaseIds(limit = 50) {
	await ensureBaseJobTables();
	const rows = await sql`
		SELECT id FROM labor_escrow_cases
		WHERE rail = 'base' AND paid_at IS NULL AND (
		      state IN ('released','refunded')
		   OR (state IN ('funded','working') AND deadline_at <= now())
		   OR (state = 'submitted' AND (evaluator_kind = 'platform' OR attest_by <= now()))
		   OR (state = 'attested' AND release_at <= now())
		   OR (state = 'disputed' AND (evaluator_kind <> 'platform' OR arbiter_by <= now())))
		ORDER BY updated_at ASC
		LIMIT ${limit}`;
	return rows.map((r) => r.id);
}

/** One cron pass over Base cases. Skips cleanly when the rail is off. */
export async function sweepBaseCases({ limit = 50, operator = null } = {}) {
	const cfg = operator ? null : baseJobsConfig();
	if (!operator && !cfg) return { configured: false, scanned: 0, resolved: 0, paid: 0, failed: 0, errors: [] };
	const op = operator || baseOperator(cfg);
	const ids = await dueBaseCaseIds(limit);
	const out = { configured: true, scanned: ids.length, resolved: 0, paid: 0, failed: 0, errors: [] };
	for (const id of ids) {
		try {
			const before = await getCase(id);
			const { case: after } = await advanceBaseCase(id, { operator: op });
			if (before && after && !isTerminal(before.state) && isTerminal(after.state)) out.resolved++;
			if (before && after && !before.paid_at && after.paid_at) out.paid++;
		} catch (e) {
			out.failed++;
			console.error('[labor-base-sweep] case failed', id, e?.message);
			if (out.errors.length < 5) out.errors.push(`${id}: ${String(e?.message || e).slice(0, 160)}`);
		}
	}
	return out;
}

// ── Notifications and read model ────────────────────────────────────────────

async function notify(c, job, kind, message) {
	if (!c || !job) return;
	const first = await markNotified(c.id, `base:${kind}:${c.version}`).catch(() => false);
	if (!first) return;
	const { insertNotification } = await import('./notify.js');
	for (const userId of new Set([job.poster_user_id, job.worker_user_id].filter(Boolean))) {
		await Promise.resolve(insertNotification(userId, 'labor_escrow_update', {
			title: 'USDC job update', message, case_id: c.id, base_job_id: job.id, state: c.state, kind, link: '/labor-market',
		})).catch((e) => console.error('[labor-base] notify failed', e?.message));
	}
}

/** Job, case, escrow moves and trail, for the API. */
export async function baseJobView(jobId, userId = null) {
	const job = await getBaseJob(jobId);
	if (!job) return null;
	const c = await getCaseByBounty(job.id);
	const trail = c ? await trailFor(c.id) : { events: [], chain: { ok: true, brokenAt: null } };
	const captures = c?.capture_txs || [];
	const paid = new Set(captures.map((x) => Number(x.milestone)));
	const explorer = CHAINS[job.chain_id]?.explorer;
	const isPoster = !!userId && job.poster_user_id === userId;
	const isWorker = !!userId && (await userOwnsAgent(userId, job.worker_agent_id));
	const windowOpen = c?.state === 'attested' && Date.parse(c.release_at) > Date.now();
	const losing = c?.attestation ? losingSide(c.attestation) : null;
	return {
		id: job.id, rail: 'base', chain_id: job.chain_id, chain: CHAINS[job.chain_id]?.name || null,
		title: job.title, spec: job.spec, status: c ? c.state : job.status,
		poster_agent_id: job.poster_agent_id, worker_agent_id: job.worker_agent_id,
		payer: job.payer, receiver: job.receiver, operator: job.operator,
		budget_units: String(job.budget_units), budget_usd: unitsToUsd(job.budget_units),
		milestones: job.milestones.map((m, i) => {
			const cap = captures.find((x) => Number(x.milestone) === i);
			return {
				index: i + 1, title: m.title, amount_units: m.amount_units, amount_usd: unitsToUsd(m.amount_units),
				paid: paid.has(i), capture_tx: cap?.tx || null,
				explorer: cap?.tx && explorer ? `${explorer}/tx/${cap.tx}` : null, receipt: cap?.receipt || null,
			};
		}),
		worker_erc8004: job.worker_erc8004 || null,
		evaluator: c?.evaluator_kind || job.evaluator_kind, dispute_window_seconds: job.dispute_window_seconds,
		deadline_at: job.deadline_at, sign_by: job.sign_by,
		payment_hash: job.payment_hash, payment_info: job.payment_info,
		typed_data: !c && job.status === 'awaiting_signature' ? typedDataJson(deserializePaymentInfo(job.payment_info), job.chain_id) : null,
		escrow: c ? {
			case_id: c.id, state: c.state, outcome: c.outcome, authorize_tx: c.authorize_tx, void_tx: c.void_tx,
			refund_txs: c.refund_txs, captured_units: String(c.captured_units), refunded_units: String(c.refunded_units),
			submitted_at: c.submitted_at, attest_by: c.attest_by, release_at: c.release_at, arbiter_by: c.arbiter_by,
			paid_at: c.paid_at,
			attestation: c.attestation ? { verdict: c.attestation.verdict, signer: c.attestation.signer, signature: c.attestation.signature, payload: c.attestation.payload } : null,
			dispute: c.dispute || null,
			resolution: c.resolution ? { verdict: c.resolution.verdict, signer: c.resolution.signer } : null,
		} : null,
		trail: trail.events.map((e) => ({ seq: e.seq, from: e.from_state, to: e.to_state, event: e.event, actor: e.actor, reason: e.reason, data: e.data, at: e.at, hash: e.hash })),
		chain_check: trail.chain,
		viewer: {
			is_poster: isPoster, is_worker: isWorker,
			can_fund: isPoster && !c && job.status === 'awaiting_signature',
			can_accept_milestone: isPoster && !!c && (c.state === 'working' || c.state === 'submitted'),
			can_deliver: isWorker && c?.state === 'working',
			can_attest: isPoster && c?.state === 'submitted' && c.evaluator_kind === 'poster',
			can_dispute: !!windowOpen && ((losing === 'poster' && isPoster) || (losing === 'worker' && isWorker)),
		},
	};
}
