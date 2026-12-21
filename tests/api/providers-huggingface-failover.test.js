// Tests for the HuggingFace provider failover chain.
//
// Critical invariants:
//   • Try each Space in order; return first success.
//   • Surface per-Space failures in the final error message so debugging
//     "Avatar engine not available" tells you WHICH Spaces failed and HOW.
//   • Env-driven chain config wins over the curated default.
//   • Submit fails closed when chain is empty.
//
// We stub global fetch to model Space responses (queue enqueue, SSE stream).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_HF_TOKEN = process.env.HF_TOKEN;
const ORIGINAL_SPACES = process.env.HF_RECONSTRUCT_SPACES;
const ORIGINAL_SPACE = process.env.HF_RECONSTRUCT_SPACE;

function spaceUrl(slug) {
	return `https://${slug.replace(/\//g, '-').toLowerCase()}.hf.space`;
}

// Compose an SSE response stream emitting [event: complete, data: <output>] then close.
function sseStream(output) {
	const text =
		`event: generating\ndata: {}\n\n` +
		`event: complete\ndata: ${JSON.stringify(output)}\n\n`;
	const encoder = new TextEncoder();
	const stream = new ReadableStream({
		start(controller) {
			controller.enqueue(encoder.encode(text));
			controller.close();
		},
	});
	return new Response(stream, {
		status: 200,
		headers: { 'content-type': 'text/event-stream' },
	});
}

function jsonResp(body, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	});
}

beforeEach(() => {
	process.env.HF_TOKEN = 'hf_test_token';
	delete process.env.HF_RECONSTRUCT_SPACES;
	delete process.env.HF_RECONSTRUCT_SPACE;
	vi.resetModules();
});

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	if (ORIGINAL_HF_TOKEN === undefined) delete process.env.HF_TOKEN;
	else process.env.HF_TOKEN = ORIGINAL_HF_TOKEN;
	if (ORIGINAL_SPACES === undefined) delete process.env.HF_RECONSTRUCT_SPACES;
	else process.env.HF_RECONSTRUCT_SPACES = ORIGINAL_SPACES;
	if (ORIGINAL_SPACE === undefined) delete process.env.HF_RECONSTRUCT_SPACE;
	else process.env.HF_RECONSTRUCT_SPACE = ORIGINAL_SPACE;
});

