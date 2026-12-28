// A spending refusal as the assistant sees it, and what keeps a dead engine from
// costing the request its time: NVIDIA's short probe, the image rungs' back-off.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const RESET = '2026-12-29T08:00:00.000Z';
const REFUSAL = { error: 'rate_limited', reason: 'spend_limited', limit: 'capacity', message: '3D generation is at capacity for now. It frees up in about 9 hours.', retry_after: 32_400, reset_at: RESET };
const MONEY = /replicate|dollar|credit|billing|payment|spend|charged|\$/i;

afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe('a spending refusal reaches the assistant whole', () => {
	it('the forge client keeps the message, the reason, the wait and the reset time', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(REFUSAL), { status: 429 })));
		const { startForge } = await import('../../api/_mcp-studio/gpt-forge-client.js');
		const err = await startForge('https://three.ws', { prompt: 'a red mug', tier: 'standard' }).catch((e) => e);
		expect(err).toMatchObject({ code: 'busy', reason: 'spend_limited', serverMessage: REFUSAL.message, retryAfter: 32_400, resetAt: RESET });
	});

	it('an ordinary busy answer still drops its copy', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'rate_limited', message: 'queued behind a few others', retry_after: 10 }), { status: 429 })));
		const { startForge } = await import('../../api/_mcp-studio/gpt-forge-client.js');
		const err = await startForge('https://three.ws', { prompt: 'a red mug', tier: 'standard' }).catch((e) => e);
		expect(err.serverMessage).toBeUndefined();
		expect(err.reason).toBeUndefined();
	});

	it('a submit collected later through its ticket says the same', async () => {
		const { resolveTicket } = await import('../../api/_lib/forge-submit-ticket.js');
		expect(resolveTicket({ status: 429, body: REFUSAL })).toEqual({ kind: 'failed', busy: true, retryAfter: 32_400, limited: 'spend_limited', resetAt: RESET, message: REFUSAL.message });
	});

	it('check_job tells the person when it frees up, in no words about money', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ job_id: 't1.x', status: 'failed', error: REFUSAL.message, reason: 'busy', refusal: 'spend_limited', retry_after: 32_400, reset_at: RESET }), { status: 200 })));
		const { collectJob } = await import('../../api/_mcp-studio/tools.js');
		const out = await collectJob('https://three.ws', 't1.x');
		expect(out.isError).toBe(true);
		expect(out.structuredContent).toMatchObject({ reason: 'spend_limited', retry_after: 32_400, reset_at: RESET });
		expect(out.content[0].text).toMatch(/at capacity.*about 9 hours/s);
		expect(out.content[0].text).not.toMatch(MONEY);
	});

	it('text_to_3d and image_to_3d answer with the reason and the reset time', async () => {
		const { classifyToolError, failureResult } = await import('../../api/_mcp3d/agent-errors.js');
		const out = failureResult(classifyToolError({ code: 'spend_limited', retryAfter: 32_400, resetAt: RESET }));
		expect(out.structuredContent).toMatchObject({ code: 'rate_limited', reason: 'spend_limited', reset_at: RESET, retry_after: 32_400, retryable: true });
		expect(out.content[0].text).toMatch(/at capacity for now.*about 9 hours, not before/);
		expect(out.content[0].text).not.toMatch(MONEY);
	});
});

describe('an engine that keeps failing stops costing the request', () => {
	const KEY = 'test-credit-rung';
	it('repeated 402s double the pause up to six hours, and one success resets it', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const b = await import('../../api/_lib/image-rung-breaker.js');
			await b.resetImageRungBreakers([KEY]);
			const broke = Object.assign(new Error('Purchase pre-paid credits'), { providerStatus: 402 });
			const waits = [];
			for (let i = 0; i < 9; i++) {
				const { cooldownSeconds } = await b.recordRungFailure(KEY, broke);
				waits.push(cooldownSeconds);
				vi.setSystemTime(Date.now() + cooldownSeconds * 1000 + 1000);
			}
			expect(waits).toEqual([300, 600, 1200, 2400, 4800, 9600, 19200, 21600, 21600]);
			const entry = (await b.readRungStates([KEY])).get(KEY);
			expect(entry.state).toBe('half_open');
			await b.recordRungSuccess(KEY, entry);
			expect((await b.recordRungFailure(KEY, broke)).cooldownSeconds).toBe(300);
			await b.resetImageRungBreakers([KEY]);
		} finally {
			vi.useRealTimers();
		}
	});

	describe('NVIDIA', () => {
		beforeEach(async () => {
			vi.stubEnv('NVIDIA_API_KEY', 'nvapi-test');
			vi.spyOn(console, 'warn').mockImplementation(() => {});
			await (await import('../../api/_lib/nvcf-lane-health.js')).noteNimLaneSuccess();
		});

		it('is asked once, briefly, while it has been failing', async () => {
			const fetchSpy = vi.fn(async () => new Response('', { status: 504 }));
			vi.stubGlobal('fetch', fetchSpy);
			const { createNvidiaProvider } = await import('../../api/_providers/nvidia.js');
			await expect(createNvidiaProvider().textTo3d({ prompt: 'a mug', probe: true })).rejects.toMatchObject({ providerStatus: 504 });
			expect(fetchSpy).toHaveBeenCalledTimes(1);
			expect(fetchSpy.mock.calls[0][1].headers['nvcf-poll-seconds']).toBe('5');
		});

		it('a healthy lane keeps its full window', async () => {
			const fetchSpy = vi.fn(async () => new Response('', { status: 202, headers: { 'nvcf-reqid': 'req-1' } }));
			vi.stubGlobal('fetch', fetchSpy);
			const { createNvidiaProvider } = await import('../../api/_providers/nvidia.js');
			expect((await createNvidiaProvider().textTo3d({ prompt: 'a mug' })).taskId).toBe('req-1');
			expect(fetchSpy.mock.calls[0][1].headers['nvcf-poll-seconds']).toBe('30');
		});

		it('remembers what it answered, without links or keys, and a finished model ends the streak', async () => {
			const h = await import('../../api/_lib/nvcf-lane-health.js');
			const err = Object.assign(new Error('errored at https://x.example/a nvapi-abc123'), { code: 'provider_error', providerStatus: 504 });
			await h.noteNimLaneFailure(err);
			await h.noteNimLaneFailure(err);
			expect(await h.nimFailureStreak()).toBe(2);
			expect(await h.nimLastFailure()).toMatchObject({ code: 'provider_error', http_status: 504, detail: 'errored at [link] [redacted]', consecutive_failures: 2 });
			await h.noteNimPollOutcome('req-1', { status: 'done' });
			expect(await h.nimFailureStreak()).toBe(0);
		});

		it('an account fault is reported by its code only', async () => {
			const h = await import('../../api/_lib/nvcf-lane-health.js');
			await h.noteNimLaneFailure(Object.assign(new Error('account 123 has no credits'), { code: 'insufficient_credits', providerStatus: 402 }));
			expect(await h.nimLastFailure()).toMatchObject({ code: 'insufficient_credits', http_status: 402, detail: null });
		});
	});
});
