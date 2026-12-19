// three.ws 3D Studio for teams: end-to-end, with a real MCP client against
// production pipelines.
//
//   THREEWS_API_KEY=sk_live_... THREEWS_QA_USER_ID=<uuid> npx vitest run tests/mcp-studio-teams-live.test.js
//
// Skipped without THREEWS_API_KEY. What is real and what is not:
//   - The MCP client is the official TypeScript SDK (Client + Streamable HTTP
//     transport), talking to this repo's /api/mcp-studio/teams handler served
//     on 127.0.0.1.
//   - Every pipeline call goes to production (STUDIO_API_BASE=https://three.ws):
//     the free studio's generation and get_job, /api/forge-remesh,
//     /api/print/prepare, /api/3d/inspect, /api/ar, the motion library. The
//     credential is the QA account's own API key, forwarded the way the server
//     forwards a signed-in caller when no platform secret is configured.
//   - Two seams, labelled: the workspace is resolved from the key here instead of
//     through the production database (none is reachable from a test machine),
//     and object storage is an in-memory store, because this machine holds no
//     bucket credentials. The files that land there (an animated GLB) are real
//     bytes produced by the real code.
//   - When a GPU lane is down (2026-12-18: the text-to-image step and the photo
//     lane), the create and edit steps record that and the rest of the sequence
//     runs on a CC0 catalog model, labelled `fallback_model` in the report.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';

const KEY = process.env.THREEWS_API_KEY;
const USER_ID = process.env.THREEWS_QA_USER_ID;
const live = Boolean(KEY && USER_ID);

process.env.STUDIO_API_BASE = 'https://three.ws';
process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'live-e2e-handle-secret-0123456789abcdef';

const store = vi.hoisted(() => new Map());
vi.mock('../api/_lib/r2.js', async (orig) => {
	const real = await orig();
	return {
		...real,
		objectStorageConfigured: () => true,
		headObject: async (key) => (store.has(key) ? { ContentLength: store.get(key).length } : null),
		putObject: async ({ key, body }) => {
			store.set(key, Buffer.from(body));
		},
		publicUrl: (key) => `https://three.ws/cdn/${key}`,
	};
});

const SAMPLE = 'https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/objects/polyhaven/glb/ArmChair_01.glb';
const RIGGED = 'https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/avatars/mixamo/glb/mannequin.glb';

