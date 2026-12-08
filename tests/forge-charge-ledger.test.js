// The charge ledger: what a generation charged is kept beside its job so a job
// its lane fails on a later poll hands the allowance back, exactly once, and a
// job that failed on the caller's own unusable photo keeps its charge.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const refunds = { paid: [], free: [], daily: [] };

function listRedis() {
	const lists = new Map();
	return {
		lists,
		async rpush(k, ...v) {
			const l = lists.get(k) || [];
			l.push(...v);
			lists.set(k, l);
			return l.length;
		},
		async lpop(k) {
			const l = lists.get(k);
			return l && l.length ? l.shift() : null;
		},
		async expire() {
			return 1;
		},
	};
}

async function load(redis) {
	vi.resetModules();
	vi.doMock('../api/_lib/redis.js', () => ({ getRedis: () => redis, isRedisAuthError: () => false }));
	vi.doMock('../api/_lib/rate-limit.js', () => ({
		limits: {
			mcp3dGenerateRefund: async (k) => refunds.paid.push(k),
			mcp3dGenerateFreeRefund: async (k, m) => refunds.free.push([k, m]),
		},
	}));
	vi.doMock('../api/_lib/forge-scale.js', () => ({ dailyPaidRefund: async (k) => refunds.daily.push(k) }));
	return import('../api/_lib/forge-charge-ledger.js');
}

beforeEach(() => {
	refunds.paid = [];
	refunds.free = [];
	refunds.daily = [];
});
afterEach(() => {
	vi.doUnmock('../api/_lib/redis.js');
	vi.doUnmock('../api/_lib/rate-limit.js');
	vi.doUnmock('../api/_lib/forge-scale.js');
});

describe.each([
	['Redis', () => listRedis()],
	['this instance (no Redis)', () => null],
])('charge ledger on %s', (_label, makeRedis) => {
	it('binds a running job to its charge and refunds every bucket once when it fails', async () => {
		const L = await load(makeRedis());
		const res = {};
		L.noteGenerationCharge(res, { hourly: { key: 'user:a', free: false } });
		L.noteGenerationCharge(res, { dailyKey: 'user:a' });
		L.bindChargeToJob(res, 202, { job_id: 'job-1', status: 'queued' });
		await L.settleChargeWrites(res);
		expect(await L.refundFailedGeneration('job-1', 'worker crashed')).toBe(1);
		expect(refunds.paid).toEqual(['user:a']);
		expect(refunds.daily).toEqual(['user:a']);
		expect(await L.refundFailedGeneration('job-1', 'worker crashed')).toBe(0);
		expect(refunds.paid).toEqual(['user:a']);
	});

	it('refunds the free bucket at the multiplier it was charged at', async () => {
		const L = await load(makeRedis());
		const res = {};
		L.noteGenerationCharge(res, { hourly: { key: 'user:f', free: true, multiplier: 3 } });
		await L.recordChargeForJob(res, 'tool:job-f');
		expect(await L.refundFailedGeneration('tool:job-f', 'lane down')).toBe(1);
		expect(refunds.free).toEqual([['user:f', 3]]);
	});

	it('keeps the charge when the caller’s own photo was unusable', async () => {
		const L = await load(makeRedis());
		const res = {};
		L.noteGenerationCharge(res, { hourly: { key: 'user:b', free: false } });
		L.bindChargeToJob(res, 200, { job_id: 'job-2', status: 'running' });
		await L.settleChargeWrites(res);
		expect(await L.refundFailedGeneration('job-2', 'input image unusable: no subject')).toBe(0);
		expect(refunds.paid).toEqual([]);
	});

	it('records nothing for a finished model, a failed answer or an error status', async () => {
		const L = await load(makeRedis());
		for (const [status, body] of [
			[200, { job_id: 'job-3', status: 'done' }],
			[200, { job_id: 'job-3', status: 'failed' }],
			[503, { job_id: 'job-3', status: 'queued' }],
		]) {
			const res = {};
			L.noteGenerationCharge(res, { hourly: { key: 'user:c', free: false } });
			L.bindChargeToJob(res, status, body);
			await L.settleChargeWrites(res);
		}
		expect(await L.refundFailedGeneration('job-3', 'lane down')).toBe(0);
	});

	it('refunds every request that shared one coalesced job', async () => {
		const L = await load(makeRedis());
		for (const key of ['user:x', 'user:y']) {
			const res = {};
			L.noteGenerationCharge(res, { hourly: { key, free: false } });
			L.bindChargeToJob(res, 200, { job_id: 'job-4', status: 'queued' });
			await L.settleChargeWrites(res);
		}
		expect(await L.refundFailedGeneration('job-4', 'lane down')).toBe(2);
		expect(refunds.paid.sort()).toEqual(['user:x', 'user:y']);
	});
	it('moves a job\'s charges to the job that took it over, each exactly once', async () => {
		const L = await load(makeRedis());
		for (const key of ['user:m', 'user:n']) {
			const res = {};
			L.noteGenerationCharge(res, { hourly: { key, free: true } });
			await L.recordChargeForJob(res, 'tool:job-old');
		}
		const [first, second] = await Promise.all([
			L.moveCharges('tool:job-old', 'tool:job-new'),
			L.moveCharges('tool:job-old', 'tool:job-new'),
		]);
		expect(first + second).toBe(2);
		expect(await L.refundFailedGeneration('tool:job-old', 'lane down')).toBe(0);
		expect(await L.refundFailedGeneration('tool:job-new', 'lane down')).toBe(2);
		expect(refunds.free.map(([k]) => k).sort()).toEqual(['user:m', 'user:n']);
		expect(await L.moveCharges('tool:job-new', 'tool:job-new')).toBe(0);
	});
});

describe('charge ledger when Redis fails mid-flight', () => {
	it('keeps the charge in memory and still refunds it', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const down = async () => {
			throw new Error('ECONNRESET');
		};
		const L = await load({ rpush: down, lpop: down, expire: down });
		const res = {};
		L.noteGenerationCharge(res, { hourly: { key: 'user:z', free: false } });
		L.bindChargeToJob(res, 200, { job_id: 'job-5', status: 'queued' });
		await L.settleChargeWrites(res);
		expect(await L.refundFailedGeneration('job-5', 'lane down')).toBe(1);
		expect(refunds.paid).toEqual(['user:z']);
		warn.mockRestore();
	});
});
