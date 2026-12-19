// Move a headless workflow run forward by one bounded slice of work. The
// export is advanceRun, given the run id, its owner, the API client built for
// this request and a time budget.
//
// 1. Take the run's lease (one advance at a time; a concurrent poll gets the
//    last saved view instead of doing the work twice).
// 2. Replay the snapshot through the page's own runner (createRunner from
//    src/forge-workflows/runner.js), with executors wrapped so that:
//      - a step whose signature matches a saved result returns it without any
//        network call (a cached step is never run twice, so a crash or a
//        restart resumes where the run stopped),
//      - a step that failed for real stays failed (it is not retried on every
//        poll),
//      - once the budget is spent, steps not started yet wait for the next
//        advance,
//      - a step that starts a GPU job saves its job id and returns pending
//        (server-executors.js), and finishes on a later advance.
//    Every finished step is written to the database the moment it finishes.
// 3. Save the view (each step's state, progress, outputs; the run's output
//    links) and release the lease.

import { randomUUID } from 'node:crypto';
import { sql } from '../db.js';
import { createRunner } from '../../../src/forge-workflows/runner.js';
import { buildPlan, stepSignature } from '../../../src/forge-workflows/graph.js';
import { NODE_TYPES } from '../../../src/forge-workflows/node-types.js';
import { PendingStep, SERVER_EXECUTORS } from './server-executors.js';
import { getRunRow, runView, nodeLabel, isOutputNode, TERMINAL_RUN } from './runs.js';

// How long one advance may hold a run. Long enough for the slowest single
// request a step makes (a generation submit), renewed on every save.
const LEASE_SECONDS = 150;
export const DEFAULT_ADVANCE_BUDGET_MS = 8_000;

const key = (nodeId, iter) => `${nodeId}#${iter ?? ''}`;

async function takeLease(runId, ownerId, token) {
	const [row] = await sql`
		update forge_workflow_runs
		set lease_until = now() + make_interval(secs => ${LEASE_SECONDS}), lease_token = ${token},
		    status = case when status = 'queued' then 'running' else status end, updated_at = now()
		where id = ${runId} and owner_id = ${ownerId} and status in ('queued', 'running')
		  and (lease_until is null or lease_until < now())
		returning *
	`;
	return row || null;
}

async function saveState(runId, token, state) {
	const rows = await sql`
		update forge_workflow_runs
		set state = ${JSON.stringify(state)}::jsonb, lease_until = now() + make_interval(secs => ${LEASE_SECONDS}), updated_at = now()
		where id = ${runId} and lease_token = ${token}
		returning id
	`;
	return rows.length > 0;
}

async function finish(runId, token, state, status) {
	const terminal = TERMINAL_RUN.has(status);
	const [row] = await sql`
		update forge_workflow_runs
		set state = ${JSON.stringify(state)}::jsonb,
		    status = case when status = 'cancelled' then 'cancelled' else ${status} end,
		    finished_at = case when ${terminal} and finished_at is null then now() else finished_at end,
		    lease_until = null, lease_token = null, updated_at = now()
		where id = ${runId} and lease_token = ${token}
		returning *
	`;
	return row || null;
}

async function wasCancelled(runId) {
	const [row] = await sql`select status from forge_workflow_runs where id = ${runId}`;
	return row?.status === 'cancelled';
}

class LeaseLost extends Error {}

function absolute(url, origin) {
	return typeof url === 'string' && url.startsWith('/') ? `${origin}${url}` : url;
}

/** A step's result as plain links an agent can hand to a person. */
function stepOutputs(entry, origin) {
	if (!entry) return null;
	const out = {};
	const r = entry.result || {};
	const o = entry.outputs || {};
	const mesh = r.mesh || o.mesh;
	if (mesh?.url) out.glb_url = absolute(mesh.url, origin);
	if (mesh?.creationId) out.model_page_url = `${origin}/m/${encodeURIComponent(mesh.creationId)}`;
	if (typeof o.text === 'string') out.text = o.text;
	if (o.image?.url) out.image_url = o.image.url;
	if (r.download?.href) out.download = { url: absolute(r.download.href, origin), filename: r.download.filename, format: r.download.format };
	if (Array.isArray(r.links) && r.links.length) out.links = r.links.map((l) => ({ label: l.label, url: absolute(l.href, origin) }));
	if (r.stats) out.stats = r.stats;
	return Object.keys(out).length ? out : null;
}