describe('huggingface provider — failover chain', () => {
	it('a Space that stopped answering goes to the back for the next caller', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'foo/A,bar/B';
		const asked = [];
		let stalled = true;
		globalThis.fetch = vi.fn(async (url) => {
			const space = String(url).startsWith(spaceUrl('foo/A')) ? 'A' : 'B';
			if (/\/call\/generation_all$/.test(String(url))) {
				asked.push(space);
				if (space === 'A' && stalled) throw new DOMException('timed out after 60000ms waiting for headers', 'TimeoutError');
				return jsonResp({ event_id: `evt-${space}` });
			}
			if (/\/evt-[AB]$/.test(String(url))) return sseStream([{ url: `https://files/${space}.glb` }]);
			throw new Error(`unexpected url ${url}`);
		});
		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const provider = createRegenProvider();
		const run = () => provider.submit({ mode: 'reconstruct', params: { images: ['https://x/y.png'] } });
		await run();
		expect(asked).toEqual(['A', 'B']);
		// The wait on A was paid once: the next caller starts with B.
		await run();
		expect(asked).toEqual(['A', 'B', 'B']);
		// Its turn at the back is short: the preferred Space leads again after it.
		stalled = false;
		vi.useFakeTimers({ now: Date.now() + 121_000, toFake: ['Date'] });
		try {
			await run();
		} finally {
			vi.useRealTimers();
		}
		expect(asked).toEqual(['A', 'B', 'B', 'A']);
	});

	it('first Space succeeds: returns its GLB url without trying others', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'foo/A,bar/B';
		const fetchMock = vi.fn(async (url) => {
			if (url === `${spaceUrl('foo/A')}/call/generation_all`) {
				return jsonResp({ event_id: 'evt-A' });
			}
			if (url === `${spaceUrl('foo/A')}/call/generation_all/evt-A`) {
				return sseStream([{ url: 'https://files/foo.glb' }]);
			}
			throw new Error(`unexpected url ${url}`);
		});
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const provider = createRegenProvider();
		const out = await provider.submit({
			mode: 'reconstruct',
			params: { images: ['data:image/jpeg;base64,AAA'] },
		});
		expect(out.rawStatus).toBe('completed');

		// extJobId is base64url-encoded JSON pack — decode and check the result.
		const decoded = JSON.parse(Buffer.from(out.extJobId, 'base64url').toString('utf8'));
		expect(decoded.resultGlbUrl).toBe('https://files/foo.glb');
		expect(decoded.space).toBe('foo/A');
		expect(decoded.fellBackFrom).toEqual([]);
		expect(out.providerNote).toBeUndefined();

		// We only hit foo/A — 2 calls (enqueue + SSE).
		expect(fetchMock.mock.calls.length).toBe(2);
	});

	it('first Space 502s: falls over to second and surfaces the failure note', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'down/X,up/Y';
		const fetchMock = vi.fn(async (url) => {
			if (url.startsWith(spaceUrl('down/X'))) {
				return jsonResp({ detail: 'no GPU' }, 502);
			}
			if (url === `${spaceUrl('up/Y')}/call/generation_all`) {
				return jsonResp({ event_id: 'evt-Y' });
			}
			if (url === `${spaceUrl('up/Y')}/call/generation_all/evt-Y`) {
				return sseStream(['https://x/healed.glb']);
			}
			throw new Error(`unexpected url ${url}`);
		});
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const provider = createRegenProvider();
		const out = await provider.submit({
			mode: 'reconstruct',
			params: { images: ['data:image/jpeg;base64,AAA'] },
		});

		const decoded = JSON.parse(Buffer.from(out.extJobId, 'base64url').toString('utf8'));
		expect(decoded.resultGlbUrl).toBe('https://x/healed.glb');
		expect(decoded.space).toBe('up/Y');
		expect(decoded.fellBackFrom).toEqual(['down/X']);
		expect(out.providerNote).toMatch(/succeeded on up\/Y after 1 failover/);
	});

	it('all Spaces fail: throws with per-Space breakdown', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'a/1,b/2,c/3';
		const fetchMock = vi.fn(async () => jsonResp({ detail: 'No GPU function detected' }, 502));
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const provider = createRegenProvider();
		await expect(
			provider.submit({ mode: 'reconstruct', params: { images: ['data:image/jpeg;base64,AAA'] } }),
		).rejects.toMatchObject({
			code: 'all_providers_failed',
			status: 502,
			message: expect.stringMatching(/all 3 huggingface Space\(s\) failed.*a\/1.*b\/2.*c\/3/s),
			failures: expect.arrayContaining([
				expect.objectContaining({ space: 'a/1' }),
				expect.objectContaining({ space: 'b/2' }),
				expect.objectContaining({ space: 'c/3' }),
			]),
		});
		expect(fetchMock.mock.calls.length).toBe(3); // one enqueue per Space
	});

	it('retries a Space anonymously when the authed run dies with the ZeroGPU quota signature', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'foo/A,bar/B';
		// Gradio's quota death: event: error with data: null. Authed attempt hits
		// it (exhausted account allowance); the anonymous retry on per-IP quota
		// succeeds. Observed live on stabilityai/TripoSR 2026-07-16.
		const errorStream = () => {
			const text = `event: error\ndata: null\n\n`;
			const encoder = new TextEncoder();
			const stream = new ReadableStream({
				start(controller) {
					controller.enqueue(encoder.encode(text));
					controller.close();
				},
			});
			return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
		};
		let enqueueCount = 0;
		const fetchMock = vi.fn(async (url, opts) => {
			if (url === `${spaceUrl('foo/A')}/call/generation_all`) {
				enqueueCount += 1;
				if (enqueueCount === 1) {
					expect(opts?.headers?.authorization).toBe('Bearer hf_test_token');
					return jsonResp({ event_id: 'evt-authed' });
				}
				// Anonymous retry must omit the authorization header entirely.
				expect(opts?.headers?.authorization).toBeUndefined();
				return jsonResp({ event_id: 'evt-anon' });
			}
			if (url === `${spaceUrl('foo/A')}/call/generation_all/evt-authed`) return errorStream();
			if (url === `${spaceUrl('foo/A')}/call/generation_all/evt-anon`) {
				expect(opts?.headers?.authorization).toBeUndefined();
				return sseStream([{ url: 'https://files/anon.glb' }]);
			}
			throw new Error(`unexpected url ${url}`);
		});
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const out = await createRegenProvider().submit({
			mode: 'reconstruct',
			params: { images: ['data:image/jpeg;base64,AAA'] },
		});

		const decoded = JSON.parse(Buffer.from(out.extJobId, 'base64url').toString('utf8'));
		expect(decoded.resultGlbUrl).toBe('https://files/anon.glb');
		expect(decoded.space).toBe('foo/A');
		// Same Space recovered — no failover to bar/B.
		expect(decoded.fellBackFrom).toEqual([]);
	});

	// Gradio 4's /call route sends `data: null` for every failure, so the reason
	// has to come from the queue route. Without it one crash read as an empty
	// quota and switched the only working engine off for half an hour.
	describe('an error event with no reason', () => {
		const sse = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
		const nullErrors = (queueOutput, { success = false } = {}) => {
			const seen = [];
			globalThis.fetch = vi.fn(async (input, init) => {
				const url = String(input);
				seen.push({ url, auth: init?.headers?.authorization, body: init?.body ? JSON.parse(init.body) : null });
				if (url.endsWith('/config')) return jsonResp({ version: '4.44.0', dependencies: [{ api_name: 'x' }, { api_name: 'generation_all' }] });
				if (url.endsWith('/queue/join')) return jsonResp({ event_id: 'q' });
				if (url.includes('/queue/data')) return sse(`data: ${JSON.stringify({ msg: 'process_completed', success, output: queueOutput })}\n\n`);
				if (init?.method === 'POST') return jsonResp({ event_id: 'evt' });
				return sse('event: error\ndata: null\n\n');
			});
			return seen;
		};
		const submit = async () => {
			const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
			return createRegenProvider().submit({ mode: 'reconstruct', params: { images: ['https://img.test/a.png'] } }).catch((e) => e);
		};

		it('asks the queue route for the reason, with the same input and the same account', async () => {
			process.env.HF_RECONSTRUCT_SPACES = 'foo/A';
			const seen = nullErrors({ error: 'CUDA out of memory' });
			const err = await submit();
			expect(err.quotaExhausted).toBe(false);
			expect(err.message).toMatch(/CUDA out of memory/);
			const first = seen.find((c) => c.url.endsWith('/call/generation_all'));
			const join = seen.find((c) => c.url.endsWith('/queue/join'));
			expect(join.body.data).toEqual(first.body.data);
			expect(join.body.fn_index).toBe(1);
			expect(join.auth).toBe('Bearer hf_test_token');
		});

		it('reads the reset time out of a real quota refusal', async () => {
			process.env.HF_RECONSTRUCT_SPACES = 'foo/A';
			nullErrors({ error: 'You have exceeded your Pro ZeroGPU quota (60s requested vs. 4s left). Try again in 3:12:00.' });
			const err = await submit();
			expect(err.quotaExhausted).toBe(true);
			expect(err.quotaResetSeconds).toBe(3 * 3600 + 12 * 60);
		});

		it('delivers the model when the second ask works', async () => {
			process.env.HF_RECONSTRUCT_SPACES = 'foo/A';
			nullErrors({ data: [{ url: 'https://files/second.glb' }] }, { success: true });
			const out = await submit();
			expect(JSON.parse(Buffer.from(out.extJobId, 'base64url').toString()).resultGlbUrl).toBe('https://files/second.glb');
		});
	});

	it('has a second live Space behind Hunyuan3D-2, asked only after it fails', async () => {
		const asked = [];
		globalThis.fetch = vi.fn(async (input, init) => {
			const url = String(input);
			if (init?.method === 'POST') {
				asked.push(url);
				if (url.includes('tencent-hunyuan3d-2.hf.space')) return new Response('down', { status: 503 });
				return jsonResp({ event_id: 'evt' });
			}
			return sseStream([{ url: 'https://files/turbo.glb' }]);
		});
		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const out = await createRegenProvider().submit({ mode: 'reconstruct', params: { images: ['https://img.test/a.png'] } });
		expect(asked[0]).toBe('https://tencent-hunyuan3d-2.hf.space/call/shape_generation');
		expect(asked[1]).toBe('https://tencent-hunyuan3d-2mini-turbo.hf.space/call/shape_generation');
		expect(JSON.parse(Buffer.from(out.extJobId, 'base64url').toString()).space).toBe('tencent/Hunyuan3D-2mini-Turbo');
	});

	it('legacy HF_RECONSTRUCT_SPACE env still works as a single-Space chain', async () => {
		process.env.HF_RECONSTRUCT_SPACE = 'legacy/only';
		const fetchMock = vi.fn(async (url) => {
			if (url === `${spaceUrl('legacy/only')}/call/generation_all`) {
				return jsonResp({ event_id: 'evt-L' });
			}
			if (url.endsWith('/evt-L')) {
				return sseStream(['https://x/legacy.glb']);
			}
			throw new Error(`unexpected ${url}`);
		});
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const provider = createRegenProvider();
		const out = await provider.submit({
			mode: 'reconstruct',
			params: { images: ['data:image/jpeg;base64,AAA'] },
		});
		const decoded = JSON.parse(Buffer.from(out.extJobId, 'base64url').toString('utf8'));
		expect(decoded.space).toBe('legacy/only');
	});

	// 2026-12-18: Hunyuan3D-2 /generation_all crashes in its texture step on the
	// Space ("texgen_worker is not defined"), so the default chain leads with the
	// same Space's working /shape_generation endpoint (same 13 arguments).
	it('default chain calls Hunyuan3D-2 /shape_generation with the 13-arg payload', async () => {
		const bodies = [];
		const fetchMock = vi.fn(async (url, init) => {
			if (url === `${spaceUrl('tencent/Hunyuan3D-2')}/call/shape_generation`) {
				bodies.push(JSON.parse(init.body));
				return jsonResp({ event_id: 'evt-S' });
			}
			if (url.endsWith('/call/shape_generation/evt-S')) {
				return sseStream([{ value: { path: '/tmp/gradio/abc/white_mesh.glb', url: 'https://stale/call/shape/file=/tmp/gradio/abc/white_mesh.glb', meta: { _type: 'gradio.FileData' } }, __type__: 'update' }, '<div></div>', {}, 1234]);
			}
			throw new Error(`unexpected ${url}`);
		});
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const out = await createRegenProvider().submit({ mode: 'reconstruct', params: { images: ['https://img.test/chair.png'] } });
		const decoded = JSON.parse(Buffer.from(out.extJobId, 'base64url').toString('utf8'));
		expect(decoded.space).toBe('tencent/Hunyuan3D-2');
		expect(decoded.resultGlbUrl).toBe(`${spaceUrl('tencent/Hunyuan3D-2')}/file=/tmp/gradio/abc/white_mesh.glb`);
		expect(bodies[0].data).toHaveLength(13);
		expect(bodies[0].data[1].url).toBe('https://img.test/chair.png');
	});

	it('Hunyuan3D-2.1 gets its 12-arg payload (no caption)', async () => {
		process.env.HF_RECONSTRUCT_SPACES = 'tencent/Hunyuan3D-2.1:generation_all';
		const bodies = [];
		const fetchMock = vi.fn(async (url, init) => {
			if (url === 'https://tencent-hunyuan3d-2-1.hf.space/call/generation_all') {
				bodies.push(JSON.parse(init.body));
				return jsonResp({ event_id: 'evt-21' });
			}
			if (url.endsWith('/evt-21')) return sseStream(['https://x/m.glb']);
			throw new Error(`unexpected ${url}`);
		});
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		await createRegenProvider().submit({ mode: 'reconstruct', params: { images: ['https://img.test/chair.png'] } });
		expect(bodies[0].data).toHaveLength(12);
		expect(bodies[0].data[0].url).toBe('https://img.test/chair.png');
		expect(typeof bodies[0].data[11]).toBe('boolean');
	});

	it('rejects non-reconstruct mode immediately (no fetch)', async () => {
		const fetchMock = vi.fn();
		globalThis.fetch = fetchMock;

		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const provider = createRegenProvider();
		await expect(provider.submit({ mode: 'restyle', params: {} })).rejects.toMatchObject({
			code: 'mode_unconfigured',
			status: 501,
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('rejects when no images are provided', async () => {
		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		const provider = createRegenProvider();
		await expect(provider.submit({ mode: 'reconstruct', params: {} })).rejects.toMatchObject({
			code: 'invalid_input',
			status: 400,
		});
	});

	it('factory throws when HF_TOKEN is missing', async () => {
		delete process.env.HF_TOKEN;
		const { createRegenProvider } = await import('../../api/_providers/huggingface.js');
		expect(() => createRegenProvider()).toThrow(/HF_TOKEN/);
	});
});
