// LLM provider failover for the chain Forge's prompt direction runs on
// (api/_lib/llm.js) and the health probe behind GET /api/forge?health=1
// (api/_lib/llm-health.js).
//
// Production, 2026-12-27: health reported llm.overall "down" with
//   openrouter     402 Payment Required
//   openai         429 Too Many Requests  (body: "Your account is not active,
//                  please check your billing details", type billing_not_active)
//   vertex-gemini  token exchange failed: No GCP credentials found
// Vertex was in the chain and the probe only because GOOGLE_CLOUD_PROJECT is
// set; the Oracle server has no GCP credentials at all, so every call paid a
// failed token exchange and health counted a lane the deployment cannot reach
// as a failure. OpenAI's billing 429 read as a burst limit and was asked again
// after 30 s. And the probe only knew the paid providers, so a chain whose free
// rungs still answered was reported as completely down.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const { llmComplete, providerChain, isOutOfCreditsBody, llmCooldownSnapshot, resetLlmCooldowns } = await import('../../api/_lib/llm.js');
const { probeLlmHealth } = await import('../../api/_lib/llm-health.js');
const { gcpCredentialsAvailable } = await import('../../api/_lib/gcp-credentials.js');
const { holdPlatformXaiKey, releasePlatformXaiKey } = await import('../../api/_lib/xai-key-gate.js');

const KEYS = [
	'GROQ_API_KEY',
	'CEREBRAS_API_KEY',
	'OPENROUTER_API_KEY',
	'OPENROUTER_FALLBACK_KEYS',
	'NVIDIA_API_KEY',
	'NVIDIA_FALLBACK_KEYS',
	'HF_TOKEN',
	'HF_FALLBACK_TOKENS',
	'LLM7_API_KEY',
	'KILO_API_KEY',
	'GEMINI_API_KEY',
	'SAMBANOVA_API_KEY',
	'MISTRAL_API_KEY',
	'ZAI_API_KEY',
	'CLOUDFLARE_ACCOUNT_ID',
	'CLOUDFLARE_AI_API_TOKEN',
	'ANTHROPIC_API_KEY',
	'OPENAI_API_KEY',
	'GOOGLE_CLOUD_PROJECT',
	'GCP_SERVICE_ACCOUNT_JSON',
	'GOOGLE_APPLICATION_CREDENTIALS',
	'K_SERVICE',
	'GCE_METADATA_HOST',
	'VERTEX_CLAUDE_ENABLED',
	'XAI_API_KEY',
	'GROK_API_KEY',
	'XAI_INTERNAL_KEY',
	'HOME',
];
const saved = {};
let savedFetch;

// OpenAI's own words on 2026-12-27, as the vision lane logged them.
const OPENAI_BILLING_429 = JSON.stringify({
	error: {
		message: 'Your account is not active, please check your billing details on our website.',
		type: 'billing_not_active',
		param: null,
		code: 'billing_not_active',
	},
});

const ok = (content = 'ok') => new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });

function routeFetch(handler) {
	const hosts = [];
	globalThis.fetch = vi.fn(async (url) => {
		const host = new URL(String(url)).host;
		hosts.push(host);
		return handler(host);
	});
	return hosts;
}

beforeEach(() => {
	for (const k of KEYS) {
		saved[k] = process.env[k];
		delete process.env[k];
	}
	// No Application Default Credentials file on this machine either.
	process.env.HOME = mkdtempSync(path.join(tmpdir(), 'llm-failover-'));
	savedFetch = globalThis.fetch;
	resetLlmCooldowns();
});

afterEach(() => {
	releasePlatformXaiKey({});
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	globalThis.fetch = savedFetch;
	resetLlmCooldowns();
});

