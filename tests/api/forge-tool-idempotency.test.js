/**
 * Every Forge GPU tool endpoint runs a repeated request once: the same
 * Idempotency-Key from the same account starts one worker job, a duplicate that
 * arrives while the first runs is told to wait (409), and one that arrives after
 * gets the first answer back instead of a second job and a second charge.
 *
 * The wrapper's own race and store-failure cases are in
 * tests/api/forge-idempotency-race.test.js. This file proves the tool endpoints
 * are actually behind it: one end to end (holopart, with the worker held open
 * so the duplicate lands mid-flight) and every tool's POST routed through it
 * under its own scope.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

vi.setConfig({ testTimeout: 20_000 });

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async (req) => {
		const id = req.headers['x-test-user'];
		return id ? { id } : null;
	},
}));

let releaseSubmit = null;
let submitCount = 0;
const submit = vi.fn(async () => {
	submitCount += 1;
	const n = submitCount;
	if (releaseSubmit === 'hold') await new Promise((resolve) => { releaseSubmit = resolve; });
	return { extJobId: `task-tool-${n}-${'x'.repeat(20)}`, eta: 60 };
});

vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({ supportsMode: () => true, submit, status: vi.fn() }),
}));

vi.mock('../../api/_lib/ssrf.js', async (importOriginal) => {
	const mod = await importOriginal();
	return {
		...mod,
		assertPublicHttpsUrl: vi.fn(async (url) => {
			const parsed = new URL(url);
			if (parsed.protocol !== 'https:') throw new mod.SsrfError('https required');
			return url;
		}),
	};
});

const charge = vi.fn(async () => ({ success: true, reset: Date.now() + 1000 }));
const refund = vi.fn(async () => {});
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		clientIp: () => '203.0.113.9',
		limits: {
			...actual.limits,
			mcp3dGenerate: (...a) => charge(...a),
			mcp3dGenerateRefund: (...a) => refund(...a),
			mcp3dStatus: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
	};
});

const scopes = [];
vi.mock('../../api/_lib/forge-idempotency.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		withToolIdempotency: (req, res, tool, startJob, opts) => {
			scopes.push(`tool:${tool}`);
			return actual.withToolIdempotency(req, res, tool, startJob, opts);
		},
	};
});

function makeRes() {
	const res = new EventEmitter();
	Object.assign(res, {
		statusCode: 200,
		headers: {},
		body: null,
		headersSent: false,
		setHeader(n, v) { this.headers[String(n).toLowerCase()] = v; },
		getHeader(n) { return this.headers[String(n).toLowerCase()]; },
		removeHeader(n) { delete this.headers[String(n).toLowerCase()]; },
		writeHead(code, hdrs) {
			this.statusCode = code;
			for (const [k, v] of Object.entries(hdrs || {})) this.setHeader(k, v);
			return this;
		},
		end(b) {
			this.body = b == null ? null : String(b);
			this.headersSent = true;
			this.emit('finish');
		},
	});
	return res;
}

function makeReq({ url, body, key, user = 'tool-user-1' }) {
	const payload = body == null ? '' : JSON.stringify(body);
	const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	stream.method = 'POST';
	stream.url = url;
	stream.headers = {
		'content-type': 'application/json',
		'x-forwarded-for': '203.0.113.9',
		...(user ? { 'x-test-user': user } : {}),
		...(key ? { 'idempotency-key': key } : {}),
	};
	return stream;
}

const json = (res) => (res.body ? JSON.parse(res.body) : null);
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	submit.mockClear();
	charge.mockClear();
	refund.mockClear();
	submitCount = 0;
	releaseSubmit = null;
	scopes.length = 0;
});

describe('a tool job is started once per Idempotency-Key', () => {
	it('holopart: a duplicate mid-flight waits, a later one replays the first job, one charge', async () => {
		const { default: handler } = await import('../../api/forge-holopart.js');
		const body = { mesh_url: 'https://storage.googleapis.com/bucket/segment/part_02.glb', seed: 7 };
		const key = 'tool-key-holopart-0001';

		releaseSubmit = 'hold';
		const firstRes = makeRes();
		const first = handler(makeReq({ url: '/api/forge-holopart', body, key }), firstRes);
		for (let i = 0; i < 50 && typeof releaseSubmit !== 'function'; i++) await tick();
		expect(typeof releaseSubmit).toBe('function');

		const dupRes = makeRes();
		await handler(makeReq({ url: '/api/forge-holopart', body, key }), dupRes);
		expect(dupRes.statusCode).toBe(409);
		expect(json(dupRes).error).toBe('idempotency_in_progress');

		releaseSubmit();
		await first;
		expect(firstRes.statusCode).toBe(202);
		const jobId = json(firstRes).job_id;

		const againRes = makeRes();
		await handler(makeReq({ url: '/api/forge-holopart', body, key }), againRes);
		expect(againRes.statusCode).toBe(202);
		expect(againRes.headers['idempotent-replayed']).toBe('true');
		expect(json(againRes).job_id).toBe(jobId);

		expect(submit).toHaveBeenCalledTimes(1);
		expect(charge).toHaveBeenCalledTimes(1);
		expect(refund).not.toHaveBeenCalled();
	});

	it('holopart: the same key from another account is its own job', async () => {
		const { default: handler } = await import('../../api/forge-holopart.js');
		const body = { mesh_url: 'https://storage.googleapis.com/bucket/segment/part_03.glb' };
		const key = 'tool-key-holopart-0002';
		const a = makeRes();
		await handler(makeReq({ url: '/api/forge-holopart', body, key, user: 'tool-user-a' }), a);
		const b = makeRes();
		await handler(makeReq({ url: '/api/forge-holopart', body, key, user: 'tool-user-b' }), b);
		expect(a.statusCode).toBe(202);
		expect(b.statusCode).toBe(202);
		expect(json(a).job_id).not.toBe(json(b).job_id);
		expect(submit).toHaveBeenCalledTimes(2);
	});

	const TOOLS = [
		['remesh', '../../api/forge-remesh.js'],
		['stylize', '../../api/forge-stylize.js'],
		['segment', '../../api/forge-segment.js'],
		['rembg', '../../api/forge-rembg.js'],
		['motion', '../../api/forge-motion.js'],
		['holopart', '../../api/forge-holopart.js'],
		['splat', '../../api/forge-splat.js'],
		['scene-objects', '../../api/forge-scene-objects.js'],
		['gameready', '../../api/forge-gameready.js'],
	];

	it.each(TOOLS)('%s: POST runs behind the idempotency wrapper under its own scope', async (scope, path) => {
		const { default: handler } = await import(path);
		const res = makeRes();
		// An invalid body: the handler refuses it, so no worker is called, but the
		// request must have passed through the wrapper on its way in.
		await handler(makeReq({ url: `/api/forge-${scope}`, body: { unused: true }, key: `tool-key-${scope}-0003` }), res);
		expect(scopes).toContain(`tool:${scope}`);
		expect(submit).not.toHaveBeenCalled();
	});
});
