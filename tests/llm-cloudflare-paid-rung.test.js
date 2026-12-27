// Cloudflare Workers AI stopped being free on 2026-10-30, when the account
// moved to Workers Paid: past 10,000 neurons a day every call is billed
// overage. On 2026-12-05 the text chain still ranked it with the free 70B
// rungs, ahead of Kilo's keyless Nemotron pool and OVH's keyless Llama 70B, so
// 175 text calls a day spent the whole free allowance and pushed the vision
// lane (515 calls) into billed overage. The billed rung must sit behind every
// keyless 70B-class rung.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../api/_lib/usage.js', () => ({ recordEvent: vi.fn() }));
vi.mock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));

const { providerChain } = await import('../api/_lib/llm.js');

// GCP_SERVICE_ACCOUNT_JSON: the Vertex anchor joins the chain only with a
// credential beside the project (api/_lib/gcp-credentials.js).
const KEYS = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_API_TOKEN', 'GROQ_API_KEY', 'NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'GCP_SERVICE_ACCOUNT_JSON'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

beforeEach(() => {
	for (const k of KEYS) process.env[k] = `test-${k.toLowerCase()}`;
});

afterEach(() => {
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

const names = (chain) => chain.map((p) => p.name);

describe('the billed Cloudflare rung', () => {
	it('comes after the keyless Kilo and OVH 70B-class rungs', () => {
		const order = names(providerChain());
		const cf = order.indexOf('cloudflare');
		expect(cf).toBeGreaterThan(-1);
		for (const free of ['kilo', 'kilo:super', 'ovh']) {
			expect(order.indexOf(free)).toBeGreaterThan(-1);
			expect(order.indexOf(free)).toBeLessThan(cf);
		}
	});

	it('still comes before the GCP-credit anchor and the small-model step-down', () => {
		const order = names(providerChain());
		const cf = order.indexOf('cloudflare');
		for (const later of ['vertex-gemini', 'pollinations', 'llm7']) {
			expect(order.indexOf(later)).toBeGreaterThan(cf);
		}
	});

	it('follows the keyless rungs on the NVIDIA-led chain too', () => {
		const order = names(providerChain({ preferNvidia: true }));
		expect(order.indexOf('ovh')).toBeLessThan(order.indexOf('cloudflare'));
	});
});
