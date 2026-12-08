// @ts-check
// GET /api/cron/forge-smoke: the daily end-to-end Forge smoke run.
//
// The June 2026 audit found fully-wired generation flows that were 100% dead
// in production while every config check read green, and on 2026-11-26 text
// prompts failed at the reference-image step for hours while this run passed.
// The only bar that counts is the one a stranger hits, so the run walks the
// user's front door as a background platform job and reports what it saw.
// The full write-up, including what each 2026-11-26 failure reports, is in
// docs/ops/forge-smoke.md.
//
// One cron entry (vercel.json, "30 9,21 * * *") fires two runs a day, and the
// UTC hour picks the slot (slotFor):
//
//   09:30 UTC  the text slot: the text leg plus the checks
//   21:30 UTC  the rotate slot: the photo leg or the editing leg, alternating
//              by UTC day
//
// ?leg=text or ?leg=rotate picks the slot by hand (an operator re-run).
//
// The text leg: POST /api/forge { prompt, tier: 'draft', force_regenerate,
// progress_id } exactly as /forge sends it, so the director pass, the reference
// image ladder and the 3D lane all run. It must produce a reference image: a
// text prompt answered without one (the ladder failed and the request fell
// through to NVIDIA's text-to-mesh lane) is a failure at the reference step,
// whatever the status code. The progress crumbs name the step a failed submit
// died in, and /api/forge?health names the image rungs that refused.
// Alongside it, as before: /api/forge?health, the agent payment surfaces, the
// LLM chain and the Redis quota burn.
//
// The photo leg reconstructs the text leg's reference image as an uploaded
// photo (the image-to-3D path). The editing leg runs the Simplify tool
// (/api/forge-remesh) on the text leg's model. Daily cost: one GPU text
// generation with one reference image every day, plus one GPU photo
// reconstruction every other day and one in-process simplify (CPU, no GPU) on
// the days between: 1.5 GPU generations a day on average.
//
// Every run ends in one outcome (api/_lib/forge-smoke-outcome.js): passed,
// passed on a named fallback, throttled (recorded, never a failure), failed
// (step, provider, response) or skipped. Each is stored in the run history
// (api/_lib/forge-smoke-runs.js) and shown to operators at /api/ops/forge-smoke.
// A failure, a pass on the last image fallback, or one leg throttled three runs
// in a row pages through sendOpsAlert; recovery is announced once.
//
// Smoke jobs send `x-forge-background: smoke`: they yield to anyone waiting,
// honour a stated wait, and their rows are tagged source = 'smoke' (internal,
// unlisted), out of the public galleries and the lane success stats. Every run
// deletes what earlier runs made. A lock stops two runs overlapping; a run that
// dies midway leaves an in-flight marker the next run reports as a failure.

import { randomUUID } from 'node:crypto';
import { json, method, wrapCron } from '../_lib/http.js';
import { env } from '../_lib/env.js';
import { cacheGet, cacheSet } from '../_lib/cache.js';
import { sendOpsAlert } from '../_lib/alerts.js';
import { llmComplete } from '../_lib/llm.js';
import { fetchRedisDailyCommands, evaluateRedisBurn, redisBurnAlert } from '../_lib/redis-usage.js';
import { requireCron } from '../_lib/cron-auth.js';
import { platformAuthHeaders } from '../_lib/creator-account.js';
import {
	classifySubmit,
	passedOutcome,
	responseSummary,
	throttleOf,
	attachLadderProviders,
	smokeAlertDecision,
	rotationLegFor,
} from '../_lib/forge-smoke-outcome.js';
import {
	appendRun,
	takeLock,
	releaseLock,
	startInflight,
	finishInflight,
	collectCrashes,
	readSubject,
	storeSubject,
	noteEditOutput,
	noteStatedWait,
	statedWaitUntil,
	cleanupSmokeArtifacts,
} from '../_lib/forge-smoke-runs.js';

