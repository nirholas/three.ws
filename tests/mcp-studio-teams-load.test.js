// three.ws 3D Studio for teams: load test, 20 workspaces at once.
//
// Twenty signed-in workspaces open their own MCP sessions to the real HTTP
// handler on 127.0.0.1 and run the same burst concurrently: initialize,
// tools/list, create_model, get_job until done, make_poster, ar_link and
// list_my_models. The generation and rendering pipelines are replaced at their
// module boundary with fixed latencies (a GPU job is not something to start
// twenty times on the shared free lanes), so this measures what this server
// adds under concurrency: protocol handling, the per-workspace allowances, the
// signed job handles, and the CPU render slots. It asserts that nothing is
// lost, nothing crosses between workspaces, and that renders queue instead of
// running more than CPU_SLOTS (answering calls) plus BG_SLOTS (background
// turntables) at a time.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'load-test-secret-0123456789abcdef';
process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';

const h = vi.hoisted(() => ({ active: 0, peak: 0, counts: new Map(), jobs: new Map(), lists: [] }));

vi.mock('../api/_lib/usage.js', () => ({ recordEvent: () => {}, logger: () => ({ info() {}, warn() {}, error() {} }) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		studioTeamsDaily: async (bucket, key, limit) => {
			const k = `${bucket}:${key}`;
			const used = (h.counts.get(k) || 0) + 1;
			h.counts.set(k, used);
			return { success: used <= limit, reset: Date.now() + 86_400_000 };
		},
		studioGenerateGlobal: async () => ({ success: true }),
		studioGenerateGlobalRefund: async () => true,
		studioTeamsDailyRefund: async () => true,
		studioTeamsAddress: async () => ({ success: true }),
		studioIp: async () => ({ success: true }),
		mcpUser: async () => ({ success: true }),
	},
	clientIp: () => '127.0.0.1',
}));
vi.mock('../api/_mcp-studio/handler.js', () => ({ signedInAccount: async () => ({ account: null }) }));
vi.mock('../api/_mcp-studio/gpt-forge-client.js', () => ({
	originFromReq: () => 'https://three.ws',
	arLaunchUrl: (base, glb) => `${base}/api/ar?src=${encodeURIComponent(glb)}`,
}));
vi.mock('../api/_mcp-studio/asset-links.js', () => ({
	assetLinks: ({ base, glbUrl }) => ({ viewer_url: `${base}/viewer?src=${encodeURIComponent(glbUrl)}`, glb_url: glbUrl, poster_png_url: `${base}/p.png`, embed_html: '' }),
}));
vi.mock('../api/_mcp/creator-gate.js', () => ({
	creatorForgeAuth: (a) => ({ 'x-forge-on-behalf-user': a.userId }),
	signInToolResult: () => ({ content: [{ type: 'text', text: 'sign in' }], structuredContent: { reason: 'sign_in_required' }, isError: true }),
	writeScopeMissing: () => false,
	writeScopeToolResult: () => ({}),
}));
// A generation takes 300 to 700 ms here and finishes on the second get_job.
vi.mock('../api/_mcp-studio/tools.js', () => ({
	TOOLS: {
		forge_free: {
			handler: async (args, auth, req, ctx) => {
				await new Promise((r) => setTimeout(r, 300 + Math.random() * 400));
				const id = `t1.${ctx.account.userId}.${h.jobs.size}`;
				h.jobs.set(id, { owner: ctx.account.userId, polls: 0 });
				return { content: [{ type: 'text', text: 'pending' }], structuredContent: { status: 'pending', job_id: id, eta_seconds: 1 } };
			},
		},
	},
	generateFromImages: async () => ({}),
}));
vi.mock('../api/_mcp-studio/job-tools.js', () => ({
	JOB_TOOLS: {
		get_job: {
			handler: async ({ job_id }) => {
				const job = h.jobs.get(job_id);
				job.polls += 1;
				if (job.polls < 2) return { content: [{ type: 'text', text: 'pending' }], structuredContent: { status: 'pending', job_id, eta_seconds: 1 } };
				return { content: [{ type: 'text', text: 'done' }], structuredContent: { status: 'done', glb_url: `https://three.ws/cdn/forge/${job.owner}/${job_id}.glb` } };
			},
		},
	},
}));
vi.mock('../api/_lib/3d-vision.js', () => ({ fetchGeometryStats: async () => ({ triangles: 12000 }) }));
vi.mock('../api/_lib/forge-store.js', () => ({
	listOwnCreations: async ({ userId }) => {
		h.lists.push(userId);
		return [{ id: `c-${userId}`, title: 'mine', created_at: new Date(), glb_url: `https://three.ws/cdn/forge/${userId}/m.glb`, visibility: 'unlisted' }];
	},
	hashClient: (raw) => String(raw),
}));
vi.mock('../api/_lib/r2.js', () => ({
	objectStorageConfigured: () => true,
	headObject: async () => null,
	putObject: async () => {},
	deleteObject: async () => {},
	publicUrl: (key) => `https://three.ws/cdn/${key}`,
	keyFromPublicUrl: () => null,
}));
// Every render takes 150 ms and records how many run at once.
const render = async () => {
	h.active += 1;
	h.peak = Math.max(h.peak, h.active);
	await new Promise((r) => setTimeout(r, 150));
	h.active -= 1;
	return Buffer.from('PNG');
};
vi.mock('../api/_lib/render-cpu.js', () => ({ renderGlbToPngCpu: render, renderGlbFramesCpu: async () => [], renderGlbToGifCpu: render }));
vi.mock('../api/_lib/db.js', () => ({ sql: async () => [] }));
vi.mock('../api/_lib/ssrf-guard.js', () => ({ SsrfBlockedError: class extends Error {}, assertSafePublicUrl: async (u) => new URL(u) }));
vi.mock('../api/_mcp/tools/animations.js', () => ({ applyPresetsToModel: async () => ({}), loadManifest: async () => [], loadClipJSON: async () => ({}) }));
vi.mock('../api/_lib/fetch-model.js', () => ({ fetchModel: async () => ({ bytes: new Uint8Array() }) }));

