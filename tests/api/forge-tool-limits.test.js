/**
 * The shared tool allowance (the mcp3d generation buckets every editing tool
 * draws on), driven through the real /api/forge-rembg handler with the real
 * refund hook and charge ledger. Only the limiter counts, the account check,
 * the URL guard and the GPU worker are replaced.
 *
 *   - per account: the bucket is the signed-in user, not the address;
 *   - a limiter denial is a 429 naming the tool limit and hands back nothing
 *     (it never took a hit);
 *   - a submit that fails before a job exists is not charged;
 *   - a job the worker fails later is refunded once on its terminal poll,
 *     never for an input the worker could not use.
 *
 * Every other tool shares the same wiring; the source check at the end pins
 * the order (charge, then the refund hook) and the poll-time refund in each.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';

const used = new Map(); // bucket key -> hits
const LIMIT = 3;
vi.mock('../../api/_lib/rate-limit.js', async (orig) => {
	const actual = await orig();
	return {
		...actual,
		clientIp: () => '198.51.100.7',
		limits: {
			...actual.limits,
			mcp3dGenerate: async (key) => {
				const n = used.get(key) || 0;
				if (n >= LIMIT) return { success: false, limit: LIMIT, remaining: 0, reset: Date.now() + 60_000 };
				used.set(key, n + 1);
				return { success: true, limit: LIMIT, remaining: LIMIT - n - 1, reset: Date.now() + 60_000 };
			},
			mcp3dGenerateRefund: async (key) => {
				used.set(key, Math.max(0, (used.get(key) || 0) - 1));
				return true;
			},
			mcp3dStatus: async () => ({ success: true, limit: 600, remaining: 599, reset: Date.now() + 60_000 }),
		},
	};
});
vi.mock('../../api/_lib/redis.js', async (orig) => ({ ...(await orig()), getRedis: () => null }));

let user = 'tool-user-1';
vi.mock('../../api/_lib/creator-account.js', () => ({
	requireCreator: async () => ({ user: { id: user } }),
}));
vi.mock('../../api/_lib/ssrf.js', async (orig) => ({
	...(await orig()),
	assertPublicHttpsUrl: async (u) => u,
}));

let submitImpl;
let statusImpl;
vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({
		supportsMode: () => true,
		submit: (...a) => submitImpl(...a),
		status: (...a) => statusImpl(...a),
	}),
}));

const handler = (await import('../../api/forge-rembg.js')).default;

function makeRes() {
	const res = new EventEmitter();
	Object.assign(res, {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		end(b) {
			this.body = b ? JSON.parse(b) : null;
			this.emit('finish');
		},
	});
	return res;
}
const settle = () => new Promise((r) => setTimeout(r, 5));

async function call(method, { body, jobId } = {}) {
	const req = {
		method,
		url: jobId ? `/api/forge-rembg?job=${jobId}` : '/api/forge-rembg',
		headers: { 'content-type': 'application/json' },
		on(event, cb) {
			if (event === 'data' && body) cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
	const res = makeRes();
	await handler(req, res);
	await settle();
	return res;
}
const submit = () => call('POST', { body: { image_url: 'https://cdn.example/photo.png' } });
const charged = () => used.get(`user:${user}`) || 0;

let seq = 0;
beforeEach(() => {
	user = `tool-user-${++seq}`;
	submitImpl = async () => ({ extJobId: `rembg-job-${seq}-abcdefghijklmnop`, eta: 20 });
	statusImpl = async () => ({ status: 'running' });
});

describe('the shared tool allowance', () => {
	it('is keyed by account: the same person is one bucket whatever address they use', async () => {
		await submit();
		await submit();
		expect(charged()).toBe(2);
		expect(used.has('198.51.100.7')).toBe(false);
	});

	it('a limiter denial is a 429 naming the tool limit, with the standard headers, and refunds nothing', async () => {
		used.set(`user:${user}`, LIMIT);
		const res = await submit();
		expect(res.statusCode).toBe(429);
		expect(res.body.limit).toBe('tool_hourly');
		expect(res.body.retry_after).toBeGreaterThan(0);
		expect(res.headers['retry-after']).toBe(String(res.body.retry_after));
		expect(res.headers['ratelimit-limit']).toBe(String(LIMIT));
		expect(res.headers['ratelimit-remaining']).toBe('0');
		// The denial took no hit, so it must not hand one back either.
		expect(charged()).toBe(LIMIT);
	});

	it('a submit the worker rejects before a job exists costs nothing', async () => {
		submitImpl = async () => {
			throw new Error('worker unreachable');
		};
		const res = await submit();
		expect(res.statusCode).toBe(502);
		expect(charged()).toBe(0);
	});

	it('a job the worker fails later is refunded once on the terminal poll', async () => {
		const sub = await submit();
		expect(sub.statusCode).toBe(202);
		expect(charged()).toBe(1);
		statusImpl = async () => ({ status: 'failed', error: 'CUDA out of memory' });
		await call('GET', { jobId: sub.body.job_id });
		expect(charged()).toBe(0);
		await call('GET', { jobId: sub.body.job_id });
		expect(charged()).toBe(0);
	});

	it('a job that failed on an unusable input keeps its charge', async () => {
		const sub = await submit();
		statusImpl = async () => ({ status: 'failed', error: 'input image unusable: blank frame' });
		await call('GET', { jobId: sub.body.job_id });
		expect(charged()).toBe(1);
	});

	it('a finished job keeps its charge', async () => {
		const sub = await submit();
		statusImpl = async () => ({ status: 'done', resultImageUrl: 'https://cdn.example/cut.png' });
		await call('GET', { jobId: sub.body.job_id });
		expect(charged()).toBe(1);
	});
});

describe('every tool on the shared allowance is wired the same way', () => {
	const TOOLS = [
		'forge-splat',
		'forge-stylize',
		'forge-holopart',
		'forge-scene-objects',
		'forge-segment',
		'forge-rembg',
		'forge-motion',
		'scene-capture',
		'forge-remesh',
		'garment-forge',
		'pano-scene',
		'reality-capture',
	];

	it.each(TOOLS)('%s registers its refund only after the limiter admitted the request', (tool) => {
		const src = readFileSync(new URL(`../../api/${tool}.js`, import.meta.url), 'utf8');
		const denial = src.indexOf('if (!rl.success)');
		const hook = src.indexOf('refundUnlessServed(res');
		expect(denial).toBeGreaterThan(-1);
		expect(hook).toBeGreaterThan(denial);
	});

	it.each(TOOLS)('%s names its limit on the submit 429', (tool) => {
		const src = readFileSync(new URL(`../../api/${tool}.js`, import.meta.url), 'utf8');
		const denial = src.slice(src.indexOf('if (!rl.success)'), src.indexOf('refundUnlessServed(res'));
		expect(denial).toMatch(/limit: 'tool_hourly'/);
	});

	it.each(TOOLS.filter((t) => t !== 'reality-capture'))(
		'%s records its charge under the job id and refunds it when the job fails',
		(tool) => {
			const src = readFileSync(new URL(`../../api/${tool}.js`, import.meta.url), 'utf8');
			expect(src).toMatch(/await recordChargeForJob\(res, `tool:/);
			// The charge id is either passed inline or bound once to a `tool:<job>`
			// constant that every refund in the handler reuses (forge-scene-objects).
			const inline = /await refundFailedGeneration\(`tool:/.test(src);
			const viaConst = /const chargeId = `tool:/.test(src) && /await refundFailedGeneration\(chargeId\b/.test(src);
			expect(inline || viaConst).toBe(true);
		},
	);
});