describe('Vertex Gemini joins the chain only where GCP credentials exist', () => {
	it('GOOGLE_CLOUD_PROJECT alone, with no credentials, keeps vertex-gemini out of the chain', () => {
		process.env.GOOGLE_CLOUD_PROJECT = 'aerial-vehicle-466722-p5';
		expect(gcpCredentialsAvailable()).toBe(false);
		expect(providerChain().map((p) => p.name)).not.toContain('vertex-gemini');
		expect(providerChain({ commercialOnly: true }).map((p) => p.name)).not.toContain('vertex-gemini');
	});

	it('a service-account key, Cloud Run or an ADC path brings it back', () => {
		process.env.GOOGLE_CLOUD_PROJECT = 'aerial-vehicle-466722-p5';
		for (const [name, value] of [
			['GCP_SERVICE_ACCOUNT_JSON', '{"client_email":"x@y","private_key":"k"}'],
			['K_SERVICE', 'three-ws-api'],
			['GOOGLE_APPLICATION_CREDENTIALS', '/secrets/sa.json'],
		]) {
			process.env[name] = value;
			expect(gcpCredentialsAvailable()).toBe(true);
			expect(providerChain().map((p) => p.name)).toContain('vertex-gemini');
			delete process.env[name];
		}
	});

	it('an empty-quoted service-account value is not a credential', () => {
		process.env.GCP_SERVICE_ACCOUNT_JSON = '""';
		expect(gcpCredentialsAvailable()).toBe(false);
	});
});

describe('402 / 429 providers are tripped and the next healthy provider answers', () => {
	it("OpenAI's billing_not_active 429 is read as out of credit, not a burst limit", () => {
		expect(isOutOfCreditsBody(OPENAI_BILLING_429)).toBe(true);
		// A tokens-per-minute 429 keeps its short memory.
		expect(isOutOfCreditsBody('Rate limit reached for gpt-5.4-nano: Limit 6000, Used 5800, Requested 400.')).toBe(false);
	});

	it('OpenRouter 402 and OpenAI 429 fail over to xAI, and the next call skips both without a round trip', async () => {
		process.env.OPENROUTER_API_KEY = 'or-key';
		process.env.OPENAI_API_KEY = 'sk-openai';
		process.env.XAI_API_KEY = 'xai-key';
		process.env.GOOGLE_CLOUD_PROJECT = 'aerial-vehicle-466722-p5';
		const hosts = routeFetch((host) => {
			if (host === 'openrouter.ai') return new Response('{"error":{"message":"Payment Required"}}', { status: 402 });
			if (host === 'api.openai.com') return new Response(OPENAI_BILLING_429, { status: 429 });
			if (host === 'api.x.ai') return ok('from grok');
			return new Response('busy', { status: 503 });
		});

		const first = await llmComplete({ system: 's', user: 'u', maxTokens: 16, timeoutMs: 20_000 });
		expect(first.provider).toBe('grok');
		expect(first.text).toBe('from grok');
		expect(hosts).toContain('openrouter.ai');
		expect(hosts).toContain('api.openai.com');
		expect(hosts.some((h) => h.includes('aiplatform.googleapis.com'))).toBe(false);

		const cooled = Object.fromEntries(llmCooldownSnapshot().map((c) => [c.rung.split('|')[0], c]));
		expect(cooled.openai.seconds).toBeGreaterThanOrEqual(29 * 60);
		expect(Object.keys(cooled).some((r) => r.startsWith('openrouter'))).toBe(true);

		hosts.length = 0;
		const second = await llmComplete({ system: 's', user: 'u', maxTokens: 16, timeoutMs: 20_000 });
		expect(second.provider).toBe('grok');
		expect(hosts).not.toContain('openrouter.ai');
		expect(hosts).not.toContain('api.openai.com');
	});

	it('xAI is a rung keyed by XAI_API_KEY where the key is not held, and is absent where the server holds it', () => {
		process.env.XAI_API_KEY = 'xai-key';
		expect(providerChain().map((p) => p.name)).toContain('grok');
		holdPlatformXaiKey(process.env);
		expect(providerChain().map((p) => p.name)).not.toContain('grok');
	});
});

