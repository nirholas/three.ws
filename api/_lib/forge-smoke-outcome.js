// @ts-check
// Outcome rules for the daily Forge smoke run (api/cron/forge-smoke.js).
//
// Pure: no I/O, so every rule is pinned by tests on fixed inputs
// (tests/api/forge-smoke-outcomes.test.js). The cron does the requests; this
// module decides what each answer means.
//
// A run ends in exactly one of five outcomes:
//   passed           the front door answered on its first-choice path.
//   passed_fallback  it answered, but on a named fallback (a lower reference
//                    image rung, a skipped director pass). `last_fallback` is
//                    set when the answer came from the bottom of the ladder,
//                    because one more failure there means users get nothing.
//   throttled        a provider or the waiting line said "not now". Recorded,
//                    never a failure, and never retried inside the stated wait.
//   failed           a step broke. The record names the step, the provider and
//                    the response the smoke run saw.
//   skipped          the run did not start (another run held the lock, or the
//                    leg had nothing to work on). Recorded with its reason.
//
// Why "a 200 is a pass" is not enough: on 2026-11-26 the reference image ladder
// failed and /api/forge fell through to NVIDIA's native text-to-mesh lane, which
// answered 200 with a real GLB. Users of every other lane were failing at the
// reference step while the smoke run read green. A text run that produced no
// reference image is a failure at the reference step, whatever the status code.

/** Rungs that serve the reference image before the standing ladder starts. */
export const PRIMARY_RUNGS = Object.freeze(['vertex', 'xai']);

/**
 * The bottom of the image ladder: the keyless rung and everything below it.
 * A pass here is one provider outage away from no reference image at all.
 */
export const LAST_FALLBACK_RUNGS = Object.freeze(['pollinations', 'replicate', 'selfhost']);

/** Consecutive throttled runs of one leg before a human is paged. */
export const THROTTLE_ALERT_AFTER = 3;

/** The NVIDIA NIM FLUX model label (api/_lib/nim-flux.js NIM_FLUX_MODEL). */
const NIM_MODEL_PATTERN = /^black-forest-labs\/flux\.2-/;

/**
 * Which image ladder rung produced a reference image, from the model label
 * /api/forge reports as text_to_image_model. Labels come from
 * api/_lib/forge-reference-image.js (vertex-ai/..., xai/...),
 * api/_mcp3d/text-to-image.js (hf/..., pollinations/flux, the NIM FLUX model,
 * a Replicate owner/name ref) and api/_lib/image-engine.js (selfhost/...).
 * @param {unknown} model
 * @returns {string|null}
 */
export function rungOfModel(model) {
	if (typeof model !== 'string' || !model.trim()) return null;
	const m = model.trim().toLowerCase();
	if (m.startsWith('vertex')) return 'vertex';
	if (m.startsWith('xai/')) return 'xai';
	if (m.startsWith('hf/fal-ai/')) return 'hf:fal-ai';
	if (m.startsWith('hf/wavespeed/')) return 'hf:wavespeed';
	if (m.startsWith('pollinations/')) return 'pollinations';
	if (m.startsWith('selfhost/')) return 'selfhost';
	if (NIM_MODEL_PATTERN.test(m)) return 'nim';
	// The Livepeer federation rung (api/_providers/livepeer.js, off by default)
	// reports its bare model id; its default is SDXL-Lightning.
	if (m.includes('sdxl-lightning')) return 'livepeer';
	// Replicate accepts any owner/name[:version] ref (REPLICATE_TXT2IMG_MODEL
	// overrides the default), so a bare ref no other rung claims is Replicate's.
	if (/^[a-z0-9][\w.-]*\/[\w.-]+(:\w+)?$/.test(m)) return 'replicate';
	return 'unrecognised';
}

/**
 * A "not now" answer from the front door or a tool, with the wait it stated.
 * @param {{ status: number, body?: any, retryAfter?: number|null }} answer
 * @returns {{ kind: string, retry_after: number|null }|null}
 */
