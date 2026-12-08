// The two iterate pages (src/forge-conversational-refine.js and
// src/forge-studio/forge-iterate.js) send one Idempotency-Key per request the
// person made: the Retry button resends the same request object and so the same
// key, and any changed request ("Generate anyway", "Rebuild the shape", "Do that
// again") is a new object with a new key. A send that finds the same request
// still being started (409) waits for it instead of failing or starting another.

import { describe, it, expect, vi } from 'vitest';
import { iterateKey, postIterate } from '../src/shared/iterate-request.js';

const answer = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

describe('iterateKey', () => {
	it('is stable for one request object and new for a changed copy or another request', () => {
		const request = { instruction: 'add a cape', mode: 'auto' };
		const k = iterateKey(request);
		expect(k).toBeTruthy();
		expect(iterateKey(request)).toBe(k);
		expect(iterateKey({ ...request, mode: 'shape' })).not.toBe(k);
		expect(iterateKey({ instruction: 'add a cape', mode: 'auto' })).not.toBe(k);
	});
});

describe('postIterate', () => {
	it('sends the key, waits out a 409 in progress and returns the first answer', async () => {
		const answers = [answer(409, { error: 'idempotency_in_progress', retry_after: 2 }), answer(200, { ok: true, glbUrl: 'https://three.ws/cdn/v.glb' })];
		const fetchImpl = vi.fn(async () => answers.shift());
		const sleep = vi.fn(async () => {});
		const { res, data } = await postIterate({ body: { mode: 'variation' }, key: 'k-1', headers: { 'x-forge-client': 'c' }, fetchImpl, sleep, isCurrent: () => true });
		expect(res.status).toBe(200);
		expect(data.glbUrl).toBe('https://three.ws/cdn/v.glb');
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		for (const [url, init] of fetchImpl.mock.calls) {
			expect(url).toBe('/api/forge-iterate');
			expect(init.headers['idempotency-key']).toBe('k-1');
			expect(init.headers['x-forge-client']).toBe('c');
		}
		expect(sleep).toHaveBeenCalledWith(2000);
	});

	it('stops waiting once the person started something else', async () => {
		const fetchImpl = vi.fn(async () => answer(409, { error: 'idempotency_in_progress', retry_after: 2 }));
		const { res } = await postIterate({ body: {}, key: 'k-2', fetchImpl, sleep: async () => {}, isCurrent: () => false });
		expect(res.status).toBe(409);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('gives up waiting after its window and hands back the 409', async () => {
		let t = 0;
		const fetchImpl = vi.fn(async () => answer(409, { error: 'idempotency_in_progress', retry_after: 2 }));
		const { res } = await postIterate({ body: {}, key: 'k-3', fetchImpl, sleep: async (ms) => { t += ms; }, now: () => t, isCurrent: () => true, maxWaitMs: 5_000 });
		expect(res.status).toBe(409);
		expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(4);
	});
});