describe('health probe: skips what the deployment cannot reach, counts the free rungs that serve', () => {
	it('reports vertex-gemini as skipped, not failed, when there are no GCP credentials', async () => {
		process.env.GOOGLE_CLOUD_PROJECT = 'aerial-vehicle-466722-p5';
		process.env.OPENAI_API_KEY = 'sk-openai';
		routeFetch(() => new Response('{}', { status: 200 }));
		const report = await probeLlmHealth();
		expect(report['vertex-gemini']).toMatchObject({ status: 'skipped' });
		expect(report['vertex-gemini'].reason).toMatch(/GCP_SERVICE_ACCOUNT_JSON/);
		expect(report.openai.status).toBe('ok');
		expect(report.overall).toBe('ok');
	});

	it('the production outage reads degraded, not down, while a configured free rung answers', async () => {
		process.env.OPENROUTER_API_KEY = 'or-key';
		process.env.OPENAI_API_KEY = 'sk-openai';
		process.env.GROQ_API_KEY = 'gsk-groq';
		process.env.GOOGLE_CLOUD_PROJECT = 'aerial-vehicle-466722-p5';
		routeFetch((host) => {
			if (host === 'openrouter.ai') return new Response('{}', { status: 402, statusText: 'Payment Required' });
			if (host === 'api.openai.com') return new Response(OPENAI_BILLING_429, { status: 429, statusText: 'Too Many Requests' });
			if (host === 'api.groq.com') return new Response('{}', { status: 200 });
			return new Response('{}', { status: 503 });
		});
		const report = await probeLlmHealth();
		expect(report.openrouter.status).toBe('error');
		expect(report.openai.status).toBe('error');
		expect(report.groq).toMatchObject({ status: 'ok', tier: 'free' });
		expect(report['vertex-gemini'].status).toBe('skipped');
		expect(report.overall).toBe('degraded');
	});

	it('still reads down when every provider it can reach fails', async () => {
		process.env.OPENROUTER_API_KEY = 'or-key';
		process.env.GROQ_API_KEY = 'gsk-groq';
		routeFetch(() => new Response('{}', { status: 402, statusText: 'Payment Required' }));
		const report = await probeLlmHealth();
		expect(report.overall).toBe('down');
	});

	it('probes xAI where its key is usable, and reports it held (not failed) where the server holds it', async () => {
		process.env.XAI_API_KEY = 'xai-key';
		routeFetch((host) => new Response('{}', { status: host === 'api.x.ai' ? 200 : 503 }));
		let report = await probeLlmHealth();
		expect(report.xai).toMatchObject({ status: 'ok' });
		expect(report.overall).toBe('ok');

		// The API server holds only the team key (XAI_INTERNAL_KEY) and strips the
		// public names unread, so outside an admin request the key is held closed.
		process.env.XAI_INTERNAL_KEY = 'xai-internal';
		holdPlatformXaiKey(process.env);
		process.env.OPENAI_API_KEY = 'sk-openai';
		report = await probeLlmHealth();
		expect(report.xai.status).toBe('held');
		expect(report.xai.reason).toMatch(/owner rule 2026-12-19/);
		expect(report.openai.status).toBe('error');
		expect(report.overall).toBe('down');
	});

	it('on the API server, XAI_API_KEY alone is ignored by the owner gate and never probed', async () => {
		process.env.XAI_API_KEY = 'xai-key';
		holdPlatformXaiKey(process.env);
		routeFetch(() => new Response('{}', { status: 200 }));
		const report = await probeLlmHealth();
		expect(report.xai).toBeUndefined();
		expect(process.env.XAI_API_KEY).toBeUndefined();
	});

	it('a deployment with no key at all is still unconfigured, not down', async () => {
		routeFetch(() => new Response('{}', { status: 200 }));
		const report = await probeLlmHealth();
		expect(report.overall).toBe('unconfigured');
	});
});