const SMOKE_PROMPT = 'a small wooden toy boat with a striped sail';
// Sent as x-forge-background: /api/forge tags the row and yields the reference
// rung to people in the waiting line (isSmokeRequest there).
export const SMOKE_BACKGROUND_HEADER = 'smoke';
// The editing leg's Simplify target: well under any draft model, so the tool
// really decimates instead of answering "already light".
const EDIT_TARGET_FACES = 2_000;
// One budget covers the submit and the poll together, because the draft lane
// answers the submit synchronously and a real generation takes minutes: on
// 2026-08-16 this exact prompt returned a valid 1.6 MB GLB from the nvidia lane
// in 150 s, while /api/forge?health reported a 24 h average of 84.7 s across
// lanes. The previous 90 s submit timeout sat UNDER that average, so it aborted
// healthy generations and paged ops daily with "submit returned HTTP 0: The
// operation was aborted due to timeout" while the pipeline was demonstrably up
// (26 of 29 nvidia jobs succeeded in the same window). A single shared budget is
// what keeps that honest: two separate timeouts stack, and 90 s plus 180 s
// already exceeded the 320 s attemptDeadline Cloud Scheduler gives this job, so
// a slow-but-working lane could blow the deadline instead of reporting. 240 s
// leaves the alerting and the response inside that deadline.
export const GENERATION_BUDGET_MS = 240_000;
// vercel.json declares 300s for this route; without wiring it into wrapCron
// below, wrapCron falls back to its own DEFAULT_CRON_MAX_DURATION_MS (120s).
export const maxDuration = 300;
const POLL_INTERVAL_MS = 5_000;
const POLL_TIMEOUT_MS = 15_000;
const LAST_STATUS_KEY = 'forge-smoke:last';
const LAST_STATUS_TTL_S = 7 * 24 * 60 * 60;

