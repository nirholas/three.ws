// A Hugging Face chain that fails because every Space is out of GPU quota will
// stay out of quota for hours, so one probe per five minutes is mostly wasted
// caller time. Quota exhaustion therefore pauses the lane for much longer than
// an ordinary failure, and a later short failure never shortens that pause.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRegenProvider } from '../../api/_providers/huggingface.js';
import {
	HF_LANE_COOLDOWN_SECONDS,
	HF_QUOTA_COOLDOWN_SECONDS,
	hfLaneCooling,
	markLaneUnhealthy,
	laneCooldownKey,
} from '../../api/_lib/forge-lane-health.js';
import { clearProviderCooldown, providerCooldownUntil } from '../../api/_lib/provider-health.js';
import { HF_QUOTA_RESET_KEY, freeLaneOutage, noteFreeQuotaReset } from '../../api/_lib/forge-capacity.js';

const ORIGINAL_FETCH = globalThis.fetch;
const saved = {};
const ENV = ['HF_TOKEN', 'HF_RECONSTRUCT_SPACES'];

// Emulates the Gradio queue API: POST /call/<api> hands back an event id, then
// GET /call/<api>/<id> streams either an error event or nothing useful.
function gradio(errorData) {
	return vi.fn(async (url, init = {}) => {
		if ((init.method || 'GET') === 'POST') {
			return new Response(JSON.stringify({ event_id: 'evt-1' }), { status: 200 });
		}
		return new Response(`event: error\ndata: ${errorData}\n\n`, {
			status: 200,
			headers: { 'content-type': 'text/event-stream' },
		});
	});
}

beforeEach(async () => {
	for (const k of ENV) saved[k] = process.env[k];
	process.env.HF_TOKEN = 'hf_test';
	process.env.HF_RECONSTRUCT_SPACES = 'tencent/Hunyuan3D-2.1:generation_all,tencent/Hunyuan3D-2:generation_all';
	await clearProviderCooldown(laneCooldownKey('huggingface'));
});
afterEach(async () => {
	for (const k of ENV) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	globalThis.fetch = ORIGINAL_FETCH;
	vi.restoreAllMocks();
	await clearProviderCooldown(laneCooldownKey('huggingface'));
});

const submit = () =>
	createRegenProvider().submit({
		mode: 'reconstruct',
		sourceUrl: 'https://cdn.example/a.png',
		params: { images: ['https://cdn.example/a.png'] },
	});

describe('Hugging Face quota exhaustion cools the lane long', () => {
	it('uses a window well beyond the ordinary chain-failure pause', () => {
		expect(HF_QUOTA_COOLDOWN_SECONDS).toBeGreaterThanOrEqual(HF_LANE_COOLDOWN_SECONDS * 4);
	});

	it('flags the failure and pauses the lane for the quota window when every Space is out of quota', async () => {
		// /call says only `data: null`; the queue route carries the quota message.
		const call = gradio('null');
		globalThis.fetch = vi.fn(async (url, init) => {
			const u = String(url);
			if (u.endsWith('/config')) return new Response(JSON.stringify({ dependencies: [{ api_name: 'generation_all' }] }), { status: 200 });
			if (u.includes('/queue/data')) {
				const done = { msg: 'process_completed', success: false, output: { error: 'You have exceeded your ZeroGPU runs limit.' } };
				return new Response(`data: ${JSON.stringify(done)}\n\n`, { status: 200 });
			}
			return call(url, init);
		});
		const err = await submit().catch((e) => e);
		expect(err.code).toBe('all_providers_failed');
		expect(err.quotaExhausted).toBe(true);
		expect(await hfLaneCooling()).toBe(true);
		const until = await providerCooldownUntil(laneCooldownKey('huggingface'));
		const remaining = (until - Date.now()) / 1000;
		expect(remaining).toBeGreaterThan(HF_LANE_COOLDOWN_SECONDS * 2);
		expect(remaining).toBeLessThanOrEqual(HF_QUOTA_COOLDOWN_SECONDS);
	});

	it('does not call a failure quota when nothing said so', async () => {
		globalThis.fetch = gradio('null');
		const err = await submit().catch((e) => e);
		expect(err.code).toBe('all_providers_failed');
		expect(err.quotaExhausted).toBe(false);
		expect(await hfLaneCooling()).toBe(false);
	});

	it('does not flag or pause for a failure that is not quota', async () => {
		globalThis.fetch = gradio('"CUDA out of memory"');
		const err = await submit().catch((e) => e);
		expect(err.code).toBe('all_providers_failed');
		expect(err.quotaExhausted).toBeFalsy();
		expect(await hfLaneCooling()).toBe(false);
	});
});

