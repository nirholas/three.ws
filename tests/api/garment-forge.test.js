/**
 * Tests for the garment generator endpoint (api/garment-forge.js).
 *
 * The garment-forge Cloud Run worker is stubbed at the HTTP boundary
 * (fetchUpstream), and the public-listing content screen at its module
 * boundary (screenCreation), so this exercises the endpoint's own logic:
 *
 *   - requests that can never become a garment are answered before any
 *     generation starts and before the caller's allowance is charged
 *   - a submit asks the worker to STAGE the garment for review, never to
 *     publish it straight into the public wardrobe, and records who asked
 *   - every terminal job state reads as an honest, actionable message
 *   - publishing is a deliberate, owner-only step behind the same fail-closed
 *     content screen that gates every other public listing, and the owner can
 *     discard a staged piece or remove a published one
 *
 * The worker's own pipeline (placement, fit checks, staging, catalog writes)
 * is covered by its Python suites in workers/garment-forge/.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';

const USER_ID = 'garment-test-user';
let signedInAs = USER_ID;

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => (signedInAs ? { id: signedInAs } : null),
}));

const generateLimit = vi.fn(async () => ({ success: true, reset: Date.now() + 1000 }));
const statusLimit = vi.fn(async () => ({ success: true, reset: Date.now() + 1000 }));
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		clientIp: () => '203.0.113.9',
		limits: {
			...actual.limits,
			mcp3dGenerate: generateLimit,
			mcp3dGenerateRefund: vi.fn(async () => {}),
			mcp3dStatus: statusLimit,
		},
	};
});

vi.mock('../../api/_lib/forge-charge-ledger.js', () => ({
	noteGenerationCharge: vi.fn(),
	recordChargeForJob: vi.fn(async () => {}),
	refundFailedGeneration: vi.fn(async () => {}),
}));

const screenCreation = vi.fn(async () => ({ verdict: 'clear', categories: [], csam: false, reasons: [] }));
// The prompt check Forge batches run before any generation (api/forge-batch.js).
const screenText = vi.fn(async () => ({ checked: true, flagged: false, categories: [] }));
vi.mock('../../api/_lib/content-safety.js', async (importActual) => ({
	...(await importActual()),
	screenCreation: (...args) => screenCreation(...args),
	screenText: (...args) => screenText(...args),
}));

// The fake worker. Each test sets `worker.jobs[id]` and reads `worker.calls`.
const worker = { jobs: {}, calls: [], submitStatus: 202, actionStatus: 200 };
function workerResponse(status, body) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
vi.mock('../../api/_lib/upstream-fetch.js', () => ({
	fetchUpstream: vi.fn(async (url, init = {}) => {
		const u = new URL(url);
		const method = init.method || 'GET';
		const body = init.body ? JSON.parse(init.body) : null;
		worker.calls.push({ method, path: u.pathname, body, auth: init.headers?.authorization });
		if (method === 'POST' && u.pathname === '/generate') {
			if (worker.submitStatus !== 202) return workerResponse(worker.submitStatus, { detail: 'down' });
			return workerResponse(202, { job_id: JOB, status: 'queued' });
		}
		const m = u.pathname.match(/^\/jobs\/([^/]+)(?:\/(publish|discard|unpublish))?$/);
		if (m) {
			const job = worker.jobs[m[1]];
			if (!job) return workerResponse(404, { detail: 'job not found' });
			if (!m[2]) return workerResponse(200, job);
			if (worker.actionStatus !== 200) return workerResponse(worker.actionStatus, { detail: 'refused' });
			const next = { ...job };
			if (m[2] === 'publish') Object.assign(next, { published: true });
			if (m[2] === 'discard') Object.assign(next, { discarded: true });
			if (m[2] === 'unpublish') Object.assign(next, { published: false, removed: true });
			worker.jobs[m[1]] = next;
			return workerResponse(200, next);
		}
		return workerResponse(404, { detail: 'no route' });
	}),
}));

process.env.GCP_GARMENT_FORGE_URL = 'https://garment-forge.example.run.app';
process.env.GCP_RECONSTRUCTION_KEY = 'test-worker-key';

const { default: handler } = await import('../../api/garment-forge.js');

const JOB = '0b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b';
const BASE = 'https://storage.googleapis.com/three-ws-garments/garments/top/navy-tee-0b2c3d/v1';

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		getHeader(n) {
			return this.headers[String(n).toLowerCase()];
		},
		end(b) {
			this.body = b ?? null;
		},
	};
}

function makeReq({ method = 'POST', url = '/api/garment-forge', body = null } = {}) {
	const payload = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
	const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' };
	return stream;
}

async function call(opts) {
	const res = makeRes();
	await handler(makeReq(opts), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

const poll = () => call({ method: 'GET', url: `/api/garment-forge?job=${JOB}` });
const act = (action) => call({ method: 'POST', url: `/api/garment-forge?job=${JOB}&action=${action}` });
const submits = () => worker.calls.filter((c) => c.path === '/generate');

function stagedJob(extra = {}) {
	return {
		job_id: JOB,
		status: 'done',
		stage: 'done',
		// The worker stamps `owner` with the instance that claimed the job;
		// the person who asked is `requester`.
		owner: 'garment-forge-00042-abc:1a2b3c4d',
		requester: USER_ID,
		prompt: 'a navy crew neck t-shirt',
		slot: 'top',
		published: false,
		garment_id: 'navy-tee-0b2c3d',
		glb_url: `${BASE}/garment.glb`,
		manifest_url: `${BASE}/manifest.json`,
		thumb_url: `${BASE}/thumb.webp`,
		coverage: 0.97,
		occludes: ['torso', 'upperArms'],
		...extra,
	};
}

beforeEach(() => {
	signedInAs = USER_ID;
	worker.jobs = {};
	worker.calls = [];
	worker.submitStatus = 202;
	worker.actionStatus = 200;
	generateLimit.mockClear();
	generateLimit.mockImplementation(async () => ({ success: true, reset: Date.now() + 1000 }));
	screenCreation.mockClear();
	screenCreation.mockImplementation(async () => ({ verdict: 'clear', categories: [], csam: false, reasons: [] }));
	screenText.mockClear();
	screenText.mockImplementation(async () => ({ checked: true, flagged: false, categories: [] }));
});

describe('POST /api/garment-forge: answered before any generation starts', () => {
	// Production runs with the worker switched off under the essentials-only
	// cost plan, so this is the answer real shoppers see on /wardrobe. It used
	// to tell them to set two environment variables.
	it('tells a shopper generation is switched off, without operator wording, when the worker is not configured', async () => {
		const saved = process.env.GCP_GARMENT_FORGE_URL;
		delete process.env.GCP_GARMENT_FORGE_URL;
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			for (const r of [await call({ body: { prompt: 'a navy crew neck t-shirt', slot: 'top' } }), await poll()]) {
				expect(r.status).toBe(503);
				expect(r.body.error).toBe('unconfigured');
				expect(r.body.message).not.toMatch(/GCP_|RECONSTRUCTION|env|Cloud Run|workers\//i);
				expect(r.body.message).toMatch(/switched off/i);
				expect(r.body.message).toMatch(/nothing was (started|charged)/i);
				expect(r.body.message).toMatch(/wardrobe/i);
			}
			expect(submits()).toHaveLength(0);
			expect(generateLimit).not.toHaveBeenCalled();
			// The operator detail moves to the server log.
			expect(warn.mock.calls.flat().join(' ')).toMatch(/GCP_GARMENT_FORGE_URL/);
		} finally {
			warn.mockRestore();
			process.env.GCP_GARMENT_FORGE_URL = saved;
		}
	});

	it('refuses a thing that is not worn ("a car" for headwear) without starting a job or charging', async () => {
		const r = await call({ body: { prompt: 'a red sports car', slot: 'headwear' } });
		expect(r.status).toBe(422);
		expect(r.body.error).toBe('not_wearable');
		expect(r.body.message).toMatch(/headwear/);
		expect(r.body.message).toMatch(/\/forge/);
		expect(submits()).toHaveLength(0);
		expect(generateLimit).not.toHaveBeenCalled();
	});

	it('points a garment filed under the wrong slot at the right one', async () => {
		const r = await call({ body: { prompt: 'dark slim denim jeans', slot: 'glasses' } });
		expect(r.status).toBe(422);
		expect(r.body.error).toBe('slot_mismatch');
		expect(r.body.suggested_slot).toBe('bottom');
		expect(submits()).toHaveLength(0);
	});

	it('refuses an unknown slot by naming the real ones', async () => {
		const r = await call({ body: { prompt: 'a wool scarf', slot: 'cape-slot' } });
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('invalid_slot');
		expect(r.body.message).toMatch(/top, bottom, footwear/);
		expect(submits()).toHaveLength(0);
		expect(generateLimit).not.toHaveBeenCalled();
	});

	it('refuses an empty description with an example for the chosen slot', async () => {
		const r = await call({ body: { prompt: '   ', slot: 'footwear' } });
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('invalid_prompt');
		expect(r.body.message).toMatch(/sneakers/);
		expect(submits()).toHaveLength(0);
		expect(generateLimit).not.toHaveBeenCalled();
	});

	it('refuses a description the content check flags, before charging or starting a job', async () => {
		screenText.mockImplementation(async () => ({ checked: true, flagged: true, categories: ['hate'] }));
		const r = await call({ body: { prompt: 'a black t-shirt with a slur printed on it', slot: 'top' } });
		expect(screenText).toHaveBeenCalledWith('a black t-shirt with a slur printed on it');
		expect(r.status).toBe(422);
		expect(r.body.error).toBe('content_blocked');
		expect(r.body.message).toMatch(/content check/);
		expect(r.body.message).toMatch(/rephrase/i);
		expect(r.body.categories).toEqual(['hate']);
		expect(submits()).toHaveLength(0);
		expect(generateLimit).not.toHaveBeenCalled();
	});

	it('still starts the job when the content check cannot answer, since listing is screened again fail-closed', async () => {
		screenText.mockImplementation(async () => { throw new Error('classifier timeout'); });
		const r = await call({ body: { prompt: 'a grey wool beanie', slot: 'headwear' } });
		expect(r.status).toBe(202);
		expect(submits()).toHaveLength(1);
	});

	it('does not spend a content check on a request that is already invalid', async () => {
		await call({ body: { prompt: 'a red sports car', slot: 'headwear' } });
		expect(screenText).not.toHaveBeenCalled();
	});

	it('asks a signed-out caller to sign in and starts nothing', async () => {
		signedInAs = null;
		const r = await call({ body: { prompt: 'a grey wool beanie', slot: 'headwear' } });
		expect(r.status).toBe(401);
		expect(submits()).toHaveLength(0);
	});

	it('answers a spent allowance with a 429 that says when to come back', async () => {
		generateLimit.mockImplementation(async () => ({ success: false, reset: Date.now() + 120_000 }));
		const r = await call({ body: { prompt: 'a grey wool beanie', slot: 'headwear' } });
		expect(r.status).toBe(429);
		expect(r.body.limit).toBe('tool_hourly');
		expect(submits()).toHaveLength(0);
	});

	it('says plainly when the worker cannot take the job, and that nothing was charged', async () => {
		worker.submitStatus = 503;
		const r = await call({ body: { prompt: 'a grey wool beanie', slot: 'headwear' } });
		expect(r.status).toBe(502);
		expect(r.body.error).toBe('garment_forge_unavailable');
		expect(r.body.message).toMatch(/try again/i);
	});
});

describe('POST /api/garment-forge: the job it starts', () => {
	it('asks the worker to stage the garment for review and records who asked', async () => {
		const r = await call({ body: { prompt: '  a navy crew neck   t-shirt ', slot: 'top' } });
		expect(r.status).toBe(202);
		expect(r.body.job_id).toBe(JOB);
		const [sub] = submits();
		expect(sub.body).toEqual({
			prompt: 'a navy crew neck t-shirt',
			slot: 'top',
			publish: 'manual',
			requester: USER_ID,
		});
		expect(sub.auth).toBe('Bearer test-worker-key');
	});
});

describe('GET /api/garment-forge?job=: every end state reads honestly', () => {
	it('a staged garment is ready for review, not published, and marked as the caller\'s own', async () => {
		worker.jobs[JOB] = stagedJob();
		const r = await poll();
		expect(r.status).toBe(200);
		expect(r.body.status).toBe('done');
		expect(r.body.published).toBe(false);
		expect(r.body.mine).toBe(true);
		expect(r.body.glb_url).toBe(`${BASE}/garment.glb`);
		expect(r.body).not.toHaveProperty('owner');
		expect(r.body).not.toHaveProperty('requester');
	});

	it('a job from a worker that predates staging reports itself as already published', async () => {
		const legacy = stagedJob();
		delete legacy.published;
		delete legacy.requester;
		worker.jobs[JOB] = legacy;
		const r = await poll();
		expect(r.body.published).toBe(true);
		expect(r.body.mine).toBe(false);
	});

	it('an image-step failure blames the provider, not the wording, and keeps the log reference', async () => {
		worker.jobs[JOB] = { job_id: JOB, status: 'failed', stage: 'image', error: 'internal error (ref 4f44d82a6a9a)' };
		const r = await poll();
		expect(r.body.status).toBe('failed');
		expect(r.body.error_code).toBe('image_unavailable');
		expect(r.body.error).toMatch(/not your wording/);
		expect(r.body.error).toMatch(/4f44d82a6a9a/);
		expect(r.body.error).toMatch(/Nothing was published/);
		expect(r.body.ref).toBe('4f44d82a6a9a');
	});

	it('a garment that failed its fit check says so and that it was not published', async () => {
		worker.jobs[JOB] = { job_id: JOB, status: 'failed', stage: 'validate', error: 'internal error (ref 0a1b2c3d4e5f)' };
		const r = await poll();
		expect(r.body.error_code).toBe('fit_check_failed');
		expect(r.body.error).toMatch(/fit check/);
		expect(r.body.published).toBe(false);
	});

	it('a failure while saving the reviewed result says the garment was made but not saved', async () => {
		worker.jobs[JOB] = { job_id: JOB, status: 'failed', stage: 'save', error: 'internal error (ref 9a8b7c6d5e4f)' };
		const r = await poll();
		expect(r.body.error_code).toBe('save_failed');
		expect(r.body.error).toMatch(/saving it for your review failed/);
		expect(r.body.error).toMatch(/9a8b7c6d5e4f/);
	});

	it('a refused description asks for a rephrase', async () => {
		worker.jobs[JOB] = {
			job_id: JOB, status: 'failed', stage: 'image',
			error: "reference image refused for slot 'top': prompt blocked: SAFETY. rephrase the garment description",
		};
		const r = await poll();
		expect(r.body.error_code).toBe('prompt_refused');
		expect(r.body.error).toMatch(/Rephrase/);
	});

	it('an unknown job is a 404, a malformed id a 400', async () => {
		expect((await poll()).status).toBe(404);
		const bad = await call({ method: 'GET', url: '/api/garment-forge?job=nope' });
		expect(bad.status).toBe(400);
	});
});

describe('POST /api/garment-forge?job=&action=: publishing is deliberate', () => {
	it('publishes a staged garment for its owner once the listing screen clears it', async () => {
		worker.jobs[JOB] = stagedJob();
		const r = await act('publish');
		expect(r.status).toBe(200);
		expect(r.body.published).toBe(true);
		expect(screenCreation).toHaveBeenCalledWith(expect.objectContaining({
			prompt: 'a navy crew neck t-shirt',
			previewImageUrl: `${BASE}/thumb.webp`,
		}));
		const pub = worker.calls.find((c) => c.path === `/jobs/${JOB}/publish`);
		expect(pub.body).toEqual({ requester: USER_ID });
	});

	it('keeps a garment the screen blocks out of the wardrobe', async () => {
		worker.jobs[JOB] = stagedJob();
		screenCreation.mockImplementation(async () => ({ verdict: 'blocked', categories: ['violence'], csam: false, reasons: [] }));
		const r = await act('publish');
		expect(r.status).toBe(422);
		expect(r.body.error).toBe('listing_blocked');
		expect(worker.calls.some((c) => c.path.endsWith('/publish'))).toBe(false);
	});

	it('fails closed when the screen cannot answer, and says to try again', async () => {
		worker.jobs[JOB] = stagedJob();
		screenCreation.mockImplementation(async () => ({ verdict: 'undecided', categories: [], csam: false, reasons: ['timeout'] }));
		const r = await act('publish');
		expect(r.status).toBe(503);
		expect(r.body.error).toBe('listing_screen_unavailable');
		expect(r.body.message).toMatch(/try again/i);
		expect(worker.calls.some((c) => c.path.endsWith('/publish'))).toBe(false);
	});

	it('refuses to publish someone else\'s garment', async () => {
		worker.jobs[JOB] = stagedJob({ requester: 'someone-else' });
		const r = await act('publish');
		expect(r.status).toBe(403);
		expect(worker.calls.some((c) => c.path.endsWith('/publish'))).toBe(false);
	});

	it('refuses to publish a job that is not finished', async () => {
		worker.jobs[JOB] = stagedJob({ status: 'running', stage: 'rig', published: undefined });
		const r = await act('publish');
		expect(r.status).toBe(409);
		expect(worker.calls.some((c) => c.path.endsWith('/publish'))).toBe(false);
	});

	it('lets the owner discard a staged garment', async () => {
		worker.jobs[JOB] = stagedJob();
		const r = await act('discard');
		expect(r.status).toBe(200);
		expect(r.body.discarded).toBe(true);
		expect(worker.calls.find((c) => c.path === `/jobs/${JOB}/discard`).body).toEqual({ requester: USER_ID });
	});

	it('lets the owner remove a published garment from the wardrobe', async () => {
		worker.jobs[JOB] = stagedJob({ published: true });
		const r = await act('remove');
		expect(r.status).toBe(200);
		expect(r.body.published).toBe(false);
		expect(r.body.removed).toBe(true);
		expect(worker.calls.find((c) => c.path === `/jobs/${JOB}/unpublish`).body).toEqual({ requester: USER_ID });
	});

	it('needs an account for every action', async () => {
		worker.jobs[JOB] = stagedJob();
		signedInAs = null;
		expect((await act('publish')).status).toBe(401);
	});

	it('rejects an unknown action', async () => {
		worker.jobs[JOB] = stagedJob();
		const r = await act('explode');
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('invalid_action');
	});
});