export function throttleOf({ status, body, retryAfter = null }) {
	const error = body?.error;
	const limit = body?.limit;
	let kind = null;
	if (status === 429 && limit === 'provider_busy') kind = 'provider_busy';
	else if (status === 429 && limit === 'tool_hourly') kind = 'tool_hourly';
	else if (status === 429 && error === 'forge_queued') kind = 'forge_queued';
	else if (status === 503 && error === 'forge_yielding') kind = 'forge_yielding';
	else if (status === 503 && error === 'forge_full') kind = 'forge_full';
	if (!kind) return null;
	const stated = Number(body?.retry_after ?? retryAfter);
	return { kind, retry_after: Number.isFinite(stated) && stated > 0 ? Math.round(stated) : null };
}

/**
 * The step a failed text submit died in, from the progress crumbs /api/forge
 * recorded before it answered. The last milestone reached says which one ran
 * next: no crumb means it failed before the director pass finished.
 * @param {Array<{ stage?: string }>|null|undefined} crumbs
 * @returns {'submit'|'reference'|'views'|'reconstruct'}
 */
export function failedStepFromCrumbs(crumbs) {
	const stages = new Set((Array.isArray(crumbs) ? crumbs : []).map((c) => c?.stage));
	if (stages.has('submitting') || stages.has('views')) return 'reconstruct';
	if (stages.has('reference')) return 'views';
	if (stages.has('directed')) return 'reference';
	return 'submit';
}

/** The response fields a record keeps: enough to act on, never a whole body. */
export function responseSummary(status, body) {
	const out = { status };
	if (body && typeof body === 'object') {
		for (const k of ['error', 'message', 'error_description', 'ref', 'limit', 'backend']) {
			if (body[k] != null) out[k] = typeof body[k] === 'string' ? body[k].slice(0, 300) : body[k];
		}
	}
	return out;
}

function settled(record) {
	return { settled: true, record };
}

/**
 * Judge the front door's answer to a smoke submit. Either the run is settled
 * (throttled or failed, with the record) or it carries on to the job poll with
 * a partial record naming the rung, the model and every fallback taken.
 * @param {{ leg: string, status: number, body?: any, retryAfter?: number|null, crumbs?: Array<any> }} input
 */
export function classifySubmit({ leg, status, body, retryAfter = null, crumbs = [] }) {
	const throttle = throttleOf({ status, body, retryAfter });
	if (throttle) {
		return settled({
			leg,
			outcome: 'throttled',
			ok: true,
			step: 'submit',
			provider: throttle.kind,
			retry_after: throttle.retry_after,
			response: responseSummary(status, body),
			reason: `${throttle.kind}${throttle.retry_after ? `, asked to wait ${throttle.retry_after}s` : ''}`,
		});
	}
	if (status !== 200) {
		const step = leg === 'text' ? failedStepFromCrumbs(crumbs) : 'submit';
		return settled({
			leg,
			outcome: 'failed',
			ok: false,
			step,
			provider: body?.backend || null,
			response: responseSummary(status, body),
			reason: `submit returned HTTP ${status}: ${body?.message || body?.error_description || body?.error || 'no body'}`,
		});
	}
	// force_regenerate skips the result cache. A cached answer means the flag
	// stopped being honoured and nothing was generated.
	if (body?.cached) {
		return settled({
			leg,
			outcome: 'failed',
			ok: false,
			step: 'submit',
			provider: body?.backend || null,
			response: responseSummary(status, body),
			reason: 'submit was served from the forge result cache: force_regenerate is not being honoured, so the generation pipeline was never exercised',
		});
	}

	const backend = body?.backend || null;
	const fallbacks = [];
	let rung = null;
	let model = null;
	if (leg === 'text') {
		model = typeof body?.text_to_image_model === 'string' ? body.text_to_image_model : null;
		// No reference image on a text run: the ladder failed and the request fell
		// through to a lane that needs no image (NVIDIA's text-to-mesh). The model
		// is real, the step users depend on is dead.
		if (!model || backend === 'nvidia') {
			return settled({
				leg,
				outcome: 'failed',
				ok: false,
				step: 'reference',
				provider: backend,
				response: responseSummary(status, body),
				reason: `no reference image: the text prompt was answered by ${backend || 'an unnamed lane'} without one, so the reference image ladder failed`,
				backend,
				job_id: body?.job_id || null,
				creation_id: body?.creation_id || null,
			});
		}
		rung = rungOfModel(model);
		if (body?.direction === 'skipped') fallbacks.push('prompt direction skipped (the chat model chain did not answer)');
		if (!PRIMARY_RUNGS.includes(/** @type {string} */ (rung))) {
			fallbacks.push(`reference image from ${rung === 'unrecognised' ? 'an unrecognised rung' : rung} (${model})`);
		}
	}
	return {
		settled: false,
		partial: {
			rung,
			model,
			fallbacks,
			last_fallback: LAST_FALLBACK_RUNGS.includes(/** @type {string} */ (rung)),
			backend,
			direction: body?.direction || null,
			job_id: body?.job_id || null,
			creation_id: body?.creation_id || null,
			preview_image_url: body?.preview_image_url || null,
		},
	};
}