function runOutputs(graph, steps) {
	const list = [];
	for (const s of steps) {
		if (s.state !== 'done' || !s.outputs) continue;
		const node = graph.nodes.find((n) => n.id === s.node);
		if (!node || !isOutputNode(graph, node)) continue;
		const base = { node: s.node, label: s.label, iter: s.iter };
		if (s.outputs.download) list.push({ ...base, kind: 'file', url: s.outputs.download.url, filename: s.outputs.download.filename, format: s.outputs.download.format });
		else if (s.outputs.glb_url) list.push({ ...base, kind: 'glb', url: s.outputs.glb_url });
		for (const l of s.outputs.links || []) list.push({ ...base, kind: 'link', url: l.url, title: l.label });
	}
	return list;
}

function buildSteps(graph, runnerState, state, pendingInfo, origin) {
	const steps = [];
	for (const s of runnerState.steps.values()) {
		const node = graph.nodes.find((n) => n.id === s.nodeId);
		const k = key(s.nodeId, s.iter);
		const view = { node: s.nodeId, type: node?.type, label: nodeLabel(node), iter: s.iter ?? null, state: s.status, progress: null, message: null, outputs: null };
		if (s.status === 'failed' && s.error?.code === 'pending') {
			const info = pendingInfo.get(k) || {};
			view.state = state.scratch[k]?.job_id ? 'running' : 'waiting';
			view.message = info.label || s.error.message;
			view.progress = info.progress || null;
		} else if (s.status === 'skipped') {
			const blocker = s.reason ? runnerState.steps.get(key(s.reason.nodeId, s.reason.iter)) : null;
			if (blocker?.status === 'failed' && blocker.error?.code === 'pending') view.state = 'pending';
			else view.message = 'Skipped because an earlier step did not finish.';
		} else if (s.status === 'failed') {
			view.message = s.error?.message || 'This step failed.';
			view.error = { code: s.error?.code || 'failed', message: view.message, actions: (s.error?.actions || []).map((a) => ({ label: a.label, url: absolute(a.href, origin) })) };
		} else if (s.status === 'done') {
			view.outputs = stepOutputs(state.cache[k], origin);
			view.finished_at = state.cache[k]?.finished_at || null;
		}
		steps.push(view);
	}
	return steps;
}

/**
 * Advance a run. Returns { row, view, advanced } where `advanced` is false when
 * the run had already finished or another advance holds it.
 * @param {object} o
 * @param {string} o.runId
 * @param {string} o.ownerId
 * @param {ReturnType<import('./server-executors.js').createApiClient>} o.api
 * @param {number} [o.budgetMs]  start no new step after this long
 * @param {() => number} [o.now]
 * @param {object} [o.executors] the executor table (tests inject a stubbed network through `api` instead)
 */