// Never throws: a timeout or network failure comes back as status 0 so every
// caller's non-200 branch reports it as a failed check instead of the
// rejection escaping Promise.all and 500ing the whole cron run.
async function fetchJson(url, options = {}, timeoutMs = 15_000) {
	let res;
	try {
		res = await fetch(url, {
			...options,
			headers: { 'user-agent': 'threews-forge-smoke/1.0', ...options.headers },
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (err) {
		return { status: 0, body: { error: String(err?.message || err) }, retryAfter: null };
	}
	let body = null;
	try {
		body = await res.json();
	} catch {
		// non-JSON bodies are judged by status alone
	}
	const header = Number(res.headers?.get?.('retry-after'));
	return { status: res.status, body, retryAfter: Number.isFinite(header) && header > 0 ? header : null };
}

// A generation only counts when the GLB exists AND starts with the binary
// glTF magic: a 200 with an HTML error page must not pass.
async function verifyGlb(glbUrl) {
	let res;
	let bytes;
	try {
		res = await fetch(glbUrl, {
			headers: { range: 'bytes=0-3', 'user-agent': 'threews-forge-smoke/1.0' },
			signal: AbortSignal.timeout(20_000),
		});
		if (!res.ok) return { ok: false, reason: `GLB fetch returned HTTP ${res.status}` };
		bytes = new Uint8Array(await res.arrayBuffer());
	} catch (err) {
		return { ok: false, reason: `GLB fetch failed: ${err?.message || err}` };
	}
	const magic = String.fromCharCode(...bytes.slice(0, 4));
	if (magic !== 'glTF') return { ok: false, reason: `GLB magic bytes were "${magic}", not "glTF"` };
	return { ok: true };
}

function smokeHeaders() {
	return {
		'content-type': 'application/json',
		// POST /api/forge needs an account; the smoke run is a platform job.
		// On-behalf keeps it from being treated as a showcase seed, and the
		// background header tags it as the smoke run (see the file header).
		...platformAuthHeaders({ onBehalf: true }),
		'x-forge-background': SMOKE_BACKGROUND_HEADER,
	};
}

function newProgressId() {
	return `smoke_${randomUUID().replace(/-/g, '')}`;
}

// Fill in the fields every record carries, so the history reads the same
// whichever branch ended the run.
function finish(record, startedAt) {
	const now = Date.now();
	return {
		step: null,
		provider: null,
		response: null,
		rung: null,
		model: null,
		fallbacks: [],
		last_fallback: false,
		backend: null,
		job_id: null,
		creation_id: null,
		glb_url: null,
		preview_image_url: null,
		retry_after: null,
		reason: null,
		...record,
		ok: record.outcome !== 'failed',
		started_at: startedAt,
		finished_at: now,
		ms: now - startedAt,
	};
}

// Follow a /api/forge job to a verified GLB. Returns null on success (with the
// GLB URL and serving backend written into `into`) or the failure fields.
async function followForgeJob(origin, { jobId, status, glbUrl, deadline, pollIntervalMs, into }) {
	let current = status;
	let url = glbUrl || null;
	while (current !== 'done' && jobId && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
		// Never let one poll outlive the shared budget: the loop condition alone
		// would still allow a final 15 s request to start just under the deadline.
		const pollTimeout = Math.min(POLL_TIMEOUT_MS, Math.max(1_000, deadline - Date.now()));
		const poll = await fetchJson(`${origin}/api/forge?job=${encodeURIComponent(jobId)}`, {}, pollTimeout);
		if (poll.status !== 200) {
			return { step: 'poll', provider: into.backend, response: responseSummary(poll.status, poll.body), reason: `poll returned HTTP ${poll.status}` };
		}
		current = poll.body?.status;
		url = poll.body?.glb_url || url;
		if (poll.body?.backend) into.backend = poll.body.backend;
		if (current === 'failed') {
			return {
				step: 'reconstruct',
				provider: poll.body?.backend || into.backend,
				response: responseSummary(poll.status, poll.body),
				reason: `job failed: ${poll.body?.error || 'no error detail'}`,
			};
		}
	}
	if (current !== 'done' || !url) {
		return {
			step: 'reconstruct',
			provider: into.backend,
			response: null,
			reason: `job did not finish within ${Math.round(GENERATION_BUDGET_MS / 1000)}s (status: ${current})`,
		};
	}
	const glb = await verifyGlb(url);
	if (!glb.ok) return { step: 'glb', provider: into.backend, response: null, reason: glb.reason };
	into.glb_url = url;
	return null;
}

// One /api/forge leg: submit, judge the answer, follow the job, verify the GLB.
async function runForgeLeg(origin, leg, payload, { progressId, pollIntervalMs, budgetMs }) {
	const startedAt = Date.now();
	const deadline = startedAt + budgetMs;
	const submit = await fetchJson(
		`${origin}/api/forge`,
		{ method: 'POST', headers: smokeHeaders(), body: JSON.stringify({ ...payload, progress_id: progressId }) },
		budgetMs,
	);
	// A failed submit's crumbs say which milestone it reached before dying.
	let crumbs = [];
	if (submit.status !== 200 && !throttleOf(submit)) {
		const trail = await fetchJson(`${origin}/api/forge?progress=${encodeURIComponent(progressId)}`, {}, 10_000);
		crumbs = Array.isArray(trail.body?.progress) ? trail.body.progress : [];
	}
	const judged = classifySubmit({ leg, status: submit.status, body: submit.body, retryAfter: submit.retryAfter, crumbs });
	if (judged.settled) return finish({ ...judged.record, crumbs: crumbs.map((c) => c?.stage).filter(Boolean) }, startedAt);

	const partial = { ...judged.partial };
	const failure = await followForgeJob(origin, {
		jobId: partial.job_id,
		status: submit.body?.status,
		glbUrl: submit.body?.glb_url,
		deadline,
		pollIntervalMs,
		into: partial,
	});
	if (failure) return finish({ leg, outcome: 'failed', ...partial, ...failure }, startedAt);
	return finish({ leg, outcome: passedOutcome(partial), ...partial }, startedAt);
}

/**
 * The text leg: a prompt in through the front door, a verified GLB out, with a
 * reference image on the way.
 *
 * force_regenerate is what makes this a generation test at all. /api/forge keeps
 * a content-addressed result cache keyed on (path, tier, backend, prompt,
 * options) with a 7-day TTL, and a read never refreshes that TTL. SMOKE_PROMPT is
 * a constant and the submit sends no seed, so the key is stable forever: without
 * this flag the daily run gets an instant cache hit, verifyGlb happily reads the
 * GLB some earlier generation produced, and the check reports green while every
 * GPU lane is dead (an audit run on 2026-08-12 completed all five legs in 0.55 s
 * total, which no real generation can do). The flag skips only the cache READ; a
 * fresh run is still written back, so the cache stays warm for users.
 * @param {string} origin
 * @param {{ progressId?: string, pollIntervalMs?: number, budgetMs?: number }} [opts]
 */
export async function runGeneration(origin, { progressId = newProgressId(), pollIntervalMs = POLL_INTERVAL_MS, budgetMs = GENERATION_BUDGET_MS } = {}) {
	return runForgeLeg(origin, 'text', { prompt: SMOKE_PROMPT, tier: 'draft', force_regenerate: true }, { progressId, pollIntervalMs, budgetMs });
}

/**
 * The photo leg: the text leg's reference image sent back in as an uploaded
 * photo, so the image-to-3D path is exercised on a known-good picture.
 * @param {string} origin
 * @param {{ imageUrl: string, progressId?: string, pollIntervalMs?: number, budgetMs?: number }} opts
 */
export async function runPhotoLeg(origin, { imageUrl, progressId = newProgressId(), pollIntervalMs = POLL_INTERVAL_MS, budgetMs = GENERATION_BUDGET_MS }) {
	return runForgeLeg(origin, 'photo', { image_url: imageUrl, tier: 'draft', force_regenerate: true }, { progressId, pollIntervalMs, budgetMs });
}

/**
 * The editing leg: the Simplify tool on the text leg's model, followed to a
 * verified GLB. Runs in process on /api/forge-remesh (no GPU).
 * @param {string} origin
 * @param {{ meshUrl: string, pollIntervalMs?: number, budgetMs?: number }} opts
 */
export async function runEditLeg(origin, { meshUrl, pollIntervalMs = POLL_INTERVAL_MS, budgetMs = GENERATION_BUDGET_MS }) {
	const startedAt = Date.now();
	const deadline = startedAt + budgetMs;
	const base = { leg: 'edit', tool: 'simplify' };
	const submit = await fetchJson(
		`${origin}/api/forge-remesh`,
		{
			method: 'POST',
			headers: smokeHeaders(),
			body: JSON.stringify({ mesh_url: meshUrl, operation: 'simplify', target_faces: EDIT_TARGET_FACES, compression: 'none' }),
		},
		budgetMs,
	);
	const throttle = throttleOf(submit);
	if (throttle) {
		return finish({
			...base,
			outcome: 'throttled',
			step: 'tool',
			provider: throttle.kind,
			retry_after: throttle.retry_after,
			response: responseSummary(submit.status, submit.body),
			reason: `${throttle.kind}${throttle.retry_after ? `, asked to wait ${throttle.retry_after}s` : ''}`,
		}, startedAt);
	}
	const toolFailure = (status, body, reason) =>
		finish({ ...base, outcome: 'failed', step: 'tool', provider: 'forge-remesh', response: responseSummary(status, body), reason }, startedAt);
	if (submit.status !== 200 && submit.status !== 202) {
		return toolFailure(submit.status, submit.body, `simplify returned HTTP ${submit.status}: ${submit.body?.message || submit.body?.error || 'no body'}`);
	}
	const jobId = submit.body?.job_id || null;
	let record = submit.body || {};
	while (record.status !== 'done' && jobId && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
		const pollTimeout = Math.min(POLL_TIMEOUT_MS, Math.max(1_000, deadline - Date.now()));
		const poll = await fetchJson(`${origin}/api/forge-remesh?job=${encodeURIComponent(jobId)}`, {}, pollTimeout);
		if (poll.status !== 200) return toolFailure(poll.status, poll.body, `simplify poll returned HTTP ${poll.status}`);
		record = poll.body || {};
		if (record.status === 'failed') return toolFailure(poll.status, record, `simplify failed: ${record.error || 'no error detail'}`);
	}
	if (record.status !== 'done' || !record.result_url) {
		return toolFailure(200, record, `simplify did not finish within ${Math.round(budgetMs / 1000)}s (status: ${record.status})`);
	}
	const glb = await verifyGlb(record.result_url);
	if (!glb.ok) return finish({ ...base, outcome: 'failed', step: 'glb', provider: 'forge-remesh', job_id: jobId, reason: glb.reason }, startedAt);
	return finish({
		...base,
		outcome: 'passed',
		job_id: jobId,
		glb_url: record.result_url,
		noop: record.noop === true,
		face_count: record.face_count ?? null,
		reason: record.noop ? 'simplify kept the original: the model was already under the target' : null,
	}, startedAt);
}

// Health must be 'ok': 'degraded' means a lane users can pick is down (a
// provider, a worker, or the limiter store failing paid lanes closed). The
// body is kept so a reference-step failure can name the image rungs refusing.
async function runHealthCheck(origin) {
	const health = await fetchJson(`${origin}/api/forge?health`);
	if (health.status !== 200) return { ok: false, reason: `health returned HTTP ${health.status}`, body: null };
	if (health.body?.status === 'ok') return { ok: true, body: health.body };
	const broken = [
		...Object.values(health.body?.backends || {}),
		...(health.body?.limiter ? [health.body.limiter] : []),
	]
		.filter((b) => b.status === 'down' || b.status === 'degraded')
		.map((b) => `${b.id}: ${b.message}`);
	// The LLM section is shaped { [provider]: { status, error }, overall }: flag
	// any failing provider by name so a degraded chain isn't a nameless "degraded".
	for (const [name, v] of Object.entries(health.body?.llm || {})) {
		if (name !== 'overall' && v?.status === 'error') broken.push(`llm/${name}: ${v.error}`);
	}
	return { ok: false, reason: broken.join('\n') || `health status: ${health.body?.status}`, body: health.body };
}

// Exercise the real LLM completion path (in-process, not over HTTP) so a dead
// provider chain pages ops even when the free-tier fallback masks it from users.
// Runs through llmComplete so it follows the exact free-first ordering production
// uses; any successful provider returning the sentinel is a pass.
async function runLlmSmoke() {
	try {
		const { text, provider } = await llmComplete({
			system: 'You are a health probe. Reply with exactly one word.',
			user: 'Respond with exactly the word: HEALTHY',
			maxTokens: 10,
			timeoutMs: 20_000,
		});
		if (!/healthy/i.test(text || '')) {
			return { ok: false, reason: `LLM replied "${(text || '').slice(0, 80)}" via ${provider}, expected HEALTHY` };
		}
		return { ok: true, provider };
	} catch (err) {
		return { ok: false, reason: `LLM completion failed: ${err?.message || err}` };
	}
}

// What a wallet-holding agent actually experiences, end to end minus the
// payment broadcast. Each probe asserts the exact contract the agent tooling
// keys on; any drift (wrong resource URL, missing catalog entry, vanished
// accepts) pages ops the same day instead of rotting for months.
async function runAgentSurfaceCheck(origin) {
	const failures = [];
	const postJsonRpc = (path, payload) =>
		fetchJson(`${origin}${path}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(payload),
		});

	// Free discovery: a plain (non-MCP-protocol) client lists tools with no
	// credentials and must see the generation tools.
	const list = await postJsonRpc('/api/mcp-3d', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
	const toolNames = (list.body?.result?.tools || []).map((t) => t.name);
	if (list.status !== 200 || !toolNames.includes('text_to_3d')) {
		failures.push(
			`mcp-3d free tools/list: HTTP ${list.status}, ` +
				`${toolNames.length} tools, text_to_3d ${toolNames.includes('text_to_3d') ? 'present' : 'MISSING'}`,
		);
	}

	// 402 identity: an unpaid text_to_3d call must be challenged by the 3D
	// Studio itself — its own resource URL and the standard-tier price.
	const challenge = await postJsonRpc('/api/mcp-3d', {
		jsonrpc: '2.0',
		id: 2,
		method: 'tools/call',
		params: { name: 'text_to_3d', arguments: { prompt: 'smoke probe — a small clay fox' } },
	});
	const resourceUrl = challenge.body?.resource?.url;
	const amounts = (challenge.body?.accepts || []).map((a) => a.amount);
	if (challenge.status !== 402 || resourceUrl !== `${origin}/api/mcp-3d`) {
		failures.push(
			`mcp-3d 402 identity: HTTP ${challenge.status}, resource ${resourceUrl || 'none'}`,
		);
	} else if (!amounts.includes('150000')) {
		failures.push(`mcp-3d 402 price: expected standard-tier 150000, got [${amounts.join(', ')}]`);
	}

	// Discovery catalog: every generation surface stays indexed for crawlers.
	const wk = await fetchJson(`${origin}/.well-known/x402.json`);
	const cataloged = new Set((wk.body?.resources || []).map((r) => r.path));
	for (const path of ['/api/x402/forge', '/api/mcp-3d', '/api/mcp']) {
		if (!cataloged.has(path)) failures.push(`${path} missing from /.well-known/x402.json`);
	}

	// Paid REST: the bare endpoint must still challenge with usable accepts.
	const forge = await fetchJson(`${origin}/api/x402/forge`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ prompt: 'smoke probe — a small clay fox', tier: 'draft' }),
	});
	if (forge.status !== 402 || !(forge.body?.accepts || []).length) {
		failures.push(
			`x402/forge challenge: HTTP ${forge.status}, ${(forge.body?.accepts || []).length} accepts`,
		);
	}

	return failures.length ? { ok: false, reason: failures.join('\n') } : { ok: true };
}

// Redis quota-burn early warning. The free Upstash plan ceils at 500k
// commands/month; when it's exhausted every critical limiter fails closed and
// the whole paid surface 503s (June 2026). We read the real daily command count
// and, if the 30-day projection crosses the upgrade thresholds, page ops BEFORE
// the ceiling instead of after the outage. This is advisory — a burn warning
// never fails the smoke run (generation is still up today); it exists to make
// the upgrade a deliberate decision. Unknown usage (no management creds) is a
// no-op, never a false alarm.
async function runRedisQuotaCheck() {
	const burn = evaluateRedisBurn(await fetchRedisDailyCommands());
	const alert = redisBurnAlert(burn);
	if (alert) {
		sendOpsAlert(alert.title, alert.message, {
			signature: `forge-smoke:redis-quota:${alert.level}`,
		});
	}
	return burn;
}

// Store a finished run and page whatever it calls for. Returns the alerts sent.
async function recordRun(record) {
	const history = await appendRun(record);
	const alerts = smokeAlertDecision(record, history);
	for (const a of alerts) sendOpsAlert(a.title, a.message, { signature: a.signature });
	if (record.outcome === 'throttled' && record.retry_after) await noteStatedWait(record.leg, record.retry_after);
	return alerts;
}

// The morning run: the text leg plus the checks that ride along with it.
async function runTextSlot(origin) {
	const [generation, health, agentSurfaces, llm, redisBurn] = await Promise.all([
		runGeneration(origin),
		runHealthCheck(origin),
		runAgentSurfaceCheck(origin),
		runLlmSmoke(),
		runRedisQuotaCheck(),
	]);
	const record = attachLadderProviders(generation, health.body);
	// The evening legs work on what this run made, so only a verified model
	// with its reference image becomes their subject.
	if (record.outcome !== 'failed' && record.outcome !== 'throttled' && record.glb_url) {
		await storeSubject({ creation_id: record.creation_id, glb_url: record.glb_url, preview_image_url: record.preview_image_url, at: Date.now() });
	}
	const legAlerts = await recordRun(record);

	if (!health.ok) {
		sendOpsAlert('FORGE SMOKE: degraded generation backends', health.reason, { signature: 'forge-smoke:health' });
	}
	if (!agentSurfaces.ok) {
		sendOpsAlert('FORGE SMOKE: agent surface contract broken', agentSurfaces.reason, { signature: 'forge-smoke:agent-surfaces' });
	}
	if (!llm.ok) {
		sendOpsAlert('FORGE SMOKE: LLM completion path down', llm.reason, { signature: 'forge-smoke:llm' });
	}
	// Redis burn is an early-warning signal, not a liveness check: it pages ops
	// on its own threshold but never fails the smoke run (generation is up today).
	const ok = record.ok && health.ok && agentSurfaces.ok && llm.ok;
	const previous = await cacheGet(LAST_STATUS_KEY);
	await cacheSet(LAST_STATUS_KEY, { ok, at: Date.now() }, LAST_STATUS_TTL_S);
	// The leg announces its own recovery; this one covers the checks beside it.
	if (ok && previous && previous.ok === false && !legAlerts.some((a) => a.title.startsWith('RECOVERED'))) {
		sendOpsAlert('RECOVERED: forge smoke checks', `${origin}/forge: generation, health, agent surfaces and the LLM chain all passed`, {
			signature: `forge-smoke:recovered:${Date.now()}`,
		});
	}
	return {
		ok,
		body: {
			generation: record,
			health: { ok: health.ok, ...(health.ok ? {} : { reason: health.reason }) },
			agent_surfaces: agentSurfaces,
			llm: llm.ok ? { status: 'ok', provider: llm.provider } : { status: 'error', reason: llm.reason },
			redis: redisBurn,
		},
		keepCreationId: record.creation_id && record.glb_url ? record.creation_id : null,
	};
}

// The evening run: the photo leg or the editing leg, on the morning's model.
async function runRotateSlot(origin, leg, startedAt) {
	const subject = await readSubject();
	const input = leg === 'photo' ? subject?.preview_image_url : subject?.glb_url;
	let record;
	if (!input) {
		record = finish({
			leg,
			outcome: 'skipped',
			step: 'subject',
			reason: `no ${leg === 'photo' ? 'reference image' : 'model'} from the morning text run to work on: that run did not produce one (see its record)`,
		}, startedAt);
	} else if (leg === 'photo') {
		record = await runPhotoLeg(origin, { imageUrl: input });
	} else {
		record = await runEditLeg(origin, { meshUrl: input });
		if (record.job_id && !record.noop) await noteEditOutput(record.job_id);
	}
	await recordRun(record);
	return { ok: record.ok, body: { [leg]: record }, keepCreationId: subject?.creation_id || null };
}

/**
 * Which slot a run is: ?leg= when given, otherwise the morning run (before
 * 15:00 UTC) is the text slot and the evening run the rotate slot.
 * @param {string} url
 * @param {Date} date
 * @returns {'text'|'rotate'}
 */
export function slotFor(url, date) {
	const asked = new URL(url || '/', 'http://localhost').searchParams.get('leg');
	if (asked === 'rotate' || asked === 'text') return asked;
	return date.getUTCHours() >= 15 ? 'rotate' : 'text';
}

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET'])) return;
	if (!requireCron(req, res)) return;

	const origin = env.APP_ORIGIN || 'https://three.ws';
	const startedAt = Date.now();
	const slot = slotFor(req.url, new Date(startedAt));
	const runId = randomUUID();
	const leg = slot === 'text' ? 'text' : rotationLegFor(new Date(startedAt));

	// One run at a time: an overlapping run is recorded and goes home.
	const holder = await takeLock({ run_id: runId, slot, leg, started_at: startedAt });
	if (holder) {
		const record = finish({ leg, outcome: 'skipped', step: 'lock', reason: `another smoke run (${holder.slot || 'unknown'} slot, started ${holder.started_at ? new Date(holder.started_at).toISOString() : 'recently'}) is still running` }, startedAt);
		await appendRun(record);
		return json(res, 200, { ok: true, skipped: true, run: record });
	}

	try {
		// Runs that died midway left their marker behind: report each as failed.
		for (const crash of await collectCrashes(startedAt)) await recordRun(crash);

		const waitUntil = await statedWaitUntil(leg, startedAt);
		if (waitUntil) {
			const record = finish({ leg, outcome: 'skipped', step: 'wait', reason: `honouring a stated wait until ${new Date(waitUntil).toISOString()}` }, startedAt);
			await appendRun(record);
			return json(res, 200, { ok: true, skipped: true, run: record });
		}

		await startInflight(slot, { slot, leg, run_id: runId, started_at: startedAt });
		let result;
		try {
			result = slot === 'text' ? await runTextSlot(origin) : await runRotateSlot(origin, leg, startedAt);
		} catch (err) {
			// A run that throws is a run that failed, not a 500 nobody reads.
			const record = finish({ leg, run_id: runId, outcome: 'failed', step: 'crash', reason: `the smoke run threw: ${err?.message || err}` }, startedAt);
			await recordRun(record);
			result = { ok: false, body: { [leg]: record }, keepCreationId: null };
		}
		const cleanup = await cleanupSmokeArtifacts({ keepCreationId: result.keepCreationId });
		await finishInflight(slot);
		return json(res, 200, { ok: result.ok, slot, leg, ...result.body, cleanup });
	} finally {
		await releaseLock(runId);
	}
}, { maxDurationMs: maxDuration * 1000 });
