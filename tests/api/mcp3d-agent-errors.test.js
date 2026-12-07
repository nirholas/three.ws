// The 3D generation tools on /api/mcp-3d answer an agent in a shape it can act
// on: a submit hands back a job handle (or a structured timeout) inside the
// client's call budget, every failure class carries a stable code, a plain
// sentence, whether and when to retry and a help link, and a finished job
// carries the GLB link, a viewer link, format, size and engine.
//
// Only the network boundaries are stood in: the image ladder (textToImage), the
// reconstruction provider's submit/status, the rate limiter's store and the
// HEAD request that reads the GLB size.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET ||= 'vitest-ephemeral-jwt-secret-00000000000000';

const h = vi.hoisted(() => ({
	rate: { success: true },
	textToImage: null,
	gcp: null,
	head: null,
}));

vi.mock('../../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: new Proxy({}, { get: () => async () => ({ reset: Date.now() + 30_000, ...h.rate }) }),
}));

vi.mock('../../api/_mcp3d/text-to-image.js', async (orig) => ({
	...(await orig()),
	textToImage: (...a) => h.textToImage(...a),
}));

vi.mock('../../api/_providers/gcp.js', async (orig) => ({
	...(await orig()),
	createRegenProvider: () => {
		if (!h.gcp) throw new Error('GCP_RECONSTRUCTION_KEY env var is required for the gcp provider');
		return h.gcp;
	},
}));

vi.mock('../../api/_providers/replicate.js', async (orig) => ({
	...(await orig()),
	createRegenProvider: () => {
		throw new Error('REPLICATE_API_TOKEN env var is required for the replicate provider');
	},
}));

vi.mock('../../api/_lib/ssrf-guard.js', async (orig) => ({
	...(await orig()),
	assertSafePublicUrl: async (u) => {
		const url = new URL(u);
		if (url.protocol !== 'https:' || url.hostname === 'localhost') throw new Error('blocked');
		return url;
	},
	fetchSafePublicUrlPinned: (...a) => h.head(...a),
}));

const { toolDefs } = await import('../../api/_mcp3d/tools/studio.js');
const { SUBMIT_BUDGET_MS } = await import('../../api/_mcp3d/agent-errors.js');

const tool = (name) => toolDefs.find((d) => d.name === name);
const AUTH = { userId: 'user-1' };
const REQ = { headers: {} };
const IMAGE = 'https://three.ws/cdn/forge/ref-image.png';
const GLB = 'https://three.ws/cdn/forge/3c0152ec-0acb-47e5-a0fd-532320b754fd.glb';
const never = () => new Promise(() => {});
const gcpJobId = (mode) => Buffer.from(JSON.stringify({ mode, taskId: 't-1', baseUrl: 'https://worker.example' })).toString('base64url');

function expectStructuredFailure(out, code) {
	expect(out.isError).toBe(true);
	const sc = out.structuredContent;
	expect(sc.error).toBeTruthy();
	expect(sc.code).toBe(code);
	expect(typeof sc.message).toBe('string');
	expect(sc.message).toMatch(/^[A-Z].*\.$/);
	expect(typeof sc.retryable).toBe('boolean');
	expect(sc.help_url).toMatch(/^https:\/\/\S+$/);
	expect(out.content[0].text).toContain(sc.message);
	expect(out.content[0].text).toContain(sc.help_url);
	if (sc.retryable) expect(sc.retry_after).toBeGreaterThan(0);
	return sc;
}

beforeEach(() => {
	process.env.GCP_RECONSTRUCTION_KEY = 'test-key';
	h.rate = { success: true };
	h.textToImage = vi.fn(async () => ({ imageUrl: IMAGE, model: 'flux' }));
	h.gcp = {
		supportsMode: () => true,
		submit: vi.fn(async () => ({ extJobId: gcpJobId('reconstruct'), eta: 120, backend: 'gcp' })),
		status: vi.fn(async () => ({ status: 'running' })),
	};
	h.head = vi.fn(async () => ({ ok: true, headers: new Headers({ 'content-length': '2690000' }) }));
});