describe('a Space that refuses the enqueue for payment or rate reasons counts as exhausted', () => {
	// Credits used up answer 402, a drained ZeroGPU quota or a rate limit answers
	// 429. Neither says "quota" in the body every time, and neither recovers in a
	// few minutes, so both pause the lane for the long window.
	it.each([402, 429])('HTTP %i on every Space pauses the lane for the quota window', async (status) => {
		globalThis.fetch = vi.fn(async () => new Response('{"error":"try later"}', { status }));
		const err = await submit().catch((e) => e);
		expect(err.code).toBe('all_providers_failed');
		expect(err.quotaExhausted).toBe(true);
		const until = await providerCooldownUntil(laneCooldownKey('huggingface'));
		expect((until - Date.now()) / 1000).toBeGreaterThan(HF_LANE_COOLDOWN_SECONDS * 2);
	});

	it('HTTP 500 is an ordinary failure and keeps the short pause', async () => {
		globalThis.fetch = vi.fn(async () => new Response('boom', { status: 500 }));
		const err = await submit().catch((e) => e);
		expect(err.code).toBe('all_providers_failed');
		expect(err.quotaExhausted).toBeFalsy();
	});

	it('a mix of quota and a plain failure is not treated as quota exhaustion', async () => {
		let n = 0;
		globalThis.fetch = vi.fn(async (url, init = {}) => {
			if ((init.method || 'GET') === 'POST') {
				n += 1;
				return n <= 2 ? new Response('{"event_id":"e"}', { status: 200 }) : new Response('boom', { status: 500 });
			}
			return new Response('event: error\ndata: null\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
		});
		const err = await submit().catch((e) => e);
		expect(err.code).toBe('all_providers_failed');
		expect(err.quotaExhausted).toBeFalsy();
	});
});

describe('markLaneUnhealthy never shortens a standing pause', () => {
	it('keeps the longer window when a shorter failure lands after it', async () => {
		await markLaneUnhealthy('huggingface', HF_QUOTA_COOLDOWN_SECONDS);
		const before = await providerCooldownUntil(laneCooldownKey('huggingface'));
		await markLaneUnhealthy('huggingface', HF_LANE_COOLDOWN_SECONDS);
		const after = await providerCooldownUntil(laneCooldownKey('huggingface'));
		expect(after).toBeGreaterThanOrEqual(before);
	});

	it('still extends a pause when the new window is longer', async () => {
		await markLaneUnhealthy('huggingface', 60);
		const before = await providerCooldownUntil(laneCooldownKey('huggingface'));
		await markLaneUnhealthy('huggingface', 600);
		const after = await providerCooldownUntil(laneCooldownKey('huggingface'));
		expect(after).toBeGreaterThan(before);
	});
});

describe('the note that the daily GPU time is used up', () => {
	afterEach(() => clearProviderCooldown(HF_QUOTA_RESET_KEY));

	// A Space that builds a model; `refuseToken` makes it refuse the account and
	// serve the same request anonymously, as a spent account does.
	const building = ({ refuseToken = false } = {}) =>
		vi.fn(async (url, init = {}) => {
			const u = String(url);
			const authed = Boolean(new Headers(init.headers).get('authorization'));
			if ((init.method || 'GET') === 'POST') {
				if (refuseToken && authed) return new Response('{"error":"quota exceeded"}', { status: 429 });
				return new Response('{"event_id":"e"}', { status: 200 });
			}
			if (u.includes('/call/')) {
				const out = JSON.stringify([{ url: 'https://tencent-hunyuan3d-2.hf.space/file=/tmp/a.glb', path: '/tmp/a.glb' }]);
				return new Response(`event: complete\ndata: ${out}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
			}
			const glb = Buffer.alloc(20);
			glb.write('glTF', 0);
			glb.writeUInt32LE(2, 4);
			glb.writeUInt32LE(20, 8);
			return new Response(glb, { status: 200 });
		});

	it('is dropped when the account builds again, so a brief pause does not say "come back in 5 hours"', async () => {
		await noteFreeQuotaReset(5 * 3600);
		globalThis.fetch = building();
		await submit();
		expect(await freeLaneOutage()).toBeNull();
		await markLaneUnhealthy('huggingface', 60);
		const outage = await freeLaneOutage();
		expect(outage.usedUp).toBe(false);
		expect(outage.retryAfter).toBeLessThanOrEqual(60);
	});

	it('stands when only the anonymous allowance served', async () => {
		await noteFreeQuotaReset(5 * 3600);
		globalThis.fetch = building({ refuseToken: true });
		await submit();
		expect(await freeLaneOutage()).toMatchObject({ usedUp: true });
	});
});
