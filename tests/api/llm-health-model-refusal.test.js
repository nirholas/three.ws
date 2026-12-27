// NVIDIA lists models an account may not call and answers those with a 404 that
// is about the model, not the key. Production, 2026-12-27: health read
// `nvidia: 404 Not Found` for a model id that is in NVIDIA's live catalog, with
// nothing to say whether the key, the id or the lane was at fault. The probe now
// asks the key's other model, as a real call does, and names what was refused.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { probeLlmHealth } = await import('../../api/_lib/llm-health.js');
const { NVIDIA_ULTRA_MODEL, NVIDIA_NEMOTRON_MODEL, NVIDIA_PINNED_MODELS } = await import('../../api/_lib/llm.js');

const ORIGINAL_ENV = { ...process.env };
const NOT_FOR_ACCOUNT = JSON.stringify({ status: 404, title: 'Not Found', detail: "Function '9b96341b-aaaa': Not found for account 'SECRET-ACCT'" });
let asked;

// `answers` maps a model id to [status, body]; anything else answers 200.
function nim(answers) {
	asked = [];
	globalThis.fetch = vi.fn(async (url, init) => {
		if (!String(url).startsWith('https://integrate.api.nvidia.com/v1/chat/completions')) throw new Error(`unexpected ${url}`);
		const { model } = JSON.parse(init.body);
		asked.push(model);
		const [status, body] = answers[model] || [200, '{}'];
		return new Response(body, { status, statusText: status === 404 ? 'Not Found' : status === 410 ? 'Gone' : '' });
	});
}
const realFetch = globalThis.fetch;

beforeEach(() => {
	for (const k of Object.keys(process.env)) if (/_API_KEY|_TOKEN|GOOGLE_CLOUD_PROJECT|XAI|GROK|CLOUDFLARE/.test(k)) delete process.env[k];
	process.env.NVIDIA_API_KEY = 'nvapi-test';
});
afterEach(() => {
	process.env = { ...ORIGINAL_ENV };
	globalThis.fetch = realFetch;
});

describe('a model the NVIDIA key cannot call', () => {
	it('asks the pinned model first and stops there when it answers', async () => {
		nim({});
		expect((await probeLlmHealth()).nvidia).toMatchObject({ status: 'ok', model: NVIDIA_ULTRA_MODEL });
		expect(asked).toEqual([NVIDIA_PINNED_MODELS[0]]);
	});

	it('reads ok on the other model, and still names the refused one', async () => {
		nim({ [NVIDIA_ULTRA_MODEL]: [404, NOT_FOR_ACCOUNT] });
		const { nvidia, overall } = await probeLlmHealth();
		expect(nvidia).toMatchObject({ status: 'ok', model: NVIDIA_NEMOTRON_MODEL, unavailable_models: [{ model: NVIDIA_ULTRA_MODEL, error: expect.stringMatching(/account has no access/) }] });
		expect(overall).toBe('ok');
		expect(asked).toEqual([NVIDIA_ULTRA_MODEL, NVIDIA_NEMOTRON_MODEL]);
	});

	it('is an error naming both models when both are refused, and never prints the account id', async () => {
		nim({ [NVIDIA_ULTRA_MODEL]: [404, NOT_FOR_ACCOUNT], [NVIDIA_NEMOTRON_MODEL]: [410, 'gone'] });
		const { nvidia, overall } = await probeLlmHealth();
		expect(nvidia.status).toBe('error');
		expect(nvidia.error).toContain(NVIDIA_ULTRA_MODEL);
		expect(nvidia.error).toContain(NVIDIA_NEMOTRON_MODEL);
		expect(JSON.stringify(nvidia)).not.toContain('SECRET-ACCT');
		expect(overall).toBe('down');
	});

	it('does not ask a second model about a throttle or a bad key', async () => {
		for (const status of [401, 429]) {
			nim({ [NVIDIA_ULTRA_MODEL]: [status, '{}'] });
			expect((await probeLlmHealth()).nvidia.status).toBe('error');
			expect(asked).toEqual([NVIDIA_ULTRA_MODEL]);
		}
	});
});