afterEach(() => {
	vi.useRealTimers();
	delete process.env.GCP_RECONSTRUCTION_KEY;
});

describe('text_to_3d answers within the client budget', () => {
	it('returns a job handle and tells the agent to poll generation_status', async () => {
		const out = await tool('text_to_3d').handler({ prompt: 'a worn leather armchair' }, AUTH, REQ);
		expect(out.isError).toBeUndefined();
		expect(out.structuredContent).toMatchObject({ status: 'queued', engine: 'three-image', preview_image_url: IMAGE });
		expect(out.structuredContent.job_id).toBeTruthy();
		expect(out.content[0].text).toContain('generation_status');
	});

	it('gives the image ladder a budget that leaves room for the submit', async () => {
		await tool('text_to_3d').handler({ prompt: 'a worn leather armchair' }, AUTH, REQ);
		const opts = h.textToImage.mock.calls[0][1];
		expect(opts.budgetMs).toBeGreaterThan(0);
		expect(opts.budgetMs).toBeLessThan(SUBMIT_BUDGET_MS);
	});

	it('a stalled image ladder comes back as a retryable timeout inside the budget', async () => {
		vi.useFakeTimers();
		h.textToImage = vi.fn(never);
		const started = Date.now();
		const pending = tool('text_to_3d').handler({ prompt: 'a worn leather armchair' }, AUTH, REQ);
		await vi.advanceTimersByTimeAsync(SUBMIT_BUDGET_MS);
		const out = await pending;
		expect(Date.now() - started).toBeLessThanOrEqual(SUBMIT_BUDGET_MS);
		const sc = expectStructuredFailure(out, 'timeout');
		expect(sc.retryable).toBe(true);
		expect(h.gcp.submit).not.toHaveBeenCalled();
	});

	it('a stalled provider submit comes back as a timeout that keeps the drawn image', async () => {
		vi.useFakeTimers();
		h.gcp.submit = vi.fn(never);
		const started = Date.now();
		const pending = tool('text_to_3d').handler({ prompt: 'a worn leather armchair' }, AUTH, REQ);
		await vi.advanceTimersByTimeAsync(SUBMIT_BUDGET_MS);
		const out = await pending;
		expect(Date.now() - started).toBeLessThanOrEqual(SUBMIT_BUDGET_MS);
		const sc = expectStructuredFailure(out, 'timeout');
		expect(sc.preview_image_url).toBe(IMAGE);
		expect(sc.message).toContain('image_to_3d');
	});
});

describe('image_to_3d answers within the client budget', () => {
	it('a stalled provider submit comes back as a retryable timeout', async () => {
		vi.useFakeTimers();
		h.gcp.submit = vi.fn(never);
		const pending = tool('image_to_3d').handler({ image_url: IMAGE }, AUTH, REQ);
		await vi.advanceTimersByTimeAsync(SUBMIT_BUDGET_MS);
		const sc = expectStructuredFailure(await pending, 'timeout');
		expect(sc.retryable).toBe(true);
	});

	it('the mesh tools share the bound: a stalled remesh submit times out inside the budget', async () => {
		vi.useFakeTimers();
		h.gcp.submit = vi.fn(never);
		const started = Date.now();
		const pending = tool('remesh_model').handler({ mesh_url: GLB }, AUTH, REQ);
		await vi.advanceTimersByTimeAsync(SUBMIT_BUDGET_MS);
		const out = await pending;
		expect(Date.now() - started).toBeLessThanOrEqual(SUBMIT_BUDGET_MS);
		expectStructuredFailure(out, 'timeout');
	});
});

