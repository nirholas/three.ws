// The studio MCP client (api/_mcp-studio/gpt-forge-client.js) gives a submit
// that timed out one more try on the accept path. Without a key that resend is a
// second job whenever the first submit was still running on the server. Every
// startForge attempt now carries an Idempotency-Key: a resend of the same
// request reuses it (the server answers with the first job, or 409 while it is
// still being started, which the client waits out), and a deliberately
// different request (high degraded to standard) gets its own.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { startForge } from '../api/_mcp-studio/gpt-forge-client.js';

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

const timeout = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' });
const answer = (status, body, headers = {}) => ({
	ok: status >= 200 && status < 300,
	status,
	headers: { get: (n) => headers[String(n).toLowerCase()] ?? null },
	json: async () => body,
});
const keyOf = (call) => call[1].headers['idempotency-key'];

describe('startForge sends one key per request, reused on its own resend', () => {
	it('a resend after a submit timeout carries the same key, so the server collects the first job', async () => {
		let n = 0;
		globalThis.fetch = vi.fn(async () => {
			n += 1;
			if (n === 1) throw timeout();
			return answer(200, { job_id: 'job-first', status: 'queued' }, { 'idempotent-replayed': 'true' });
		});
		const out = await startForge('https://three.ws', { prompt: 'a lamp', tier: 'standard' });
		expect(out.job_id).toBe('job-first');
		expect(globalThis.fetch).toHaveBeenCalledTimes(2);
		const [first, second] = globalThis.fetch.mock.calls.map(keyOf);
		expect(first).toBeTruthy();
		expect(second).toBe(first);
	});

	it('waits out a 409 idempotency_in_progress and returns the first job instead of failing', async () => {
		const answers = [
			answer(409, { error: 'idempotency_in_progress', retry_after: 0.01 }),
			answer(200, { job_id: 'job-first', status: 'queued' }),
		];
		globalThis.fetch = vi.fn(async () => answers.shift());
		const out = await startForge('https://three.ws', { prompt: 'a lamp', tier: 'standard' });
		expect(out.job_id).toBe('job-first');
		expect(globalThis.fetch).toHaveBeenCalledTimes(2);
		expect(keyOf(globalThis.fetch.mock.calls[1])).toBe(keyOf(globalThis.fetch.mock.calls[0]));
	});

	it('a degraded high to standard resend is a different request, so it gets a different key', async () => {
		const answers = [answer(402, { error: 'payment_required' }), answer(202, { job_id: 'job-standard', status: 'queued' })];
		globalThis.fetch = vi.fn(async () => answers.shift());
		const out = await startForge('https://three.ws', { prompt: 'a lamp', tier: 'high' });
		expect(out.job_id).toBe('job-standard');
		const [high, standard] = globalThis.fetch.mock.calls.map(keyOf);
		expect(high).toBeTruthy();
		expect(standard).toBeTruthy();
		expect(standard).not.toBe(high);
	});

	it('two separate calls never share a key', async () => {
		globalThis.fetch = vi.fn(async () => answer(202, { job_id: 'job-x', status: 'queued' }));
		await startForge('https://three.ws', { prompt: 'a lamp', tier: 'standard' });
		await startForge('https://three.ws', { prompt: 'a lamp', tier: 'standard' });
		const [a, b] = globalThis.fetch.mock.calls.map(keyOf);
		expect(a).not.toBe(b);
	});
});
