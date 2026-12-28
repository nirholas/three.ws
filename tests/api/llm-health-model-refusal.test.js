// NVIDIA lists models an account may not call and answers those with a 404 that
// is about the model, not the key. Production, 2026-12-27: health read
// `nvidia: 404 Not Found` for a model id that is in NVIDIA's live catalog, with
// nothing to say whether the key, the id or the lane was at fault. The probe now
// names what was refused and, when the same key has another model in the chain,
// asks that one as a real call does. NVIDIA has one model per key since
// 2026-12-28; Groq has two, so the second-model cases run on Groq's real rungs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { probeLlmHealth } = await import('../../api/_lib/llm-health.js');
const { providerChain, NVIDIA_NEMOTRON_MODEL } = await import('../../api/_lib/llm.js');

const ORIGINAL_ENV = { ...process.env };
const NOT_FOR_ACCOUNT = JSON.stringify({ status: 404, title: 'Not Found', detail: "Function '9b96341b-aaaa': Not found for account 'SECRET-ACCT'" });
const realFetch = globalThis.fetch;
let asked;

// `answers` maps a model id to [status, body]; anything else answers 200.
function upstream(host, answers) {
	asked = [];
	globalThis.fetch = vi.fn(async (url, init) => {
		if (new URL(String(url)).host !== host) throw new Error(`unexpected ${url}`);
		const { model } = JSON.parse(init.body);
		asked.push(model);
		const [status, body] = answers[model] || [200, '{}'];
		return new Response(body, { status, statusText: status === 404 ? 'Not Found' : status === 410 ? 'Gone' : '' });
	});
}

beforeEach(() => {
	for (const k of Object.keys(process.env)) if (/_API_KEY|_TOKEN|GOOGLE_CLOUD_PROJECT|XAI|GROK|CLOUDFLARE/.test(k)) delete process.env[k];
});
afterEach(() => {
	process.env = { ...ORIGINAL_ENV };
	globalThis.fetch = realFetch;
});

describe('a model the NVIDIA key cannot call', () => {
	const nim = (answers) => upstream('integrate.api.nvidia.com', answers);
	beforeEach(() => {
		process.env.NVIDIA_API_KEY = 'nvapi-test';
	});

	it('is an error that names the model and the account problem, never the account id', async () => {
		nim({ [NVIDIA_NEMOTRON_MODEL]: [404, NOT_FOR_ACCOUNT] });
		const { nvidia, overall } = await probeLlmHealth();
		expect(nvidia.status).toBe('error');
		expect(nvidia.error).toMatch(/account has no access/);
		expect(nvidia.error).toContain(NVIDIA_NEMOTRON_MODEL);
		expect(JSON.stringify(nvidia)).not.toContain('SECRET-ACCT');
		expect(overall).toBe('down');
	});

	it('is ok when the model answers', async () => {
		nim({});
		expect((await probeLlmHealth()).nvidia).toMatchObject({ status: 'ok', model: NVIDIA_NEMOTRON_MODEL });
		expect(asked).toEqual([NVIDIA_NEMOTRON_MODEL]);
	});
});

describe('a key with a second model in the chain', () => {
	const groq = (answers) => upstream('api.groq.com', answers);
	let first;
	let second;
	beforeEach(() => {
		process.env.GROQ_API_KEY = 'gsk-test';
		const models = providerChain().filter((r) => /^groq/.test(r.name)).map((r) => r.model);
		[first, second] = new Set(models);
		expect(second).toBeTruthy();
	});

	it('asks the first model and stops there when it answers', async () => {
		groq({});
		expect((await probeLlmHealth()).groq).toMatchObject({ status: 'ok', model: first });
		expect(asked).toEqual([first]);
	});

	it('reads ok on the other model, and still names the refused one', async () => {
		groq({ [first]: [404, NOT_FOR_ACCOUNT] });
		const health = await probeLlmHealth();
		expect(health.groq).toMatchObject({ status: 'ok', model: second, unavailable_models: [{ model: first, error: expect.stringMatching(/account has no access/) }] });
		expect(health.overall).toBe('ok');
		expect(asked).toEqual([first, second]);
	});

	it('is an error naming every model when all are refused', async () => {
		const models = [...new Set(providerChain().filter((r) => /^groq/.test(r.name)).map((r) => r.model))];
		groq(Object.fromEntries(models.map((m) => [m, [410, 'gone']])));
		const health = await probeLlmHealth();
		expect(health.groq.status).toBe('error');
		for (const m of models) expect(health.groq.error).toContain(m);
		expect(health.overall).toBe('down');
	});

	it('does not ask a second model about a throttle or a bad key', async () => {
		for (const status of [401, 429]) {
			groq({ [first]: [status, '{}'] });
			expect((await probeLlmHealth()).groq.status).toBe('error');
			expect(asked).toEqual([first]);
		}
	});
});