export async function advanceRun({ runId, ownerId, api, budgetMs = DEFAULT_ADVANCE_BUDGET_MS, now = Date.now, executors = SERVER_EXECUTORS }) {
	const token = randomUUID();
	const leased = await takeLease(runId, ownerId, token);
	if (!leased) {
		const row = await getRunRow(runId, ownerId);
		return { row, view: row ? runView(row, api.origin) : null, advanced: false };
	}

	const started = now();
	const deadline = started + Math.max(0, budgetMs);
	const graph = leased.graph_snapshot;
	const state = { cache: {}, failed: {}, scratch: {}, steps: [], outputs: [], advances: 0, ...(leased.state || {}) };
	state.advances = (state.advances || 0) + 1;
	const plan = buildPlan(graph, NODE_TYPES);
	const sigMemo = new Map();
	const pendingInfo = new Map();
	let cancelled = false;
	let lost = false;
	let fatal = null;
	let runner = null;

	const persist = async () => {
		let saved;
		try {
			saved = await saveState(runId, token, state);
		} catch (err) {
			throw Object.assign(err, { isStoreFailure: true });
		}
		if (!saved) throw new LeaseLost('lease lost');
	};

	const wrap = (type) => async (ctx) => {
		const k = key(ctx.node.id, ctx.iter);
		const sig = stepSignature(graph, NODE_TYPES, ctx.node.id, ctx.iter, plan, sigMemo);
		const hit = state.cache[k];
		if (hit && hit.sig === sig) return { outputs: hit.outputs, result: hit.result };
		const failed = state.failed[k];
		if (failed && failed.sig === sig) throw Object.assign(new Error(failed.error.message), failed.error);

		// The runner turns every throw into a step state, so an advance that
		// cannot save (the lease went to another advance, the database failed)
		// stops the whole run here instead; what was saved before stays saved.
		const stop = (err) => {
			if (err instanceof LeaseLost) lost = true;
			else fatal ||= err;
			runner.cancel();
			return new DOMException('Cancelled', 'AbortError');
		};
		let stopNow;
		try {
			stopNow = await wasCancelled(runId);
		} catch (err) {
			throw stop(err);
		}
		if (stopNow) {
			cancelled = true;
			runner.cancel();
			throw new DOMException('Cancelled', 'AbortError');
		}
		const scratch = state.scratch[k] && state.scratch[k].sig === sig ? state.scratch[k] : { sig };
		state.scratch[k] = scratch;
		if (now() > deadline && !scratch.job_id) {
			pendingInfo.set(k, { label: 'Starts on the next check' });
			throw new PendingStep('Starts on the next check');
		}
		let res;
		try {
			res = (await executors[type]({ ...ctx, api, scratch, saveScratch: persist, now })) || {};
		} catch (err) {
			if (err instanceof LeaseLost || err?.isStoreFailure) throw stop(err);
			if (err?.pending) {
				pendingInfo.set(k, { label: err.message, progress: err.progressInfo || null, retryAt: err.retryAt || 0 });
				throw err;
			}
			if (err?.name === 'AbortError' || ctx.signal?.aborted) throw err;
			delete state.scratch[k];
			state.failed[k] = { sig, error: { message: err?.message || 'This step failed.', code: err?.code || 'failed', actions: Array.isArray(err?.actions) ? err.actions : [] } };
			try {
				await persist();
			} catch (saveErr) {
				throw stop(saveErr);
			}
			throw err;
		}
		delete state.scratch[k];
		state.cache[k] = { sig, outputs: res.outputs || {}, result: res.result || null, finished_at: new Date(now()).toISOString() };
		try {
			await persist();
		} catch (saveErr) {
			throw stop(saveErr);
		}
		return res;
	};

	const wrapped = Object.fromEntries(Object.keys(NODE_TYPES).map((type) => [type, wrap(type)]));
	runner = createRunner({ types: NODE_TYPES, executors: wrapped });
	const final = await runner.run(graph, { mode: 'fresh' });

	// A crash: the lease stays held until it lapses, and the next advance after
	// that resumes from every step saved before it.
	if (fatal) throw fatal;
	if (lost) {
		const row = await getRunRow(runId, ownerId);
		return { row, view: row ? runView(row, api.origin) : null, advanced: false };
	}

	const steps = buildSteps(graph, final, state, pendingInfo, api.origin);
	const anyPending = [...final.steps.values()].some((s) => s.status === 'failed' && s.error?.code === 'pending');
	const status = cancelled ? 'cancelled' : anyPending ? 'running' : final.status === 'done' ? 'done' : final.status === 'cancelled' ? 'cancelled' : 'failed';
	state.steps = steps;
	state.outputs = runOutputs(graph, steps);
	const retryAts = [...pendingInfo.values()].map((p) => p.retryAt).filter((t) => t > now());
	state.next_poll_seconds = retryAts.length ? Math.max(2, Math.min(60, Math.ceil((Math.min(...retryAts) - now()) / 1000))) : 5;
	state.last_advance_ms = now() - started;
	if (TERMINAL_RUN.has(status)) state.scratch = {};

	const row = (await finish(runId, token, state, status)) || (await getRunRow(runId, ownerId));
	return { row, view: runView(row, api.origin), advanced: true };
}
