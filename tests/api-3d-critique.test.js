// POST /api/3d/critique + GET discovery (api/3d/critique.js). The same account
// rule as /api/3d/look, input validation, the daily caps, and one review end to
// end: real frames (tests/fixtures/model-critique) from the renderer boundary,
// the keyless vision lane answering at the fetch boundary.

import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';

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
const hosted = [];
vi.mock('../api/_lib/image-persist.js', () => ({
	persistImageBytes: async (b) => (hosted.push(b), `https://three.ws/cdn/forge/refs/frame-${hosted.length}.png`),
}));
const rl = vi.hoisted(() => ({ render: true, daily: true, apply: true }));
const ok = (success) => ({ success, reset: Date.now() + 60_000 });
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		renderIp: vi.fn(async () => ok(rl.render)),
		critiqueDaily: vi.fn(async () => ok(rl.daily)),
		critiqueApplyDaily: vi.fn(async () => ok(rl.apply)),
	},
	clientIp: () => '203.0.113.1',
}));
const account = { user: { id: 'critique-user' } };
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => account.user,
}));

const { default: handler, routeBudgetMs } = await import('../api/3d/critique.js');

const REVIEW = {
	verdict: 'fixable',
	summary: 'The back of the hair is a flat block.',
	issues: [
		{ id: 'hair', view: 'back', region: 'back of the head', problem: 'Hair is one flat block with no strands.', severity: 2, evidence: 'Uniform dark mass in the back view.', fix: { tool: 'refine_model', args: { instruction: 'add strand detail to the back of the hair' }, why: 'shape' } },
		{ id: 'bogus', view: 'top', region: 'crown', problem: 'Seam on the crown.', severity: 1, evidence: 'Thin line.', fix: { tool: 'photoshop', args: {}, why: 'n/a' } },
	],
};

const LANE_KEYS = ['NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_API_TOKEN', 'GROK_API_KEY', 'XAI_API_KEY'];
const saved = {};

beforeEach(() => {
	account.user = { id: 'critique-user' };
	Object.assign(rl, { render: true, daily: true, apply: true });
	hosted.length = 0;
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
	for (const k of LANE_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		end(b) {
			this.body = b ?? null;
		},
	};
}
function makeReq({ method = 'POST', body = null } = {}) {
	const payload = body == null ? '' : JSON.stringify(body);
	const req = Readable.from(payload ? [Buffer.from(payload)] : []);
	req.method = method;
	req.url = '/api/3d/critique';
	req.query = {};
	req.headers = { 'content-type': 'application/json', host: 'three.ws', 'x-forwarded-proto': 'https' };
	return req;
}
const call = async (opts) => {
	const res = makeRes();
	await handler(makeReq(opts), res);
	return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null, headers: res.headers };
};
const GLB = 'https://three.ws/avatars/default.glb';

describe('GET /api/3d/critique', () => {
	it('serves the discovery doc', async () => {
		const { status, body } = await call({ method: 'GET' });
		expect(status).toBe(200);
		expect(body.route).toBe('/api/3d/critique');
		expect(body.critics.order).toEqual(['grok', 'platform-vision', 'unavailable']);
		expect(body.safe_fix_tools).toEqual(['refine_model', 'retexture_region', 'mesh_repair']);
		expect(Object.keys(body.views)).toEqual(VIEWS);
		expect(body.mcp_equivalent.tool).toBe('critique_model');
		expect(body.rubric.length).toBe(6);
	});
});

describe('routeBudgetMs', () => {
	// Production sits behind a Cloudflare Tunnel, and Cloudflare answers 524 when
	// the origin has not responded in 100 s. A live Grok review took 155 to 226 s
	// end to end on 2026-12-19, so a request through the edge must finish sooner.
	it('keeps a request that came through Cloudflare inside its 100 s origin timeout', () => {
		expect(routeBudgetMs({ 'cf-ray': '8f1d2c3b4a5e6f70-SJC' })).toBeLessThan(100_000);
		expect(routeBudgetMs({ 'cf-ray': '8f1d2c3b4a5e6f70-SJC' })).toBeGreaterThanOrEqual(80_000);
	});
	it('gives a direct or local call the full 270 s', () => {
		expect(routeBudgetMs({ host: 'localhost:5020' })).toBe(270_000);
		expect(routeBudgetMs()).toBe(270_000);
	});
});

describe('POST /api/3d/critique', () => {
	it('refuses an anonymous caller with 401 sign_in_required', async () => {
		account.user = null;
		const { status, body } = await call({ body: { glb_url: GLB } });
		expect(status).toBe(401);
		expect(body.error).toBe('sign_in_required');
		expect(hosted).toHaveLength(0);
	});

	it.each([
		[{}, 'invalid_url'],
		[{ glb_url: 'http://insecure.example/a.glb' }, 'invalid_url'],
		[{ glb_url: GLB, views: ['left'] }, 'invalid_request'],
		[{ glb_url: GLB, size: 4096 }, 'invalid_request'],
		[{ glb_url: GLB, apply: 'everything' }, 'invalid_request'],
		[{ glb_url: GLB, max_rounds: 9 }, 'invalid_request'],
		[{ glb_url: GLB, fix: { tool: 'photoshop', args: {} } }, 'invalid_fix'],
		[{ glb_url: GLB, apply: 'safe', fix: { tool: 'mesh_repair', args: {} } }, 'invalid_request'],
	])('rejects %j as %s', async (body, error) => {
		const out = await call({ body });
		expect(out.status).toBe(400);
		expect(out.body.error).toBe(error);
	});

	it('reviews a model: six hosted frames, issues pinned to views, the critic named', async () => {
		const { status, body } = await call({ body: { glb_url: GLB, prompt: 'a woman in a navy jacket' } });
		expect(status).toBe(200);
		expect(body.critic).toBe('platform-vision');
		expect(body.verdict).toBe('fixable');
		expect(body.views.map((v) => v.view)).toEqual(VIEWS);
		expect(body.views.every((v) => v.image_url.startsWith('https://three.ws/cdn/'))).toBe(true);
		expect(body.views.find((v) => v.view === 'back').issue_ids).toEqual(['hair']);
		expect(body.issues.find((i) => i.id === 'bogus').fix).toBeNull();
		expect(body.dropped_fixes).toBe(1);
		expect(body.notes[0]).toMatch(/13,317 triangles/);
		expect(body.viewer_url).toContain(encodeURIComponent(GLB));
		expect(hosted).toHaveLength(6);
	});

	it('answers 429 when the daily review cap is used up', async () => {
		rl.daily = false;
		const { status, body, headers } = await call({ body: { glb_url: GLB } });
		expect(status).toBe(429);
		expect(body.error).toBe('daily_limit');
		expect(Number(headers['retry-after'])).toBeGreaterThan(0);
	});

	it('counts fix runs against their own cap', async () => {
		rl.apply = false;
		const { status, body } = await call({ body: { glb_url: GLB, fix: { tool: 'mesh_repair', args: {} } } });
		expect(status).toBe(429);
		expect(body.message).toMatch(/fix runs/);
	});
});
