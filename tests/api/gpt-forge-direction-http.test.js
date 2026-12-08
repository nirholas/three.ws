// HTTP boundary for the direction step on the ChatGPT surface (api/gpt-forge.js).
//
// Ported 2026-12-07 from 1fbd8f3a5d, which fixed api/forge.js only. The clone
// ran its own inline copy of the director and returned no record of it, so a
// ChatGPT reply could not tell "the art director rewrote the prompt" from "the
// director was unavailable and the user's words were painted". The clone now
// runs the shared directForReference step with its own client's directPrompt
// and returns directed_prompt and direction on the queued response.

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// DNS boundary: the SSRF guard resolves every image address. Reserved test
// names answer NXDOMAIN here instead of asking the machine's resolver.
vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'gpt-direction-user' }),
	getSessionUser: async () => ({ id: 'gpt-direction-user' }),
}));

const state = vi.hoisted(() => ({ director: null, painted: [] }));

// The director client: the boundary under test is what gpt-forge.js does with its
// answer, so each case scripts what the chain reported.
vi.mock('../../api/_mcp-studio/gpt-forge-client.js', async (orig) => ({
	...(await orig()),
	directPrompt: async (_system, raw, { onFallback } = {}) => state.director(raw, onFallback),
}));

vi.mock('../../api/_lib/forge-reference-image.js', () => ({
	generateReferenceImage: async (prompt) => {
		state.painted.push(prompt);
		return { imageUrl: 'https://cdn.test/reference.png', model: 'vertex/imagen' };
	},
}));

vi.mock('../../api/_providers/huggingface.js', () => ({
	createRegenProvider: () => ({
		submit: async () => ({ extJobId: 'hf-job' }),
		status: async () => ({ status: 'done', resultGlbUrl: 'https://cdn.test/model.glb' }),
	}),
}));

vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-1'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-1', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFree: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFreeTiered: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
		clientIp: () => '203.0.113.46',
	};
});

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		NVIDIA_API_KEY: 'test-nvidia-key',
		HF_TOKEN: 'test-hf-token',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
	delete process.env.FORGE_REFERENCE_IMAGE;
});

beforeEach(() => {
	state.painted = [];
	});

const { default: handler } = await import('../../api/gpt-forge.js');

function makeReq(body) {
	return {
		method: 'POST',
		url: '/api/gpt-forge',
		headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', 'x-forge-client': 'tester', 'x-client-region': 'US' },
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
}

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(name, value) {
			this.headers[String(name).toLowerCase()] = value;
		},
		getHeader(name) {
			return this.headers[String(name).toLowerCase()];
		},
		end(body) {
			this.body = body ? JSON.parse(body) : null;
		},
	};
}

describe('POST /api/gpt-forge direction record', () => {
	it('a cooled chain paints the raw prompt and reports direction skipped with its reason', async () => {
		state.director = (_raw, onFallback) => {
			onFallback?.({ reason: 'chain_cooling' });
			return null;
		};
		const res = makeRes();
		await handler(makeReq({ prompt: 'a red ceramic mug', tier: 'standard', path: 'image' }), res);

		expect(res.statusCode).toBe(200);
		expect(state.painted[0]).toBe('a red ceramic mug');
		expect(res.body.directed_prompt).toBeNull();
		expect(res.body.direction).toMatchObject({ status: 'skipped', reason: 'chain_cooling' });
		expect(typeof res.body.direction.ms).toBe('number');
	});

	it('a rewrite that landed paints the brief and reports direction directed', async () => {
		const brief = 'A glossy red ceramic mug with a looped handle, centered on a light-grey sweep, soft studio light.';
		state.director = () => brief;
		const res = makeRes();
		await handler(makeReq({ prompt: 'a red ceramic mug', tier: 'standard', path: 'image' }), res);

		expect(res.statusCode).toBe(200);
		expect(state.painted[0]).toBe(brief);
		expect(res.body.directed_prompt).toBe(brief);
		expect(res.body.direction).toMatchObject({ status: 'directed' });
	});

	it('director:false is reported as off, not as an unchanged rewrite', async () => {
		state.director = () => {
			throw new Error('must not be called');
		};
		const res = makeRes();
		await handler(makeReq({ prompt: 'a red ceramic mug', tier: 'standard', path: 'image', director: false }), res);

		expect(res.statusCode).toBe(200);
		expect(res.body.direction).toEqual({ status: 'off' });
		expect(state.painted[0]).toBe('a red ceramic mug');
	});
});