/** The outcome of a run that got a verified GLB, from its partial record. */
export function passedOutcome(partial) {
	return partial?.fallbacks?.length ? 'passed_fallback' : 'passed';
}

/**
 * The image rungs /api/forge?health reports as failing, for naming the
 * providers behind a reference-step failure: a rung whose breaker is open or
 * half open. Unconfigured rungs are not failing, they were never tried.
 * @param {any} health  the /api/forge?health body
 */
export function ladderProvidersFrom(health) {
	const ladder = Array.isArray(health?.image_ladder) ? health.image_ladder : [];
	return ladder
		.filter((r) => r && r.configured !== false && (r.state === 'open' || r.state === 'half_open'))
		.map((r) => ({
			rung: r.rung,
			state: r.state,
			failure: r.last_failure_class ?? null,
			status: r.last_failure_status ?? null,
			detail: r.last_failure_detail ?? null,
		}));
}

/**
 * Name the providers behind a reference-step failure. Every other record is
 * returned unchanged.
 */
export function attachLadderProviders(record, health) {
	if (record?.outcome !== 'failed' || record?.step !== 'reference') return record;
	const providers = ladderProvidersFrom(health);
	if (!providers.length) return record;
	return { ...record, provider: providers.map((p) => p.rung).join(', '), providers };
}

/**
 * The record for a run that started and never wrote its outcome (the
 * container died, the deadline killed it). Found by the next run through the
 * in-flight marker the dead run left behind.
 * @param {{ leg: string, run_id?: string, started_at?: number }} marker
 * @param {number} now
 */
export function crashedRunRecord(marker, now) {
	const started = Number(marker?.started_at) || null;
	return {
		leg: marker?.leg || 'unknown',
		run_id: marker?.run_id || null,
		outcome: 'failed',
		ok: false,
		step: 'crash',
		provider: null,
		response: null,
		reason: `the run that started ${started ? new Date(started).toISOString() : 'earlier'} never finished: the process stopped before it could record an outcome`,
		started_at: started,
		finished_at: now,
	};
}

/** Which rotating leg runs on a date: the photo and editing legs alternate by UTC day. */
export function rotationLegFor(date = new Date()) {
	const day = Math.floor(date.getTime() / 86_400_000);
	return day % 2 === 0 ? 'photo' : 'edit';
}

function describe(run) {
	const parts = [];
	if (run.step) parts.push(`step: ${run.step}`);
	if (run.provider) parts.push(`provider: ${run.provider}`);
	if (run.response) {
		const r = run.response;
		parts.push(`response: HTTP ${r.status}${r.error ? ` ${r.error}` : ''}${r.message ? `, ${r.message}` : ''}${r.ref ? ` (ref ${r.ref})` : ''}`);
	}
	if (run.providers?.length) {
		parts.push(`image rungs failing: ${run.providers.map((p) => `${p.rung} ${p.state}${p.failure ? ` (${p.failure}${p.status ? ` ${p.status}` : ''})` : ''}`).join('; ')}`);
	}
	if (run.reason) parts.push(run.reason);
	return parts.join('\n');
}

