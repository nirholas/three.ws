/**
 * The lane failover truth table (work order 110), one row per way the working
 * lane can fail after it accepted a job, driven through the real poll handlers
 * of /api/forge and /api/gpt-forge (a clone that must behave the same).
 *
 * The job under test was accepted by the self-hosted TRELLIS lane, the measured
 * working lane. Two lanes stand behind it on this deployment: Hunyuan3D and
 * TripoSG. Only the network boundary (the gcp worker provider), the creation
 * store and the cross-instance successor record are stubbed; the poll handler,
 * the failover library, the stall deadline and the handover budget are real.
 *
 * Rows proven here (the submit-time rows live in forge-submit-handover.test.js):
 *   - accepts, then errors          -> next lane, same job id, same inputs
 *   - accepts, never finishes        -> after the 45 minute allowance, next lane
 *   - finalizer failed the row       -> next lane, no second failure write
 *   - returns an invalid model file  -> lane cooled, next lane
 *   - unreachable mid-job            -> keeps polling inside the allowance, then next lane
 *   - task vanished from the worker  -> after the restart grace, next lane
 *   - every lane fails               -> one specific, counted, actionable answer
 *   - a bad run on the main lane     -> a small fallback lane takes only its budget
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

Object.assign(process.env, {
	APP_ORIGIN: 'https://three.ws',
	JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	MODEL_TRELLIS_URL: 'https://model-trellis.example.run.app',
	GCP_HUNYUAN3D_URL: 'https://hunyuan3d.example.run.app',
	GCP_TRIPOSG_URL: 'https://triposg.example.run.app',
	GCP_RECONSTRUCTION_KEY: 'test-gcp-key',
});
for (const name of ['MODEL_TRELLIS2_URL', 'MODEL_MODLY_URL', 'MODEL_PIXAL3D_URL', 'REPLICATE_API_TOKEN', 'HF_TOKEN']) {
	delete process.env[name];
}

const REF = 'https://cdn.example/ref.png';
const PROMPT = 'a brass owl';

// The worker boundary. `statusAnswer` is what the lane reports for the job (a
// value, or a function that may throw like a dead network). Each submit mints a
// distinct upstream id; `refuse` holds the worker modes that turn a submit away.
let statusAnswer;
let submitSeq = 0;
const refuse = new Set();
const submits = [];
vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({
		submit: vi.fn(async (args) => {
			submits.push(args);
			if (refuse.has(args.mode)) {
				throw Object.assign(new Error(`${args.mode} worker returned 503`), { providerStatus: 503 });
			}
			return { extJobId: `gcp-next-${++submitSeq}` };
		}),
		status: vi.fn(async () => (typeof statusAnswer === 'function' ? statusAnswer() : statusAnswer)),
	}),
}));
vi.mock('../../api/_providers/replicate.js', () => ({
	createRegenProvider: () => {
		throw new Error('no paid lane on this deployment');
	},
}));

// Creation rows keyed by upstream job id, like the real table.
const rows = new Map();
let materialize = async ({ glbUrl }) => ({ id: 'creation-done', glbUrl: `https://three.ws/cdn/${glbUrl.split('/').pop()}` });
const materializeCreation = vi.fn((args) => materialize(args));
const createCreation = vi.fn(async (args) => {
	rows.set(args.replicateJobId, {
		status: 'generating',
		created_at: new Date().toISOString(),
		tier: args.tier,
		path: args.path,
		prompt: args.prompt,
		preview_image_url: args.previewImageUrl,
		backend: args.backend,
	});
	return `creation-${rows.size}`;
});
const markFailed = vi.fn(async () => {});
const markSupersededBy = vi.fn(async () => true);
vi.mock('../../api/_lib/forge-store.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		hashClient: (v) => `client:${v || 'anon'}`,
		hashIp: (v) => `ip:${v}`,
		createCreation: (...a) => createCreation(...a),
		materializeCreation: (...a) => materializeCreation(...a),
		markFailed: (...a) => markFailed(...a),
		markSupersededBy: (...a) => markSupersededBy(...a),
		findByJob: vi.fn(async ({ replicateJobId }) => rows.get(replicateJobId) ?? null),
	};
});

// Every lane probes healthy, so what the chain does is decided by the failure,
// the attempted list and the budget, which is what this file is about.
const markLaneUnhealthy = vi.fn(async () => {});
vi.mock('../../api/_lib/forge-lane-health.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		laneHealthSnapshot: vi.fn(async () => ({ byId: {}, statusMap: {} })),
		markLaneUnhealthy: (...a) => markLaneUnhealthy(...a),
		laneCooling: vi.fn(async () => false),
	};
});

// The successor record lives in Redis in production; here it is a Map with the
// same one-record-per-original-id semantics.
const chain = new Map();
vi.mock('../../api/_lib/forge-failover.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		resolveLiveJob: vi.fn(async (jobId) => chain.get(jobId) ?? null),
		bindJobSuccessor: vi.fn(async (jobId, record) => {
			chain.set(jobId, { ...record });
			return true;
		}),
		recordHandover: vi.fn(async () => {}),
	};
});

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: { ...actual.limits, mcp3dStatus: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })) },
		clientIp: () => '203.0.113.9',
	};
});

const { default: forgeHandler } = await import('../../api/forge.js');
const { default: gptForgeHandler } = await import('../../api/gpt-forge.js');
const { encodeJobToken } = await import('../../api/_lib/forge-job-token.js');
const failover = await import('../../api/_lib/forge-failover.js');

function makeReq(route, jobId) {
	return {
		method: 'GET',
		url: `${route}?job=${encodeURIComponent(jobId)}`,
		headers: { 'x-forge-client': 'tester', 'x-client-region': 'US' },
		on(event, cb) {
			if (event === 'end') cb();
		},
	};
}

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(name, value) {
			this.headers[String(name).toLowerCase()] = value;
		},
		end(body) {
			this.body = body ? JSON.parse(body) : null;
		},
	};
}

const MINUTE = 60_000;
// Every test runs in its own half hour of fake wall-clock time, so each starts
// with an empty handover window, exactly like a fresh ten minutes in production.
let clock = Date.parse('2026-12-05T00:00:00Z');

function seedJob(task, { ageMinutes = 2, status = 'generating', error = null } = {}) {
	rows.set(task, {
		status,
		error,
		created_at: new Date(Date.now() - ageMinutes * MINUTE).toISOString(),
		tier: 'standard',
		path: 'image',
		prompt: PROMPT,
		preview_image_url: REF,
		views_requested: 1,
		views_used: 1,
		multiview: false,
		backend: 'trellis_selfhost',
	});
	return encodeJobToken({ provider: 'gcp', taskId: task });
}

const handoverKinds = () => failover.recordHandover.mock.calls.map(([kind]) => kind);

beforeEach(() => {
	clock += 30 * MINUTE;
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(clock);
	rows.clear();
	chain.clear();
	refuse.clear();
	submits.length = 0;
	submitSeq = 0;
	statusAnswer = { status: 'running' };
	materialize = async ({ glbUrl }) => ({ id: 'creation-done', glbUrl: `https://three.ws/cdn/${glbUrl.split('/').pop()}` });
	materializeCreation.mockClear();
	createCreation.mockClear();
	markFailed.mockClear();
	markSupersededBy.mockClear();
	markLaneUnhealthy.mockClear();
	failover.recordHandover.mockClear();
	delete process.env.FORGE_HANDOVER_LIMIT_HUNYUAN3D;
});

afterEach(() => {
	vi.useRealTimers();
});

describe.each([
	['/api/forge', forgeHandler],
	['/api/gpt-forge', gptForgeHandler],
])('%s: when the working lane fails after accepting the job', (route, handler) => {
	async function poll(jobId) {
		const res = makeRes();
		await handler(makeReq(route, jobId), res);
		return res;
	}

	// The handover every row below must end in: the same job id keeps running on
	// Hunyuan3D, rebuilt from the same reference image and prompt.
	function expectHandedToHunyuan(res, job) {
		expect(res.body).toMatchObject({ job_id: job, status: 'running', backend: 'hunyuan3d', failover_from: 'trellis_selfhost' });
		const sent = submits.filter((s) => s.mode === 'hunyuan');
		expect(sent).toHaveLength(1);
		expect(sent[0].sourceUrl).toBe(REF);
		expect(sent[0].params).toMatchObject({ images: [REF], prompt: PROMPT });
		expect(chain.get(job)).toMatchObject({ backend: 'hunyuan3d', hop: 1, attempted: ['trellis_selfhost'] });
		expect(handoverKinds()).toContain('handed_over');
	}

	it('accepts then errors: the same job continues on the next lane with the same inputs', async () => {
		const job = seedJob('task-errors');
		statusAnswer = { status: 'failed', error: 'CUDA out of memory' };

		const res = await poll(job);

		expectHandedToHunyuan(res, job);
		expect(markLaneUnhealthy).toHaveBeenCalledWith('trellis_selfhost');
		// The client keeps polling the original id, and the next poll reads the
		// successor, not the dead job.
		statusAnswer = { status: 'running' };
		const next = await poll(job);
		expect(next.body).toMatchObject({ job_id: job, status: 'running', backend: 'hunyuan3d' });
	});

	it('accepts then never finishes: past the 45 minute allowance the job moves on instead of failing', async () => {
		const job = seedJob('task-stalled', { ageMinutes: 46 });
		statusAnswer = { status: 'running' };

		const res = await poll(job);

		expectHandedToHunyuan(res, job);
		expect(markFailed).toHaveBeenCalledWith(expect.objectContaining({ replicateJobId: 'task-stalled', error: expect.stringMatching(/timed out/) }));
		// One slow job is not evidence the lane is broken: it is not cooled.
		expect(markLaneUnhealthy).not.toHaveBeenCalled();
	});

	it('inside the allowance a slow job keeps polling and nothing is handed over', async () => {
		const job = seedJob('task-slow', { ageMinutes: 20 });
		const res = await poll(job);
		expect(res.body).toMatchObject({ job_id: job, status: 'running', backend: 'trellis_selfhost' });
		expect(submits).toHaveLength(0);
	});

	it('the finalizer already failed the row while the worker still says running: the job moves on, no second failure write', async () => {
		const job = seedJob('task-reaped', { ageMinutes: 50, status: 'failed', error: 'generation timed out after 45 minutes' });
		statusAnswer = { status: 'running' };

		const res = await poll(job);

		expectHandedToHunyuan(res, job);
		expect(markFailed).not.toHaveBeenCalled();
		expect(markSupersededBy).toHaveBeenCalledWith(expect.objectContaining({ replicateJobId: 'task-reaped' }));
	});

	it('returns an invalid model file: the lane is cooled and the job moves on instead of delivering it', async () => {
		const job = seedJob('task-invalid');
		statusAnswer = { status: 'done', resultGlbUrl: 'https://model-trellis.example.run.app/tasks/task-invalid/result.glb' };
		materialize = async () => ({ invalidModel: true, error: 'lane returned an unusable model: not a GLB file (68 bytes)' });

		const res = await poll(job);

		expect(materializeCreation).toHaveBeenCalledWith(expect.objectContaining({ rejectInvalidModel: true }));
		expectHandedToHunyuan(res, job);
		expect(res.body.glb_url).toBeUndefined();
		expect(markLaneUnhealthy).toHaveBeenCalledWith('trellis_selfhost');
	});

	it('a valid model is delivered exactly as before', async () => {
		const job = seedJob('task-good');
		statusAnswer = { status: 'done', resultGlbUrl: 'https://model-trellis.example.run.app/tasks/task-good/result.glb' };

		const res = await poll(job);

		expect(res.body).toMatchObject({ job_id: job, status: 'done', glb_url: 'https://three.ws/cdn/result.glb' });
		expect(submits).toHaveLength(0);
	});

	it('unreachable mid-job: polling errors keep the job running inside the allowance', async () => {
		const job = seedJob('task-unreachable-young', { ageMinutes: 5 });
		statusAnswer = () => {
			throw new TypeError('fetch failed');
		};

		const res = await poll(job);

		expect(res.body).toMatchObject({ job_id: job, status: 'running' });
		expect(submits).toHaveLength(0);
		expect(markFailed).not.toHaveBeenCalled();
	});

	it('unreachable past the allowance: the job moves on instead of failing', async () => {
		const job = seedJob('task-unreachable-old', { ageMinutes: 47 });
		statusAnswer = () => {
			throw new TypeError('fetch failed');
		};

		const res = await poll(job);

		expectHandedToHunyuan(res, job);
		expect(markLaneUnhealthy).not.toHaveBeenCalled();
	});

	it('the task vanished from a restarted worker: after the grace window the job moves on', async () => {
		const job = seedJob('task-missing', { ageMinutes: 6 });
		statusAnswer = { status: 'failed', code: 'gcp_task_missing', error: 'gcp task not found' };

		const res = await poll(job);

		expectHandedToHunyuan(res, job);
	});

	it('every lane fails: one specific, counted answer naming the lanes tried, each asked once', async () => {
		const job = seedJob('task-all-fail');
		statusAnswer = { status: 'failed', error: 'CUDA out of memory' };
		refuse.add('hunyuan');
		refuse.add('triposg');

		const res = await poll(job);

		expect(res.body.status).toBe('failed');
		expect(res.body.reason).toBe('all_lanes_failed');
		expect(res.body.lanes_tried).toEqual(expect.arrayContaining(['trellis_selfhost', 'hunyuan3d', 'triposg']));
		expect(res.body.error).toMatch(/engine/i);
		expect(res.body.error).toMatch(/again/i);
		expect(res.body.error).not.toMatch(/CUDA|503|worker/i);
		expect(submits.map((s) => s.mode).sort()).toEqual(['hunyuan', 'triposg']);
		expect(handoverKinds()).toContain('exhausted');
	});

	it('a bad run on the main lane cannot flood a small fallback lane past its handover budget', async () => {
		process.env.FORGE_HANDOVER_LIMIT_HUNYUAN3D = '2';
		statusAnswer = { status: 'failed', error: 'CUDA out of memory' };
		const served = [];
		for (let i = 0; i < 4; i++) {
			const res = await poll(seedJob(`task-burst-${i}`));
			served.push(res.body.backend);
		}
		// Two jobs fit Hunyuan3D's budget; the rest go to the next lane rather
		// than queueing on one GPU, and none of them fails.
		expect(served).toEqual(['hunyuan3d', 'hunyuan3d', 'triposg', 'triposg']);
		expect(submits.filter((s) => s.mode === 'hunyuan')).toHaveLength(2);
		// Held back for budget is not a failure: Hunyuan3D is never cooled for it.
		expect(markLaneUnhealthy).not.toHaveBeenCalledWith('hunyuan3d');
	});
});