const WORKSPACES = 20;

describe('20 workspaces at once', () => {
	let server;
	let base;
	beforeAll(async () => {
		const { teamsHandler } = await import('../api/_mcp-studio/teams/handler.js');
		const handler = teamsHandler({
			signedInAccount: async (req) => {
				const m = /^Bearer ws-(\d+)$/.exec(String(req.headers.authorization || ''));
				return { account: m ? { userId: `00000000-0000-4000-8000-${m[1].padStart(12, '0')}`, source: 'bearer', scope: 'read generate' } : null };
			},
			skipTracking: true,
			// The turntable is its own CPU job; this test measures the rest.
			dispatchOptions: { budgetMs: 15_000 },
		});
		server = http.createServer((req, res) => handler(req, res));
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		base = `http://127.0.0.1:${server.address().port}/api/mcp-studio/teams`;
	});
	afterAll(() => new Promise((r) => server.close(r)));

	async function rpc(ws, method, params, session) {
		const res = await fetch(base, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ws-${ws}`, ...(session ? { 'mcp-session-id': session } : {}) },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
		});
		return { status: res.status, session: res.headers.get('mcp-session-id'), body: await res.json() };
	}

	async function burst(ws) {
		const t0 = Date.now();
		const init = await rpc(ws, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: `ws${ws}`, version: '1' } });
		const sid = init.session;
		const listed = await rpc(ws, 'tools/list', {}, sid);
		const tool = async (name, args) => (await rpc(ws, 'tools/call', { name, arguments: args }, sid)).body.result;
		const created = await tool('create_model', { prompt: `a product number ${ws}` });
		let job = created.structuredContent;
		let polls = 0;
		while (job.status === 'pending') {
			polls += 1;
			job = (await tool('get_job', { job_id: created.structuredContent.job_id })).structuredContent;
		}
		const poster = await tool('make_poster', { glb_url: job.glb_url, formats: ['slack', 'instagram_square'] });
		const ar = await tool('ar_link', { glb_url: job.glb_url });
		const mine = await tool('list_my_models', {});
		return { ws, ms: Date.now() - t0, sid, tools: listed.body.result.tools.length, handle: created.structuredContent.job_id, glb: job.glb_url, polls, posters: poster.structuredContent.posters?.length, ar: ar.structuredContent.ar_url, mine: mine.structuredContent.models };
	}

	it('serves every workspace completely, keeps them apart, and caps concurrent renders', async () => {
		const t0 = Date.now();
		const results = await Promise.all(Array.from({ length: WORKSPACES }, (_, i) => burst(i + 1)));
		const wall = Date.now() - t0;
		const sorted = results.map((r) => r.ms).sort((a, b) => a - b);
		const p = (q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
		console.log(`[load] ${WORKSPACES} workspaces, wall ${wall} ms, per-workspace median ${p(0.5)} ms, p90 ${p(0.9)} ms, peak concurrent renders ${h.peak}`);

		expect(new Set(results.map((r) => r.sid)).size).toBe(WORKSPACES);
		for (const r of results) {
			const userId = `00000000-0000-4000-8000-${String(r.ws).padStart(12, '0')}`;
			expect(r.tools).toBe(12);
			expect(r.handle).toMatch(/^tj1\./);
			expect(r.glb).toContain(`/forge/${userId}/`);
			expect(r.posters).toBe(2);
			expect(r.ar).toContain(encodeURIComponent(r.glb));
			expect(r.mine.map((m) => m.id)).toEqual([`c-${userId}`]);
		}
		// Each workspace spent exactly one model and one output, on its own key.
		const modelKeys = [...h.counts.keys()].filter((k) => k.startsWith('model:'));
		expect(modelKeys).toHaveLength(WORKSPACES);
		expect(modelKeys.every((k) => h.counts.get(k) === 1)).toBe(true);
		expect(h.counts.get('platform_model:all')).toBe(WORKSPACES);
		// Renders queued behind the slots instead of all running at once: two for
		// answering calls plus one for background turntables.
		const { CPU_SLOTS, BG_SLOTS } = await import('../api/_mcp-studio/teams/config.js');
		expect(h.peak).toBeLessThanOrEqual(CPU_SLOTS + BG_SLOTS);
		// A handle from one workspace is refused to every other.
		const stolen = await rpc(2, 'tools/call', { name: 'get_job', arguments: { job_id: results[0].handle } });
		expect(stolen.body.result.structuredContent.reason).toBe('forbidden');
	}, 180_000);
});
