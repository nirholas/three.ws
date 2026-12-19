/**
 * render_model_video (api/_mcp3d/tools/studio.js): an agent asks for a video of
 * a GLB. engine "own" returns the server's own renders, labelled as the
 * turntable image sequence they are; engine "grok" starts a Grok Imagine Video
 * job through the same core as POST /api/v1/models/hero-clip
 * (api/_lib/hero-clip-start.js), and falls back to the own renders whenever
 * Grok is not available here. Only the boundaries are replaced: DNS for the
 * SSRF guard, the rate limiter's store, the GLB rasterizer, xAI's HTTP, and
 * the account lookup behind hostXaiAllowed (tests/xai-access.test.js).
 * xAI bodies are the documented shapes and the live no-credentials answer
 * recorded in tests/hero-clip-endpoint.test.js.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

process.env.JWT_SECRET ||= 'render-model-video-secret-0123456789abcdef';
process.env.APP_ORIGIN = 'https://three.ws';

const state = vi.hoisted(() => ({
	burst: { success: true, limit: 3, remaining: 2, reset: 0 },
	daily: { success: true, limit: 5, remaining: 4, reset: 0 },
	renders: [],
	internal: new Set(),
}));

vi.mock('../../api/_lib/xai-access.js', () => ({ hostXaiAllowed: async (userId) => state.internal.has(userId) }));

vi.mock('../../api/_lib/rate-limit.js', async (orig) => {
	const real = await orig();
	return {
		...real,
		limits: {
			...real.limits,
			heroClipBurst: async () => ({ ...state.burst, reset: Date.now() + 60_000 }),
			heroClipDaily: async (_key, cap) => ({ ...state.daily, limit: cap, reset: Date.now() + 86_400_000 }),
		},
	};
});
vi.mock('../../api/_lib/ssrf-guard.js', async (orig) => ({
	...(await orig()),
	assertSafePublicUrl: async (url) => {
		if (!/^https:\/\//.test(url) || /\/\/(localhost|127\.|10\.|169\.254\.)/.test(url)) throw new Error('that address is not public');
	},
}));
vi.mock('../../api/_lib/render-glb.js', async (orig) => ({
	...(await orig()),
	renderGlbToPng: async (opts) => {
		state.renders.push(opts);
		return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from(`${opts.yaw}:${opts.pitch}:${opts.width}`)]);
	},
}));
vi.mock('../../api/_lib/xai-usage.js', () => ({ recordXaiUsage: vi.fn() }));

const GLB = 'https://three.ws/cdn/forge/nvidia/brass-lantern.glb';
const USER = { userId: '11111111-1111-4111-8111-111111111111', rateKey: 'user:1' };
const ANON = { userId: null, rateKey: 'ip:203.0.113.9' };
const REQUEST_ID = 'd97415a1-5796-b7ec-379f-4e6819e08fdf';
const LIVE_NO_KEY = { code: 'unauthenticated:no-credentials', error: 'No credentials presented.' };

const xaiCalls = [];
let xaiCreate;

async function tool() {
	const { toolDefs } = await import('../../api/_mcp3d/tools/studio.js');
	return toolDefs.find((t) => t.name === 'render_model_video');
}

function json(status, body) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
	delete process.env.GROK_API_KEY;
	delete process.env.XAI_API_KEY;
	state.renders.length = 0;
	state.internal = new Set([USER.userId]);
	state.burst = { success: true, limit: 3, remaining: 2, reset: 0 };
	state.daily = { success: true, limit: 5, remaining: 4, reset: 0 };
	xaiCalls.length = 0;
	xaiCreate = () => json(200, { request_id: REQUEST_ID });
	vi.stubGlobal('fetch', async (url, init = {}) => {
		const u = String(url);
		xaiCalls.push({ url: u, body: init.body ? JSON.parse(init.body) : null });
		if (u === 'https://api.x.ai/v1/videos/generations') return xaiCreate();
		throw new Error(`unexpected fetch ${u}`);
	});
});
afterEach(() => vi.unstubAllGlobals());

describe('render_model_video in the catalog', () => {
	it('is registered with a glb_url-only required input, the four moves and both engines', async () => {
		const t = await tool();
		expect(t).toBeTruthy();
		expect(t.inputSchema.required).toEqual(['glb_url']);
		expect(t.inputSchema.properties.move.enum).toEqual(['turntable', 'orbit_rise', 'push_in', 'reveal']);
		expect(t.inputSchema.properties.engine.enum).toEqual(['own', 'grok']);
		expect(t.inputSchema.properties.engine.default).toBe('own');
		expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: true });
	});

	it('says plainly that the own engine is an image sequence and that MP4 encoding happens in the browser', async () => {
		const d = (await tool()).description;
		expect(d).toMatch(/animated PNG turntable/);
		expect(d).toMatch(/not an MP4/);
		expect(d).toMatch(/MP4 encoding of three\.ws's own renders happens in the browser/);
		expect(d).toMatch(/signed-in three\.ws account or API key/);
		expect(d).toMatch(/Cost: free\./);
		expect(d).toMatch(/poll its poll_url/);
	});

	it('is a deliberate free tool, never an unpriced one', async () => {
		const { FREE_TOOLS, TOOL_PRICING } = await import('../../api/_mcp3d/pricing.js');
		expect(FREE_TOOLS.has('render_model_video')).toBe(true);
		expect(TOOL_PRICING.render_model_video).toBeUndefined();
	});
});

describe('engine "own"', () => {
	it('returns the server turntable and six angle stills, labelled as an image sequence', async () => {
		const out = await (await tool()).handler({ glb_url: GLB }, ANON);
		expect(out.isError).toBeFalsy();
		const s = out.structuredContent;
		expect(s).toMatchObject({ engine: 'own', kind: 'turntable_image_sequence', format: 'apng', frames: 48, fps: 12, duration_seconds: 4, move_rendered: 'turntable' });
		const turntable = new URL(s.turntable_url);
		expect(turntable.origin + turntable.pathname).toBe('https://three.ws/api/render/animate');
		expect(turntable.searchParams.get('src')).toBe(GLB);
		expect(turntable.searchParams.get('spin')).toBe('360');
		expect(s.stills).toHaveLength(6);
		for (const still of s.stills) expect(still.url).toMatch(/^https:\/\/three\.ws\/api\/render\/glb\?/);
		expect(out.content[0].text).toMatch(/not an MP4/);
		expect(state.renders).toHaveLength(0);
		expect(xaiCalls).toHaveLength(0);
	});

	it('says when the move asked for is shown as a turntable', async () => {
		const out = await (await tool()).handler({ glb_url: GLB, move: 'push_in', seconds: 12 }, ANON);
		expect(out.structuredContent.move_requested).toBe('push_in');
		expect(out.structuredContent.note).toMatch(/push in move is shown as a turntable/);
		expect(out.structuredContent.frames).toBe(48);
	});

	it('refuses a GLB that is not a public https URL', async () => {
		const out = await (await tool()).handler({ glb_url: 'http://localhost/model.glb' }, ANON);
		expect(out.isError).toBe(true);
		expect(out.structuredContent.code).toBe('invalid_input');
	});
});

describe('engine "grok"', () => {
	it('with no key on the server (the 503 clips_unavailable case), answers with the own renders and says why', async () => {
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok', move: 'reveal' }, USER);
		expect(out.isError).toBeFalsy();
		expect(out.structuredContent.engine).toBe('own');
		expect(out.structuredContent.note).toMatch(/Grok video is not available on this server/);
		expect(xaiCalls).toHaveLength(0);
		expect(state.renders).toHaveLength(0);
	});

	it('when xAI refuses the key (its live 401), answers with the own renders too', async () => {
		process.env.GROK_API_KEY = 'xai-test';
		xaiCreate = () => json(401, LIVE_NO_KEY);
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok' }, USER);
		expect(xaiCalls).toHaveLength(1);
		expect(out.isError).toBeFalsy();
		expect(out.structuredContent.engine).toBe('own');
		expect(out.structuredContent.note).toMatch(/not available/);
	});

	it('keeps the platform key for internal accounts: anyone else gets the own renders and no xAI call', async () => {
		process.env.GROK_API_KEY = 'xai-test';
		state.internal.clear();
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok' }, USER);
		expect(out.isError).toBeFalsy();
		expect(out.structuredContent.engine).toBe('own');
		expect(out.structuredContent.note).toMatch(/internal testing/);
		expect(xaiCalls).toHaveLength(0);
		expect(state.renders).toHaveLength(0);
	});

	it('asks a signed-out caller for an account and answers with the own renders', async () => {
		process.env.GROK_API_KEY = 'xai-test';
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok' }, ANON);
		expect(out.structuredContent.engine).toBe('own');
		expect(out.structuredContent.note).toMatch(/signed-in three\.ws account or API key/);
		expect(xaiCalls).toHaveLength(0);
	});

	it('renders the first frame, starts the job with the mapped preset, and hands back an absolute poll_url', async () => {
		process.env.GROK_API_KEY = 'xai-test';
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok', move: 'push_in', seconds: 8 }, USER);
		expect(out.isError).toBeFalsy();
		expect(state.renders).toHaveLength(1);
		expect(xaiCalls).toHaveLength(1);
		expect(xaiCalls[0].body.duration).toBe(8);
		expect(String(xaiCalls[0].body.image?.url || xaiCalls[0].body.image || '')).toMatch(/^data:image\/png;base64,/);
		const s = out.structuredContent;
		expect(s).toMatchObject({ engine: 'grok', status: 'generating', request_id: REQUEST_ID, preset: 'hero_push_in', seconds: 8, move: 'push_in' });
		expect(s.poll_url).toMatch(/^https:\/\/three\.ws\/api\/v1\/models\/hero-clip\?job=/);
		expect(out.content[0].text).toContain(s.poll_url);
	});

	it('sends orbit and rise as the turntable and says so', async () => {
		process.env.GROK_API_KEY = 'xai-test';
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok', move: 'orbit_rise' }, USER);
		expect(out.structuredContent.preset).toBe('turntable');
		expect(out.structuredContent.note).toMatch(/turntable/);
	});

	it('refuses a length Grok does not make', async () => {
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok', seconds: 12 }, USER);
		expect(out.isError).toBe(true);
		expect(out.structuredContent.code).toBe('invalid_input');
	});

	it('reports the daily limit as a retryable rate limit', async () => {
		process.env.GROK_API_KEY = 'xai-test';
		state.daily = { success: false, limit: 5, remaining: 0, reset: 0 };
		const out = await (await tool()).handler({ glb_url: GLB, engine: 'grok' }, USER);
		expect(out.isError).toBe(true);
		expect(out.structuredContent).toMatchObject({ code: 'rate_limited', retryable: true });
		expect(out.structuredContent.message).toMatch(/daily limit/);
		expect(xaiCalls).toHaveLength(0);
	});
});