describe.runIf(live)('teams studio end to end (live production pipelines)', () => {
	let server;
	let client;
	const report = { steps: [] };
	const step = (name, data) => {
		report.steps.push({ name, ...data });
		console.log(`[e2e] ${name}: ${JSON.stringify(data).slice(0, 400)}`);
	};

	beforeAll(async () => {
		const { teamsHandler } = await import('../api/_mcp-studio/teams/handler.js');
		const handler = teamsHandler({
			signedInAccount: async (req) => {
				const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
				return bearer === KEY ? { account: { userId: USER_ID, source: 'bearer', scope: 'read generate agents:write' } } : { account: null };
			},
			skipTracking: true,
		});
		server = http.createServer((req, res) => handler(req, res));
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
		const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
		client = new Client({ name: 'teams-e2e', version: '1.0.0' });
		const url = new URL(`http://127.0.0.1:${server.address().port}/api/mcp-studio/teams`);
		await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${KEY}` } } }));
	}, 120_000);

	afterAll(async () => {
		await client?.close().catch(() => {});
		await new Promise((r) => server?.close(r));
		const { writeFileSync } = await import('node:fs');
		if (process.env.TEAMS_E2E_REPORT) writeFileSync(process.env.TEAMS_E2E_REPORT, `${JSON.stringify(report, null, 2)}\n`);
	});

	const call = async (name, args) => {
		const t0 = Date.now();
		const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
		return { ms: Date.now() - t0, sc: r.structuredContent || {}, text: r.content?.[0]?.text || '', images: (r.content || []).filter((c) => c.type === 'image').length };
	};

	// Submit, then collect; repeat a busy answer after retry_after, as the
	// server tells a bot to. Gives up after `minutes`.
	async function untilDone(name, args, minutes = 6) {
		const deadline = Date.now() + minutes * 60_000;
		const t0 = Date.now();
		let last = null;
		while (Date.now() < deadline) {
			const r = await call(name, args);
			last = r;
			if (r.sc.status === 'done') return { ...r, total_ms: Date.now() - t0 };
			if (r.sc.status === 'pending') {
				while (Date.now() < deadline) {
					await new Promise((res) => setTimeout(res, Math.min(60, r.sc.eta_seconds || 20) * 1000));
					const g = await call('get_job', { job_id: r.sc.job_id });
					last = g;
					if (g.sc.status === 'done') return { ...g, total_ms: Date.now() - t0 };
					if (g.sc.ok === false) break;
				}
			}
			await new Promise((res) => setTimeout(res, (last?.sc?.retry_after || 15) * 1000));
		}
		return { ...last, total_ms: Date.now() - t0, gave_up: true };
	}

	it('lists the twelve tools to the SDK client', async () => {
		const { tools } = await client.listTools();
		expect(tools.map((t) => t.name)).toContain('create_model');
		expect(tools).toHaveLength(12);
	});

	let model = SAMPLE;
	it('create, then get_job until done (or records the lane as down)', async () => {
		const r = await untilDone('create_model', { prompt: 'a matte black water bottle with a bamboo lid', title: 'Water bottle' }, 4);
		if (r.sc.status === 'done') {
			model = r.sc.glb_url;
			expect(r.sc.ar_url).toContain('/api/ar?src=');
			expect(r.images).toBe(1);
			step('create_model', { live: true, ms: r.total_ms, glb_url: model, turntable_mp4_url: r.sc.turntable_mp4_url, stats: r.sc.stats });
		} else {
			step('create_model', { live: false, lane_down: true, ms: r.total_ms, last: r.text.slice(0, 200), fallback_model: SAMPLE });
			expect(r.sc.ok === false || r.gave_up).toBeTruthy();
		}
	}, 900_000);

	it('edit in plain words (or records the lane as down)', async () => {
		const r = await untilDone('edit_model', { glb_url: model, instruction: 'make it bright red', previous_prompt: 'a matte black water bottle with a bamboo lid' }, 4);
		step('edit_model', r.sc.status === 'done' ? { live: true, ms: r.total_ms, glb_url: r.sc.glb_url } : { live: false, lane_down: true, ms: r.total_ms, last: r.text.slice(0, 200) });
	}, 900_000);

	it('game-ready: three LODs with real before and after counts', async () => {
		const r = await call('make_game_ready', { glb_url: model, engine: 'unity', poly_budget: 4000 });
		step('make_game_ready', { ms: r.ms, ok: r.sc.ok, lods: r.sc.lods?.map((l) => ({ triangles: l.triangles, bytes: l.bytes, unchanged: l.unchanged })), before: r.sc.before?.triangles });
		expect(r.sc.ok).toBe(true);
		expect(r.sc.lods).toHaveLength(3);
		expect(r.sc.lods[2].triangles).toBeLessThanOrEqual(r.sc.lods[0].triangles);
	}, 300_000);

	it('rig and animate: a skeleton model gets a library motion baked in', async () => {
		const r = await call('rig_and_animate', { glb_url: RIGGED, motion: 'wave', title: 'Mannequin' });
		step('rig_and_animate', { ms: r.ms, ok: r.sc.ok, motion: r.sc.motion, bones: `${r.sc.bones_matched}/${r.sc.bones_total}`, reason: r.sc.reason });
		expect(r.sc.ok).toBe(true);
		const baked = [...store.entries()].find(([k]) => k.includes('/animated/'));
		expect(baked[1].subarray(0, 4).toString('latin1')).toBe('glTF');
		const s = await call('rig_and_animate', { glb_url: model, motion: 'wave' });
		step('rig_and_animate (static model)', { ms: s.ms, ok: s.sc.ok, reason: s.sc.reason });
	}, 300_000);

	it('printable: a watertight STL at 120 mm', async () => {
		const r = await call('make_printable', { glb_url: model, height_mm: 120 });
		step('make_printable', { ms: r.ms, ok: r.sc.ok, stl: r.sc.stl_url, watertight: r.sc.report?.watertight, score: r.sc.report?.score });
		expect(r.sc.ok).toBe(true);
		const head = await fetch(r.sc.stl_url, { method: 'HEAD' });
		expect(head.ok).toBe(true);
	}, 300_000);

	it('AR link opens the device launch page', async () => {
		const r = await call('ar_link', { glb_url: model, title: 'Water bottle' });
		const res = await fetch(r.sc.ar_url, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }, redirect: 'manual' });
		step('ar_link', { ms: r.ms, ar_url: r.sc.ar_url, launch_status: res.status });
		expect(res.status).toBeLessThan(400);
	}, 120_000);
});