describe('each failure class has a stable structured answer', () => {
	it('rate_limited: our own limiter, with the wait in seconds and nothing started', async () => {
		h.rate = { success: false, reset: Date.now() + 30_000 };
		const sc = expectStructuredFailure(await tool('text_to_3d').handler({ prompt: 'a teapot' }, AUTH, REQ), 'rate_limited');
		expect(sc.retryable).toBe(true);
		expect(sc.retry_after).toBeGreaterThanOrEqual(29);
		expect(sc.retry_after).toBeLessThanOrEqual(30);
		expect(h.textToImage).not.toHaveBeenCalled();
	});

	it('rate_limited: the status poll limiter too', async () => {
		h.rate = { success: false, reset: Date.now() + 5_000 };
		const sc = expectStructuredFailure(await tool('generation_status').handler({ job_id: gcpJobId('reconstruct') }, AUTH, REQ), 'rate_limited');
		expect(sc.retry_after).toBeLessThanOrEqual(5);
	});

	it('rate_limited: a busy image engine carries its stated wait', async () => {
		h.textToImage = vi.fn(async () => {
			throw Object.assign(new Error('Image generation is briefly busy upstream, please retry in a few seconds.'), { code: 'rate_limited', queued: true, retryAfter: 12 });
		});
		const sc = expectStructuredFailure(await tool('text_to_3d').handler({ prompt: 'a teapot' }, AUTH, REQ), 'rate_limited');
		expect(sc.retry_after).toBe(12);
	});

	it('rate_limited: a busy reconstruction provider carries its stated wait', async () => {
		h.gcp.submit = vi.fn(async () => {
			throw Object.assign(new Error('busy'), { code: 'rate_limited', retryAfter: 7 });
		});
		const sc = expectStructuredFailure(await tool('image_to_3d').handler({ image_url: IMAGE }, AUTH, REQ), 'rate_limited');
		expect(sc.retry_after).toBe(7);
	});

	it('safety_blocked: not retryable as-is, says to rephrase', async () => {
		h.textToImage = vi.fn(async () => {
			throw Object.assign(new Error('nim flux withheld the image (CONTENT_FILTERED)'), { code: 'safety_blocked' });
		});
		const sc = expectStructuredFailure(await tool('text_to_3d').handler({ prompt: 'a teapot' }, AUTH, REQ), 'safety_blocked');
		expect(sc.retryable).toBe(false);
		expect(sc.message).toMatch(/rephrase|Describe/i);
		expect(sc.message).not.toMatch(/nim|flux/i);
	});

	it('engine_unavailable: no reconstruction provider configured, without naming env vars', async () => {
		h.gcp = null;
		delete process.env.GCP_RECONSTRUCTION_KEY;
		const out = await tool('text_to_3d').handler({ prompt: 'a teapot' }, AUTH, REQ);
		const sc = expectStructuredFailure(out, 'engine_unavailable');
		expect(sc.retryable).toBe(false);
		expect(JSON.stringify(out)).not.toMatch(/REPLICATE_API_TOKEN|GCP_RECONSTRUCTION_KEY/);
		expect(sc.message).toContain('forge_free');
	});

	it('engine_unavailable: the image ladder has no rung configured', async () => {
		h.textToImage = vi.fn(async () => {
			throw Object.assign(new Error('text-to-image is not configured: set NVIDIA_API_KEY'), { code: 'unconfigured' });
		});
		const out = await tool('text_to_3d').handler({ prompt: 'a teapot' }, AUTH, REQ);
		expectStructuredFailure(out, 'engine_unavailable');
		expect(JSON.stringify(out)).not.toContain('NVIDIA_API_KEY');
	});

	it('upstream_error: an unreachable provider after the image is drawn keeps the image', async () => {
		h.gcp.submit = vi.fn(async () => {
			throw Object.assign(new Error('gcp reconstruct service unreachable: fetch failed'), { code: 'provider_unreachable', status: 502 });
		});
		const out = await tool('text_to_3d').handler({ prompt: 'a teapot' }, AUTH, REQ);
		const sc = expectStructuredFailure(out, 'upstream_error');
		expect(sc.retryable).toBe(true);
		expect(sc.retry_after).toBe(30);
		expect(sc.preview_image_url).toBe(IMAGE);
		expect(JSON.stringify(out)).not.toContain('gcp reconstruct service');
	});

	it('invalid_input: image_to_3d with no image', async () => {
		const sc = expectStructuredFailure(await tool('image_to_3d').handler({}, AUTH, REQ), 'invalid_input');
		expect(sc.retryable).toBe(false);
		expect(h.gcp.submit).not.toHaveBeenCalled();
	});

	it('invalid_input: image_to_3d with a private URL', async () => {
		const sc = expectStructuredFailure(await tool('image_to_3d').handler({ image_url: 'https://localhost/a.png' }, AUTH, REQ), 'invalid_input');
		expect(sc.message).toMatch(/public https/);
	});

	it('unknown_job: a malformed job id is not reported as a failed generation', async () => {
		h.gcp.status = vi.fn(async () => ({ status: 'failed', error: 'malformed ext_job_id' }));
		const sc = expectStructuredFailure(await tool('generation_status').handler({ job_id: 'bogus-job-id-123' }, AUTH, REQ), 'unknown_job');
		expect(sc.retryable).toBe(false);
		expect(sc.job_id).toBe('bogus-job-id-123');
		expect(sc.message).not.toMatch(/generation failed/i);
	});

	it('generation_failed: a job that failed says so and how to recover', async () => {
		h.gcp.status = vi.fn(async () => ({ status: 'failed', error: 'oom' }));
		const out = await tool('generation_status').handler({ job_id: gcpJobId('reconstruct') }, AUTH, REQ);
		const sc = expectStructuredFailure(out, 'generation_failed');
		expect(sc).toMatchObject({ status: 'failed', error: 'oom', retryable: false });
		expect(sc.message).toMatch(/text_to_3d|image_to_3d/);
	});
});

