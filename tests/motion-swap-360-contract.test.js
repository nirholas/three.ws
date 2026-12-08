// Contract C3 (prompts/finish/_context/insta360-00-CONTEXT.md) between the
// /motion-swap page, api/motion-swap.js, the GCP provider and
// workers/model-video2motion. Two seams were found broken by the 2026-12-08
// contract audit (work order 347):
//   - the page sends subject.t_s (the clip time the person was picked at) and
//     the API rebuilt the subject without it, so it never reached the worker;
//   - the page offers a "pick the person again" retry when a failed job
//     carries error_code subject_not_found, but neither the provider nor the
//     status endpoint relayed a code, so that retry could never appear.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const auth = { user: { id: 'u-1', email: 'a@example.test' } };
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => auth.user,
	getSessionUser: async () => auth.user,
}));

vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: new Proxy({}, { get: () => async () => ({ success: true, reset: Date.now() + 1000 }) }),
	clientIp: () => '203.0.113.9',
}));

const fetchUpstreamMock = vi.fn();
vi.mock('../api/_lib/upstream-fetch.js', () => ({
	fetchUpstream: (...args) => fetchUpstreamMock(...args),
}));

const ENV = {
	GCP_RECONSTRUCTION_KEY: 'test-bearer-key',
	GCP_RECONSTRUCTION_URL: 'https://recon.example.test',
	GCP_VIDEO2MOTION_URL: 'https://v2m.example.test',
	PUBLIC_APP_ORIGIN: 'https://three.ws',
};
const prior = {};

function call(handler, { body, url = '/api/motion-swap', method = 'POST' } = {}) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			headers: {},
			headersSent: false,
			setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
			getHeader(k) { return this.headers[k.toLowerCase()]; },
			removeHeader(k) { delete this.headers[k.toLowerCase()]; },
			writeHead(c, h) { this.statusCode = c; Object.entries(h || {}).forEach(([k, v]) => this.setHeader(k, v)); return this; },
			write() { return true; },
			end(b) {
				this.headersSent = true;
				let parsed = null;
				try { parsed = b ? JSON.parse(String(b)) : null; } catch { parsed = null; }
				resolve({ status: this.statusCode, body: parsed });
			},
		};
		Promise.resolve(
			handler(
				{
					method,
					url,
					headers: { host: 'three.ws', origin: 'https://three.ws', 'content-type': 'application/json' },
					body,
					socket: { remoteAddress: '203.0.113.9' },
				},
				res,
			),
		).then(() => { if (!res.headersSent) resolve({ status: res.statusCode, body: null }); });
	});
}

let handler;
beforeEach(async () => {
	for (const [k, v] of Object.entries(ENV)) {
		prior[k] = process.env[k];
		process.env[k] = v;
	}
	fetchUpstreamMock.mockReset();
	vi.resetModules();
	({ default: handler } = await import('../api/motion-swap.js'));
});

afterEach(() => {
	for (const k of Object.keys(ENV)) {
		if (prior[k] === undefined) delete process.env[k];
		else process.env[k] = prior[k];
	}
});

const VIDEO = 'https://three.ws/cdn/motion-swap/uploads/a/clip.mp4';

async function submitEquirect(subject) {
	fetchUpstreamMock.mockResolvedValueOnce({ ok: true, status: 202, json: async () => ({ task_id: 'v2m-task-1' }) });
	return call(handler, { body: { video_url: VIDEO, projection: 'equirect', subject } });
}

function workerBody() {
	const sent = fetchUpstreamMock.mock.calls.find((c) => /\/infer$/.test(c[0]));
	expect(sent, 'no /infer call reached the worker').toBeTruthy();
	return JSON.parse(sent[1].body);
}

describe('POST /api/motion-swap passes the 360 subject through to the worker (C3)', () => {
	it('keeps subject.t_s, the clip time the person was picked at', async () => {
		const out = await submitEquirect({ yaw_deg: -42.5, pitch_deg: 3, t_s: 12.4 });
		expect(out.status).toBe(202);
		expect(workerBody()).toMatchObject({
			video_url: VIDEO,
			projection: 'equirect',
			subject: { yaw_deg: -42.5, pitch_deg: 3, t_s: 12.4 },
		});
	});

	it('sends yaw and pitch alone when the pick carries no time', async () => {
		const out = await submitEquirect({ yaw_deg: 10, pitch_deg: -5 });
		expect(out.status).toBe(202);
		expect(workerBody().subject).toEqual({ yaw_deg: 10, pitch_deg: -5 });
	});

	it.each([[-1], [91], ['12'], [true]])('refuses t_s %s with invalid_subject', async (t_s) => {
		const out = await submitEquirect({ yaw_deg: 10, pitch_deg: -5, t_s });
		expect(out.status).toBe(400);
		expect(out.body.error).toBe('invalid_subject');
		expect(fetchUpstreamMock).not.toHaveBeenCalled();
	});
});

describe('GET /api/motion-swap relays the worker failure code (C3)', () => {
	it('returns error_code subject_not_found so the page offers the re-pick retry', async () => {
		const submitted = await submitEquirect({ yaw_deg: 0, pitch_deg: 0 });
		expect(submitted.status).toBe(202);
		fetchUpstreamMock.mockResolvedValueOnce({
			ok: true,
			status: 200,
			json: async () => ({
				task_id: 'v2m-task-1',
				status: 'failed',
				error: 'no person was found anywhere in the 360 video',
				error_code: 'subject_not_found',
			}),
		});
		const out = await call(handler, {
			method: 'GET',
			url: `/api/motion-swap?job=${encodeURIComponent(submitted.body.job_id)}`,
		});
		expect(out.status).toBe(200);
		expect(out.body).toMatchObject({
			status: 'failed',
			error: 'no person was found anywhere in the 360 video',
			error_code: 'subject_not_found',
		});
	});

	it('reports error_code null when the worker sent none, and never relays a malformed code', async () => {
		const submitted = await submitEquirect({ yaw_deg: 0, pitch_deg: 0 });
		fetchUpstreamMock.mockResolvedValueOnce({
			ok: true,
			status: 200,
			json: async () => ({ status: 'failed', error: 'internal error (ref abc)', error_code: '<script>' }),
		});
		const out = await call(handler, {
			method: 'GET',
			url: `/api/motion-swap?job=${encodeURIComponent(submitted.body.job_id)}`,
		});
		expect(out.body.status).toBe('failed');
		expect(out.body.error_code).toBeNull();
	});
});
