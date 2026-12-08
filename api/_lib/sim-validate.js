// Physics and sensor check for a finished OpenUSD export: the `simulation`
// field of the export job.
//
// workers/sim-validate (Cloud Run, NVIDIA L4) downloads the exported asset.usd,
// drops it from a fixed height in fixed and seeded orientations in NVIDIA
// ovphysx and in Newton, checks that it falls, settles, does not sink through
// the floor and does not gain energy, then renders it from a camera ring with
// NVIDIA ovrtx and checks that its class label comes back in the segmentation.
//
// The check never blocks the export: the files are ready before it starts, and
// any failure here (service not configured, cold start, outage) becomes a
// designed `simulation` state on the job instead of an error. Checks are
// content addressed on the worker (asset URL + seed + checker version), so
// asking again on every poll is a cache read once the check exists.
//
// Environment: GCP_SIM_VALIDATE_URL (worker base URL), GCP_RECONSTRUCTION_KEY
// (the shared worker bearer secret).

import { fetchUpstream, UpstreamError } from './upstream-fetch.js';

export const SIM_STAGE_LABELS = {
	starting: 'Starting the simulation service',
	queued: 'Queued for simulation',
	fetching: 'Downloading the exported USD',
	physics: 'Dropping it in ovphysx and Newton',
	sensors: 'Rendering the camera ring',
	uploading: 'Publishing the results',
	done: 'Checked',
};

const NOT_CONFIGURED =
	'The physics check is not switched on for this server. The export itself is complete and valid.';
const WORKER_DOWN = 'The physics check service is not answering. The export is complete; open it again later to see the check.';
// A GPU service scaled to zero takes longer than this to answer its first
// request. Running out of time then means "starting", and the next poll asks again.
const CHECK_TIMEOUT_MS = 10_000;

export function simWorkerConfig() {
	return {
		base: (process.env.GCP_SIM_VALIDATE_URL || '').replace(/\/$/, ''),
		key: process.env.GCP_RECONSTRUCTION_KEY || '',
	};
}

function stageOf(id) {
	return { stage: id, stage_label: SIM_STAGE_LABELS[id] || id };
}

/** The worker's check record as the job's public `simulation` field. */
export function toSimulation(record) {
	if (record.status === 'error') {
		return {
			status: 'error',
			check: record.check_id,
			message: 'The physics check could not run on this file. The export itself is complete and valid.',
			detail: typeof record.error === 'string' ? record.error : undefined,
		};
	}
	if (record.status !== 'done' || !record.simulation) {
		const stage = record.stage || record.status || 'queued';
		const stages = Array.isArray(record.stages) ? record.stages : [];
		return {
			status: 'pending',
			check: record.check_id,
			...stageOf(stage),
			progress: stages.includes(stage) ? Math.round((stages.indexOf(stage) / stages.length) * 100) / 100 : 0,
		};
	}
	const sim = record.simulation;
	return {
		status: sim.status,
		check: record.check_id,
		checker: sim.checker,
		label: sim.label ?? null,
		physics: sim.physics,
		sensors: sim.sensors,
		// No wall time: it includes ovphysx and ovrtx run time, which the NVIDIA
		// SLA (section 8, item 9) does not let us disclose.
		report: record.files?.simulation,
	};
}

/**
 * The `simulation` field for a job. Never throws: every failure is a state.
 * `job` is the public export job; only a finished one with a USD file is checked.
 */
export async function checkSimulation(job, { config = simWorkerConfig, timeoutMs = CHECK_TIMEOUT_MS } = {}) {
	if (job?.status !== 'done' || !job.files?.usd) return null;
	const cfg = config();
	if (!cfg.base || !cfg.key) return { status: 'unavailable', reason: 'not_configured', message: NOT_CONFIGURED };
	try {
		const r = await fetchUpstream(
			`${cfg.base}/check`,
			{
				method: 'POST',
				headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
				body: JSON.stringify({ usd_url: job.files.usd, export_task_id: job.job }),
			},
			{ name: 'sim-validate', label: 'sim-validate', timeoutMs, attempts: 1 },
		);
		return toSimulation(await r.json());
	} catch (err) {
		if (err instanceof UpstreamError && err.name === 'TimeoutError') return { status: 'pending', ...stageOf('starting'), progress: 0 };
		return { status: 'unavailable', reason: 'worker_unavailable', message: WORKER_DOWN };
	}
}

/** The job with its `simulation` field attached when the export is finished. */
export async function withSimulation(job, opts) {
	const simulation = await checkSimulation(job, opts);
	return simulation ? { ...job, simulation } : job;
}
