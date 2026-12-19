// critique_model on the studio MCP server (api/_mcp-studio/tools.js): one call
// returns the review as text plus the six frames as image blocks, each frame
// announced with the issues seen in it. Real frames (tests/fixtures/model-critique)
// come from the renderer boundary and the keyless vision lane answers at the
// fetch boundary, as in tests/api-3d-critique.test.js. Also pins which surfaces
// list the tool: full and Grok yes, the reviewed ChatGPT listing no.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const VIEWS = ['front', 'three-quarter', 'side', 'back', 'top', 'bottom'];
const PNG = Object.fromEntries(VIEWS.map((v) => [v, readFileSync(new URL(`./fixtures/model-critique/${v}.png`, import.meta.url))]));
const ANGLE = { front: 0, 'three-quarter': 35, side: 90, back: 180, top: 0, bottom: 0 };
const PHI = { front: 80, 'three-quarter': 78, side: 80, back: 80, top: 25, bottom: 155 };

vi.mock('../api/_lib/avatar-render.js', async (orig) => ({
	...(await orig()),
	renderAvatarScene: async ({ cameraOrbit }) => {
		const view = VIEWS.find((v) => ANGLE[v] === cameraOrbit.theta && PHI[v] === cameraOrbit.phi);
		return { png: PNG[view] };
	},
}));
vi.mock('../api/_lib/ssrf-guard.js', async (orig) => ({
	...(await orig()),
	assertSafePublicUrl: async () => {},
}));
vi.mock('../api/_lib/image-persist.js', () => ({
	persistImageBytes: async () => 'https://three.ws/cdn/forge/refs/frame.png',
}));
const rl = vi.hoisted(() => ({ daily: true, apply: true }));
vi.mock('../api/_lib/rate-limit.js', async (orig) => {
	const actual = await orig();
	const ok = (success) => ({ success, reset: Date.now() + 60_000 });
	return {
		...actual,
		limits: {
			...actual.limits,
			critiqueDaily: async () => ok(rl.daily),
			critiqueApplyDaily: async () => ok(rl.apply),
		},
	};
});

const { dispatch: rawDispatch, toolCatalogFor } = await import('../api/_mcp-studio/dispatch.js');
const { signedInDispatch, STUDIO_TEST_ACCOUNT } = await import('./_helpers/studio-account.js');
const dispatch = signedInDispatch(rawDispatch);

const REVIEW = {
	verdict: 'fixable',
	summary: 'The back of the hair is a flat block.',
	issues: [
		{ id: 'hair', view: 'back', region: 'back of the head', problem: 'Hair is one flat block with no strands.', severity: 2, evidence: 'Uniform dark mass in the back view.', fix: { tool: 'refine_model', args: { instruction: 'add strand detail to the back of the hair' }, why: 'shape' } },
	],
};
const LANE_KEYS = ['NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_API_TOKEN', 'GROK_API_KEY', 'XAI_API_KEY'];
const saved = {};
let realFetch;

function req() {
	return { headers: { host: 'three.ws', 'x-forwarded-proto': 'https' } };
}
const auth = { userId: null, rateKey: '127.0.0.1', scope: '' };
const call = (args) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'critique_model', arguments: args } });

beforeEach(() => {
	Object.assign(rl, { daily: true, apply: true });
	realFetch = globalThis.fetch;
	for (const k of LANE_KEYS) {
		saved[k] = process.env[k];
		delete process.env[k];
	}
	globalThis.fetch = vi.fn(async (url) => {
		const u = String(url);
		if (u.includes('/api/3d/inspect')) return new Response(JSON.stringify({ stats: { triangles: 13317, materials: 9, textures: 13 } }), { status: 200 });
		if (u.includes('/chat/completions')) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(REVIEW) } }], usage: {} }), { status: 200 });
		throw new Error(`unexpected fetch ${u}`);
	});
});
afterEach(() => {
	globalThis.fetch = realFetch;
	for (const k of LANE_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe('critique_model on the studio server', () => {
	it('is listed on the full and Grok surfaces and kept off the reviewed ChatGPT listing', () => {
		expect(toolCatalogFor('full').map((t) => t.name)).toContain('critique_model');
		expect(toolCatalogFor('grok').map((t) => t.name)).toContain('critique_model');
		expect(toolCatalogFor('chatgpt').map((t) => t.name)).not.toContain('critique_model');
	});

	it('refuses the call on the ChatGPT surface', async () => {
		const r = await dispatch(call({ glb_url: 'https://three.ws/avatars/default.glb' }), auth, req(), { surface: 'chatgpt' });
		expect(JSON.stringify(r)).toMatch(/unknown tool|not found|critique_model/i);
		expect(r.result?.structuredContent?.ok).not.toBe(true);
	});

	it('returns the review as text and the six frames as image blocks, each labelled with its issues', async () => {
		const r = await dispatch(call({ glb_url: 'https://three.ws/avatars/default.glb' }), auth, req(), { surface: 'full' });
		expect(r.error).toBeUndefined();
		const { content, structuredContent: sc } = r.result;
		expect(sc).toMatchObject({ ok: true, critic: 'platform-vision', verdict: 'fixable' });
		expect(sc.issues).toHaveLength(1);
		expect(content[0].type).toBe('text');
		expect(content[0].text).toMatch(/Reviewed by the platform vision chain/);
		expect(content[0].text).toMatch(/\[hair\] severity 2, back view, back of the head/);
		expect(content[0].text).toMatch(/Fix: refine_model\(/);
		const images = content.filter((c) => c.type === 'image');
		expect(images).toHaveLength(6);
		for (const img of images) {
			expect(img.mimeType).toBe('image/png');
			expect(Buffer.from(img.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
		}
		const labels = content.filter((c) => c.type === 'text' && c.text.startsWith('View: '));
		expect(labels.map((l) => l.text.match(/^View: ([a-z-]+)/)[1])).toEqual(VIEWS);
		expect(labels.find((l) => l.text.startsWith('View: back.')).text).toMatch(/Issues seen here: hair \(severity 2, back of the head\)/);
		expect(labels.find((l) => l.text.startsWith('View: front.')).text).toMatch(/No issues reported in this view/);
	});

	// API keys carry no scope; an OAuth grant without avatars:write may review but not fix.
	it('asks for write access before running a fix with a read-only OAuth grant', async () => {
		const readOnly = { ...STUDIO_TEST_ACCOUNT, source: 'oauth', scope: 'avatars:read' };
		const r = await dispatch(call({ glb_url: 'https://three.ws/avatars/default.glb', apply: 'safe' }), auth, req(), { surface: 'full', account: readOnly });
		expect(r.result.isError).toBe(true);
		expect(r.result.structuredContent.status).toBe('insufficient_scope');
		expect(globalThis.fetch).not.toHaveBeenCalled();
		const review = await dispatch(call({ glb_url: 'https://three.ws/avatars/default.glb' }), auth, req(), { surface: 'full', account: readOnly });
		expect(review.result.structuredContent).toMatchObject({ ok: true, critic: 'platform-vision' });
	});

	it('stops at the daily review cap before rendering', async () => {
		rl.daily = false;
		const r = await dispatch(call({ glb_url: 'https://three.ws/avatars/default.glb' }), auth, req(), { surface: 'full' });
		expect(r.result.isError).toBe(true);
		expect(r.result.content[0].text).toMatch(/today's model reviews/);
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});
});