/**
 * The alerts one finished run raises, given the earlier runs (newest first).
 * Failures and last-fallback passes page every time (the signature lets the
 * alert channel collapse repeats); a leg throttled THROTTLE_ALERT_AFTER runs
 * in a row pages once the streak reaches that length; the first good run after
 * a failure announces recovery.
 * @param {any} run
 * @param {Array<any>} history  earlier runs, newest first
 * @param {{ now?: number }} [opts]
 * @returns {Array<{ title: string, message: string, signature: string }>}
 */
export function smokeAlertDecision(run, history = [], { now = Date.now() } = {}) {
	const leg = run?.leg || 'unknown';
	const sameLeg = (Array.isArray(history) ? history : []).filter((h) => h?.leg === leg && h?.outcome !== 'skipped');
	const alerts = [];
	if (run?.outcome === 'failed') {
		alerts.push({
			title: `FORGE SMOKE FAILED: ${leg} leg at the ${run.step || 'unknown'} step`,
			message: describe(run),
			signature: `forge-smoke:${leg}:failed`,
		});
		return alerts;
	}
	if (run?.outcome === 'throttled') {
		const streak = sameLeg.findIndex((h) => h.outcome !== 'throttled');
		const earlier = streak === -1 ? sameLeg.length : streak;
		if (earlier + 1 >= THROTTLE_ALERT_AFTER) {
			alerts.push({
				title: `FORGE SMOKE: ${leg} leg throttled ${earlier + 1} runs in a row`,
				message: `The smoke run has not reached a generation in ${earlier + 1} runs. Each time a provider or the waiting line asked it to wait.\n${describe(run)}`,
				signature: `forge-smoke:${leg}:throttled`,
			});
		}
		return alerts;
	}
	if (run?.outcome === 'passed' || run?.outcome === 'passed_fallback') {
		if (run.last_fallback) {
			alerts.push({
				title: `FORGE SMOKE: ${leg} leg passed on the last fallback`,
				message: `The run passed, but only because the bottom of the image ladder answered (${run.rung}, ${run.model}). Every rung above it failed, so one more outage leaves users with no reference image.\n${(run.fallbacks || []).join('\n')}`,
				signature: `forge-smoke:${leg}:last-fallback`,
			});
		}
		const previous = sameLeg.find((h) => h.outcome !== 'throttled');
		if (previous?.outcome === 'failed') {
			alerts.push({
				title: `RECOVERED: forge smoke ${leg} leg`,
				message: `The ${leg} leg passed again after failing at the ${previous.step || 'unknown'} step.`,
				signature: `forge-smoke:${leg}:recovered:${now}`,
			});
		}
	}
	return alerts;
}

/** The legs a run can be, in the order the ops view lists them. */
export const SMOKE_LEGS = Object.freeze(['text', 'photo', 'edit']);

/**
 * The operator summary of the run history (newest first): each leg's latest
 * outcome and its latest real result, how often each outcome happened, and
 * whether the run is healthy right now. "Healthy" means the latest finished
 * run of every leg that has run passed (a throttled or skipped run does not
 * change it). Read by /api/ops/forge-smoke.
 * @param {Array<any>} runs
 */
export function summarizeSmokeRuns(runs = []) {
	const list = Array.isArray(runs) ? runs.filter((r) => r && typeof r === 'object') : [];
	const legs = {};
	for (const leg of SMOKE_LEGS) {
		const own = list.filter((r) => r.leg === leg);
		const settled = own.find((r) => r.outcome === 'passed' || r.outcome === 'passed_fallback' || r.outcome === 'failed') || null;
		const counts = { passed: 0, passed_fallback: 0, throttled: 0, failed: 0, skipped: 0 };
		for (const r of own) if (r.outcome in counts) counts[r.outcome] += 1;
		legs[leg] = { latest: own[0] || null, latest_settled: settled, counts, runs: own.length };
	}
	const failing = SMOKE_LEGS.filter((leg) => legs[leg].latest_settled?.outcome === 'failed');
	const onLastFallback = SMOKE_LEGS.filter((leg) => legs[leg].latest_settled?.last_fallback === true);
	return {
		healthy: failing.length === 0,
		failing,
		on_last_fallback: onLastFallback,
		last_run_at: list[0]?.finished_at ?? null,
		legs,
	};
}
