// The free chain must never call a NIM model NVIDIA has retired.
//
// nvidia/nemotron-3-super-120b-a12b reached end of life on 2026-10-03: every
// call now answers HTTP 410 "has reached its end of life ... and is no longer
// available" (measured by the /api/cron/nvidia-lane-probes probe 2026-11-16).
// chat-models.js moved its NIM default off it, but the lead NIM rung of the
// LLM free chain (one per nvapi key) still pinned it, so every chain walk that
// reached NVIDIA burned one 410 per key before landing on a live model.
//
// Retired ids are listed here with the date NVIDIA's 410 body gives, so a
// future re-pin back onto one fails loudly.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const RETIRED_NIM_MODELS = Object.freeze({
	'nvidia/nemotron-3-super-120b-a12b': '2026-10-03',
	'nvidia/nemotron-3-nano-30b-a3b': '2026-09-10',
	'meta/llama-3.3-70b-instruct': '2026-08-26',
	// Still listed by GET /v1/models, but 404 on the production key while
	// Lightning answered on the same key (measured 2026-12-28).
	'nvidia/nemotron-3-ultra-550b-a55b': '2026-12-28',
});

const ENV_KEYS = ['NVIDIA_API_KEY', 'NVIDIA_FALLBACK_KEYS'];
const saved = {};
let llm;

beforeEach(async () => {
	for (const k of ENV_KEYS) saved[k] = process.env[k];
	process.env.NVIDIA_API_KEY = 'nvapi-x';
	process.env.NVIDIA_FALLBACK_KEYS = 'nvapi-y';
	vi.resetModules();
	llm = await import('../../api/_lib/llm.js');
});

afterEach(() => {
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe('NIM pins in the free chain', () => {
	it('pins no retired NIM model', () => {
		for (const id of llm.NVIDIA_PINNED_MODELS) {
			expect(RETIRED_NIM_MODELS[id], `${id} retired on ${RETIRED_NIM_MODELS[id]}`).toBeUndefined();
		}
	});

	it('routes no direct NIM rung to a retired model, on any key', () => {
		const nim = llm.providerChain().filter((p) => String(p.url || '').includes('integrate.api.nvidia.com'));
		expect(nim.length).toBeGreaterThan(0);
		for (const p of nim) {
			expect(RETIRED_NIM_MODELS[p.model], `${p.name} calls ${p.model}`).toBeUndefined();
		}
	});

	it('still gives each nvapi key its own NIM rung', () => {
		const names = llm.providerChain().map((p) => p.name);
		expect(names).toContain('nvidia');
		expect(names).toContain('nvidia#2');
	});

	// 2026-12-28: forge health read `nvidia: 404 Not Found` because the first NIM
	// rung, which is the one the probe pings, was on Ultra. Both paths must send
	// the same model to the same endpoint.
	it('the health probe and a real completion call the live model on the NIM chat endpoint', async () => {
		const NIM = 'https://integrate.api.nvidia.com/v1/chat/completions';
		const LIVE = 'nvidia/nemotron-3.5-lightning-30b-a3b';
		expect(llm.NVIDIA_PINNED_MODELS[0]).toBe(LIVE);
		const sent = [];
		const realFetch = globalThis.fetch;
		// NVIDIA as measured: Lightning answers, any other id is a 404.
		globalThis.fetch = vi.fn(async (url, opts = {}) => {
			if (String(url) !== NIM) return new Response('{}', { status: 503 });
			const body = JSON.parse(opts.body);
			sent.push({ model: body.model, auth: new Headers(opts.headers).get('authorization'), thinking: body.chat_template_kwargs?.enable_thinking });
			if (body.model !== LIVE) return new Response('404 page not found', { status: 404, statusText: 'Not Found' });
			return new Response(JSON.stringify({ model: LIVE, choices: [{ message: { content: 'pong' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
		});
		try {
			const { probeLlmHealth } = await import('../../api/_lib/llm-health.js');
			const health = await probeLlmHealth();
			expect(health.nvidia).toMatchObject({ status: 'ok' });
			expect(sent).toEqual([{ model: LIVE, auth: 'Bearer nvapi-x', thinking: false }]);

			sent.length = 0;
			const out = await llm.llmComplete({ user: 'ping', timeoutMs: 20_000 });
			expect(out).toMatchObject({ provider: 'nvidia', text: 'pong' });
			expect(sent).toEqual([{ model: LIVE, auth: 'Bearer nvapi-x', thinking: false }]);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});