describe('generation_status on a finished or running job', () => {
	it('a finished model carries GLB, viewer link, format, size and engine', async () => {
		h.gcp.status = vi.fn(async () => ({ status: 'done', resultGlbUrl: GLB }));
		const jobId = gcpJobId('reconstruct');
		const out = await tool('generation_status').handler({ job_id: jobId }, AUTH, REQ);
		expect(out.isError).toBeUndefined();
		expect(out.structuredContent).toEqual({
			job_id: jobId,
			status: 'done',
			glb_url: GLB,
			viewer_url: `https://three.ws/viewer?src=${encodeURIComponent(GLB)}`,
			format: 'glb',
			size_bytes: 2690000,
			engine: 'three-image',
		});
		expect(out.content[0].text).toContain(out.structuredContent.viewer_url);
		expect(h.head.mock.calls[0][1].method).toBe('HEAD');
	});

	it('a size the host does not report is null, and the result still arrives', async () => {
		h.gcp.status = vi.fn(async () => ({ status: 'done', resultGlbUrl: GLB }));
		h.head = vi.fn(async () => {
			throw new Error('ETIMEDOUT');
		});
		const out = await tool('generation_status').handler({ job_id: gcpJobId('reconstruct') }, AUTH, REQ);
		expect(out.structuredContent).toMatchObject({ status: 'done', glb_url: GLB, size_bytes: null, format: 'glb' });
	});

	it('a mesh operation names the operation instead of a generation engine', async () => {
		h.gcp.status = vi.fn(async () => ({ status: 'done', resultGlbUrl: GLB }));
		const out = await tool('generation_status').handler({ job_id: gcpJobId('remesh') }, AUTH, REQ);
		expect(out.structuredContent).toMatchObject({ engine: null, operation: 'remesh' });
	});

	it('a running job says when to poll again', async () => {
		const out = await tool('generation_status').handler({ job_id: gcpJobId('reconstruct') }, AUTH, REQ);
		expect(out.isError).toBeUndefined();
		expect(out.structuredContent.status).toBe('running');
		expect(out.structuredContent.poll_after).toBeGreaterThan(0);
		expect(out.content[0].text).toMatch(/generation_status again in \d+ s/);
	});
});
