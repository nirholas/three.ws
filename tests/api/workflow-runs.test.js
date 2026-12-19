// Headless runs of saved Forge workflows, on the real schema (PGlite): the run
// routes in api/workflows.js, the run store and the advance loop in
// api/_lib/workflow-runner/. Only the network is stubbed: every step's call to
// this deployment's own endpoints goes through a fake `fetch` that answers
// like /api/forge, /api/forge-remesh and friends do.

import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';
import { invoke } from '../_helpers/scim-harness.js';

const holder = vi.hoisted(() => ({ db: null, user: null, crash: null }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		sql: (strings, ...values) => {
			if (holder.crash?.(strings.join('?'), values)) {
				holder.crash = null;
				return Promise.reject(new Error('connection reset by peer'));
			}
			return holder.db.sql(strings, ...values);
		},
	};
});
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const answer = () => ({ success: true, limit: 10, remaining: 9, reset: Date.now() + 60_000 });
	return { ...actual, clientIp: () => '203.0.113.9', limits: new Proxy({}, { get: () => async () => answer() }) };
});
vi.mock('../../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));
vi.mock('../../api/_lib/auth.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, getRequestUser: async () => holder.user };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

let fullPg;
let store;
let runs;
let advance;
let executors;
let handler;
let ownerId;
let otherId;

const GLB = 'https://three.ws/cdn/forged/chair.glb';
const ALL_TOOLS = { remesh: { available: true }, stylize: { available: true }, segment: { available: true }, rig: { available: true } };

// ── The fake network ────────────────────────────────────────────────────────

let net;
function resetNet() {
	net = { calls: [], catalog: { backends: [], tools: ALL_TOOLS }, routes: [] };
}
/** Answer requests whose "METHOD path" starts with `prefix`, in order (the last answer repeats). */
function on(prefix, ...answers) {
	net.routes.push({ prefix, answers });
}
function fakeFetch(url, init = {}) {
	const u = new URL(url);
	const path = u.pathname + u.search;
	const method = init.method || 'GET';
	const call = { method, path, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined };
	net.calls.push(call);
	const respond = (status, body) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
	if (path === '/api/forge?catalog=1') return respond(200, net.catalog);
	const route = net.routes.find((r) => `${method} ${path}`.startsWith(r.prefix));
	if (!route) return respond(404, { error: 'not_found' });
	const answer = route.answers.length > 1 ? route.answers.shift() : route.answers[0];
	const value = typeof answer === 'function' ? answer(call) : answer;
	return value instanceof Promise ? value.then(([s, b]) => respond(s, b)) : respond(value[0], value[1]);
}
const callsTo = (prefix) => net.calls.filter((c) => `${c.method} ${c.path}`.startsWith(prefix));

// ── Graphs ──────────────────────────────────────────────────────────────────

const edge = (id, from, to, fp = 'mesh', tp = 'mesh') => ({ id, from: { node: from, port: fp }, to: { node: to, port: tp } });
const wf = (nodes, edges) => ({ kind: 'three.ws/forge-workflow', version: 1, name: 'Test', nodes, edges });

const LOAD_REMESH_EXPORT = wf(
	[
		{ id: 'load', type: 'loadMesh', x: 0, y: 0, params: { url: GLB } },
		{ id: 'rm', type: 'remesh', x: 200, y: 0, params: { mode: 'quad', targetFaces: 8000 } },
		{ id: 'out', type: 'export', x: 400, y: 0, params: { format: 'glb', filename: 'chair' } },
	],
	[edge('e1', 'load', 'rm'), edge('e2', 'rm', 'out')],
);

const PROMPT_GENERATE_PREVIEW = wf(
	[
		{ id: 'p', type: 'prompt', x: 0, y: 0, params: { text: 'a brass lantern' } },
		{ id: 'g', type: 'generate', x: 200, y: 0, params: { mode: 'text', engine: 'auto', tier: 'draft' } },
		{ id: 'view', type: 'preview', x: 400, y: 0, params: {} },
	],
	[edge('e1', 'p', 'g', 'text', 'prompt'), edge('e2', 'g', 'view')],
);

// ── Harness ─────────────────────────────────────────────────────────────────

const BEARER = 'Bearer sk_test_workflow_owner';
const call = (method, url, { body, user } = {}) => {
	if (user !== undefined) holder.user = user;
	const q = Object.fromEntries(new URL(url, 'http://x').searchParams);
	return invoke(handler, { method, url, query: q, headers: { 'content-type': 'application/json', host: 'localhost', authorization: BEARER }, body });
};
const startRun = (workflowId, inputs) => call('POST', `/api/workflows?id=${workflowId}&action=run`, { body: inputs ? { inputs } : {} });
const poll = (runId) => call('GET', `/api/workflows?run=${runId}`);
const save = async (graph, owner = ownerId) => (await store.saveWorkflow({ ownerId: owner, graph })).id;
const apiClient = () => executors.createApiClient({ origin: 'http://localhost', headers: { authorization: BEARER }, fetchImpl: fakeFetch });

beforeAll(async () => {
	({ pg: fullPg } = await createFullSchemaDb());
	holder.db = createPgliteSql({ pg: fullPg });
	store = await import('../../api/_lib/forge-workflows-store.js');
	runs = await import('../../api/_lib/workflow-runner/runs.js');
	advance = await import('../../api/_lib/workflow-runner/advance.js');
	executors = await import('../../api/_lib/workflow-runner/server-executors.js');
	handler = (await import('../../api/workflows.js')).default;
}, 300_000);

beforeEach(async () => {
	holder.db = createPgliteSql({ pg: fullPg });
	holder.crash = null;
	const { sql } = holder.db;
	await sql`delete from forge_workflow_runs`;
	await sql`delete from forge_workflows`;
	await sql`delete from users where email like '%@runs.test'`;
	[{ id: ownerId }] = await sql`insert into users (email, display_name) values ('ada@runs.test', 'Ada') returning id`;
	[{ id: otherId }] = await sql`insert into users (email, display_name) values ('bo@runs.test', 'Bo') returning id`;
	holder.user = { id: ownerId, source: 'bearer', scope: 'avatars:read avatars:write' };
	resetNet();
	vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => vi.unstubAllGlobals());

// ── Tests ───────────────────────────────────────────────────────────────────

describe("Grok image steps are judged for the run's owner", () => {
	const EDIT = () =>
		wf(
			[
				{ id: 'img', type: 'image', x: 0, y: 0, params: { images: [{ url: 'https://three.ws/cdn/photo.png', name: 'p' }] } },
				{ id: 'p', type: 'prompt', x: 0, y: 100, params: { text: 'make the cap red' } },
				{ id: 'ed', type: 'editImage', x: 200, y: 0, params: {} },
			],
			[edge('e1', 'img', 'ed', 'image', 'image'), edge('e2', 'p', 'ed', 'text', 'prompt')],
		);
	const grokIssue = (res) => (res.json?.issues || []).map((i) => i.message).find((m) => /Grok/.test(m));
	const savedKey = process.env.GROK_API_KEY;
	beforeEach(() => {
		// three.ws has a key and the public catalog says Grok is available.
		process.env.GROK_API_KEY = 'xai-test-key';
		net.catalog = { backends: [], tools: { ...ALL_TOOLS, grok_image: { label: 'Grok image editing', available: true } } };
	});
	afterEach(() => {
		if (savedKey === undefined) delete process.env.GROK_API_KEY;
		else process.env.GROK_API_KEY = savedKey;
	});

	it('refuses Edit image for an owner the platform key does not serve, and says where to save a key', async () => {
		const res = await startRun(await save(EDIT()));
		expect(res.status).toBe(422);
		expect(grokIssue(res)).toBe(
			'Edit image: this step runs on Grok with your own xAI key. Save one under Provider keys at /dashboard/account, or remove this step and link the next step to the image before it.',
		);
	});

	it('lets an internal owner run it on the platform key', async () => {
		await holder.db.sql`update users set is_admin = true where id = ${ownerId}`;
		const res = await startRun(await save(EDIT()));
		expect(grokIssue(res)).toBeUndefined();
		expect(res.status).not.toBe(422);
	});
});

describe('starting a run', () => {
	it('answers 422 with the page\'s own preflight sentences and stores nothing', async () => {
		net.catalog = { backends: [], tools: { remesh: { available: false } } };
		const id = await save(wf([...LOAD_REMESH_EXPORT.nodes.map((n) => (n.id === 'load' ? { ...n, params: { url: '' } } : n))], LOAD_REMESH_EXPORT.edges));
		const res = await startRun(id);
		expect(res.status).toBe(422);
		expect(res.json.error).toBe('preflight_failed');
		const messages = res.json.issues.map((i) => i.message);
		expect(messages).toContain('Load 3D: add a GLB link or upload a file.');
		expect(messages).toContain('Remesh: Quads needs the remesh worker, which three.ws does not have right now. Pick Triangles with Repair and simplify or Simplify only, which run without it.');
		const [{ count }] = await holder.db.sql`select count(*)::int as count from forge_workflow_runs`;
		expect(count).toBe(0);
		expect(callsTo('POST /api/forge-remesh')).toHaveLength(0);
	});

	it('refuses the browser-only Modly engine with a plain message', async () => {
		const id = await save(
			wf(
				[
					{ id: 'img', type: 'image', x: 0, y: 0, params: { images: [{ url: 'https://three.ws/cdn/photo.png', name: 'p' }] } },
					{ id: 'g', type: 'generate', x: 200, y: 0, params: { mode: 'image', engine: 'modly', modlyModel: 'hunyuan' } },
				],
				[edge('e1', 'img', 'g', 'image', 'image')],
			),
		);
		const res = await startRun(id);
		expect(res.status).toBe(422);
		expect(res.json.issues).toEqual([{ node: 'g', level: 'error', message: `Generate 3D: ${executors.MODLY_SERVER_MESSAGE}` }]);
	});

	it('applies inputs over the saved params, sanitized like the page form', async () => {
		const graph = wf(
			[
				{ id: 'p', type: 'prompt', x: 0, y: 0, params: { text: 'saved prompt' } },
				{ id: 'load', type: 'loadMesh', x: 0, y: 100, params: { url: GLB } },
				{ id: 'each', type: 'forEach', x: 0, y: 200, params: { mode: 'image' } },
			],
			[],
		);
		const { workflow, issues } = runs.applyInputs(graph, {
			p: { text: 'x'.repeat(1500), backend: 'paid_lane' },
			load: { glb_url: 'https://three.ws/cdn/other.glb' },
			each: { text: 'a lamp\na chair' },
		});
		expect(issues).toEqual([]);
		const byId = Object.fromEntries(workflow.nodes.map((n) => [n.id, n.params]));
		expect(byId.p).toEqual({ text: 'x'.repeat(1000) });
		expect(byId.load.url).toBe('https://three.ws/cdn/other.glb');
		expect(byId.each).toMatchObject({ mode: 'text', prompts: 'a lamp\na chair' });
		expect(graph.nodes[0].params.text).toBe('saved prompt');

		const bad = runs.applyInputs(graph, { load: { glb_url: 'http://insecure/x.glb' }, ghost: { text: 'hi' }, each: { image_urls: ['javascript:alert(1)'] } });
		expect(bad.issues.map((i) => i.nodeId)).toEqual(['load', 'ghost', 'each']);
		expect(bad.issues[0].message).toBe('Load 3D: pass { "glb_url": "https://..." } with a public https link to a .glb.');
	});

	it('only lets the owner run a workflow, even an unlisted one', async () => {
		const id = (await store.saveWorkflow({ ownerId: otherId, graph: LOAD_REMESH_EXPORT, visibility: 'unlisted' })).id;
		const res = await startRun(id);
		expect(res.status).toBe(404);
		const privateId = await save(LOAD_REMESH_EXPORT, otherId);
		expect((await startRun(privateId)).status).toBe(404);
	});

	it('refuses a bearer that may not spend the owner\'s allowance', async () => {
		const id = await save(LOAD_REMESH_EXPORT);
		holder.user = { id: ownerId, source: 'bearer', scope: 'avatars:read' };
		const res = await startRun(id);
		expect(res.status).toBe(403);
	});
});

describe('advancing a run', () => {
	it('runs a triangle Simplify-only Remesh while the remesh worker is down, and sends the operation the node is set to', async () => {
		net.catalog = { backends: [], tools: { remesh: { available: false } } };
		on('POST /api/forge-remesh', [200, { job_id: 'opt_1', status: 'done', result_url: 'https://three.ws/cdn/simplified.glb', face_count: 4000, eta_seconds: 0 }]);
		const id = await save(wf([LOAD_REMESH_EXPORT.nodes[0], { ...LOAD_REMESH_EXPORT.nodes[1], params: { mode: 'triangle', operation: 'simplify', targetFaces: 4000 } }, LOAD_REMESH_EXPORT.nodes[2]], LOAD_REMESH_EXPORT.edges));
		const res = await startRun(id);
		expect(res.status).toBe(202);
		expect(res.json.status).toBe('done');
		expect(callsTo('POST /api/forge-remesh')[0].body).toEqual({ mesh_url: GLB, remesh_mode: 'triangle', operation: 'simplify', target_faces: 4000, texture_size: 1024, output_format: 'glb' });
		expect(res.json.outputs[0]).toMatchObject({ url: 'https://three.ws/cdn/simplified.glb', filename: 'chair.glb' });
	});

	it('runs Load 3D, Remesh and Export to done across several advances, forwarding the caller\'s credential', async () => {
		on('POST /api/forge-remesh', [202, { job_id: 'rm_job_1', status: 'queued', eta_seconds: 40 }]);
		on('GET /api/forge-remesh?job=rm_job_1', [200, { job_id: 'rm_job_1', status: 'running' }], [200, { job_id: 'rm_job_1', status: 'done', result_url: 'https://three.ws/cdn/remeshed.glb', face_count: 7990 }]);
		const id = await save(LOAD_REMESH_EXPORT);

		const first = await startRun(id);
		expect(first.status).toBe(202);
		expect(first.json.status).toBe('running');
		expect(first.json.steps.map((s) => [s.node, s.state])).toEqual([['load', 'done'], ['rm', 'running'], ['out', 'pending']]);
		expect(first.json.steps[1].message).toBe('Queued for a GPU');
		expect(first.json.poll_url).toBe(`http://localhost/api/workflows/runs/${first.json.run_id}`);

		const submit = callsTo('POST /api/forge-remesh')[0];
		expect(submit.body).toEqual({ mesh_url: GLB, remesh_mode: 'quad', target_faces: 8000, texture_size: 1024, output_format: 'glb' });
		expect(submit.headers.authorization).toBe(BEARER);
		expect(submit.headers['idempotency-key']).toMatch(/^workflow-step\./);

		const second = await poll(first.json.run_id);
		expect(second.json.status).toBe('running');
		const third = await poll(first.json.run_id);
		expect(third.json.status).toBe('done');
		expect(third.json.steps.map((s) => s.state)).toEqual(['done', 'done', 'done']);
		expect(third.json.steps[1].outputs).toMatchObject({ glb_url: 'https://three.ws/cdn/remeshed.glb', stats: '7,990 faces' });
		expect(third.json.outputs).toEqual([{ node: 'out', label: 'Export', iter: null, kind: 'file', url: 'https://three.ws/cdn/remeshed.glb', filename: 'chair.glb', format: 'glb' }]);
		expect(third.json.finished_at).toBeTruthy();
		expect(callsTo('POST /api/forge-remesh')).toHaveLength(1);

		const after = await poll(first.json.run_id);
		expect(after.json.status).toBe('done');
		expect(callsTo('GET /api/forge-remesh')).toHaveLength(2);
	});

	it('leaves a Generate step that is still running pending, and finishes it on a later advance', async () => {
		on('POST /api/forge', [202, { job_id: 'gen_1', status: 'queued', eta_seconds: 90, creation_id: 'cr_1' }]);
		on('GET /api/forge?job=gen_1', [200, { status: 'running', elapsed_seconds: 30, eta_seconds: 90 }], [200, { status: 'done', glb_url: 'https://three.ws/cdn/lantern.glb' }]);
		const id = await save(PROMPT_GENERATE_PREVIEW);

		const first = await startRun(id, { p: { text: 'a copper kettle' } });
		expect(first.json.status).toBe('running');
		expect(callsTo('POST /api/forge')[0].body).toMatchObject({ prompt: 'a copper kettle', director: true, tier: 'draft', path: 'image' });

		const second = await poll(first.json.run_id);
		expect(second.json.status).toBe('running');
		expect(second.json.steps[1]).toMatchObject({ state: 'running', message: 'Working', progress: { pct: 33, elapsed: 30, eta: 90 } });
		expect(second.json.steps[2].state).toBe('pending');

		const third = await poll(first.json.run_id);
		expect(third.json.status).toBe('done');
		expect(third.json.steps[1].outputs).toMatchObject({ glb_url: 'https://three.ws/cdn/lantern.glb', model_page_url: 'http://localhost/m/cr_1' });
		expect(third.json.outputs).toEqual([{ node: 'view', label: 'Preview', iter: null, kind: 'glb', url: 'https://three.ws/cdn/lantern.glb' }]);
		expect(callsTo('POST /api/forge')).toHaveLength(1);
	});

	it('resumes after a crash mid-advance from the steps it saved, without redoing them', async () => {
		const graph = wf(
			[
				{ id: 'load', type: 'loadMesh', x: 0, y: 0, params: { url: GLB } },
				{ id: 'rm', type: 'remesh', x: 200, y: 0, params: { mode: 'quad' } },
				{ id: 'st', type: 'stylize', x: 400, y: 0, params: { style: 'voxel' } },
				{ id: 'out', type: 'export', x: 600, y: 0, params: { format: 'glb' } },
			],
			[edge('e1', 'load', 'rm'), edge('e2', 'rm', 'st'), edge('e3', 'st', 'out')],
		);
		on('POST /api/forge-remesh', [202, { job_id: 'rm_9' }]);
		on('GET /api/forge-remesh?job=rm_9', [200, { status: 'done', result_url: 'https://three.ws/cdn/rm9.glb' }]);
		on('POST /api/forge-stylize', [202, { job_id: 'st_9' }]);
		on('GET /api/forge-stylize?job=st_9', [200, { status: 'done', result_url: 'https://three.ws/cdn/st9.glb' }]);
		const id = await save(graph);
		const workflow = await store.getWorkflow(id, ownerId);
		const row = await runs.createRun({ workflow, ownerId, catalog: net.catalog });
		const api = apiClient();

		const a1 = await advance.advanceRun({ runId: row.id, ownerId, api });
		expect(a1.view.steps.map((s) => s.state)).toEqual(['done', 'running', 'pending', 'pending']);

		// The database drops the connection while Stylize is being started, after
		// Remesh's result was saved.
		holder.crash = (text, values) => text.includes('set state') && JSON.parse(values[0]).scratch?.['st#']?.submit_key;
		await expect(advance.advanceRun({ runId: row.id, ownerId, api })).rejects.toThrow('connection reset by peer');
		expect(callsTo('GET /api/forge-remesh')).toHaveLength(1);
		expect(callsTo('POST /api/forge-stylize')).toHaveLength(0);

		// Until the dead advance's lease lapses, a poll answers the saved view and does no work.
		const blocked = await advance.advanceRun({ runId: row.id, ownerId, api });
		expect(blocked.advanced).toBe(false);
		await holder.db.sql`update forge_workflow_runs set lease_until = now() - interval '1 second' where id = ${row.id}`;

		const a3 = await advance.advanceRun({ runId: row.id, ownerId, api });
		expect(a3.advanced).toBe(true);
		expect(a3.view.steps.map((s) => s.state)).toEqual(['done', 'done', 'running', 'pending']);
		const a4 = await advance.advanceRun({ runId: row.id, ownerId, api });
		expect(a4.view.status).toBe('done');
		expect(a4.view.outputs[0].url).toBe('https://three.ws/cdn/st9.glb');
		expect(callsTo('POST /api/forge-remesh')).toHaveLength(1);
		expect(callsTo('GET /api/forge-remesh')).toHaveLength(1);
		expect(callsTo('POST /api/forge-stylize')).toHaveLength(1);
	});

	it('cancels a run: no further step is started and the status stays cancelled', async () => {
		on('POST /api/forge', [202, { job_id: 'gen_c' }]);
		on('GET /api/forge?job=gen_c', [200, { status: 'done', glb_url: 'https://three.ws/cdn/c.glb' }]);
		const id = await save(PROMPT_GENERATE_PREVIEW);
		const first = await startRun(id);
		const cancelled = await call('POST', `/api/workflows?run=${first.json.run_id}&action=cancel`);
		expect(cancelled.status).toBe(200);
		expect(cancelled.json.status).toBe('cancelled');
		expect(cancelled.json.cancel_url).toBeUndefined();
		const later = await poll(first.json.run_id);
		expect(later.json.status).toBe('cancelled');
		expect(callsTo('GET /api/forge?job=')).toHaveLength(0);
	});

	it('lets exactly one of two simultaneous advances do the work', async () => {
		let release;
		const gate = new Promise((r) => (release = r));
		on('POST /api/forge', () => gate.then(() => [202, { job_id: 'gen_l' }]));
		const id = await save(PROMPT_GENERATE_PREVIEW);
		const workflow = await store.getWorkflow(id, ownerId);
		const row = await runs.createRun({ workflow, ownerId, catalog: net.catalog });
		const api = apiClient();
		const both = Promise.all([advance.advanceRun({ runId: row.id, ownerId, api }), advance.advanceRun({ runId: row.id, ownerId, api })]);
		await vi.waitFor(() => expect(callsTo('POST /api/forge')).toHaveLength(1));
		release();
		const results = await both;
		expect(results.map((r) => r.advanced).sort()).toEqual([false, true]);
		expect(callsTo('POST /api/forge')).toHaveLength(1);
	});

	it('keeps a failed step failed instead of retrying it on every poll', async () => {
		on('POST /api/forge-remesh', [400, { error: 'invalid_mesh', message: 'That file is not a GLB the remesher can read.' }]);
		const id = await save(LOAD_REMESH_EXPORT);
		const first = await startRun(id);
		expect(first.json.status).toBe('failed');
		expect(first.json.steps[1]).toMatchObject({ state: 'failed', message: 'That file is not a GLB the remesher can read.' });
		expect(first.json.steps[2]).toMatchObject({ state: 'skipped' });
		await poll(first.json.run_id);
		expect(callsTo('POST /api/forge-remesh')).toHaveLength(1);
	});

	it('shows a run only to its owner', async () => {
		const id = await save(LOAD_REMESH_EXPORT);
		on('POST /api/forge-remesh', [202, { job_id: 'rm_o' }]);
		const first = await startRun(id);
		const stranger = await call('GET', `/api/workflows?run=${first.json.run_id}`, { user: { id: otherId, source: 'bearer', scope: 'avatars:read avatars:write' } });
		expect(stranger.status).toBe(404);
		const cancel = await call('POST', `/api/workflows?run=${first.json.run_id}&action=cancel`, { user: { id: otherId, source: 'bearer', scope: 'avatars:write' } });
		expect(cancel.status).toBe(404);
	});

	it('starts no new step once the advance budget is spent', async () => {
		on('POST /api/forge-remesh', [202, { job_id: 'rm_b' }]);
		const id = await save(LOAD_REMESH_EXPORT);
		const workflow = await store.getWorkflow(id, ownerId);
		const row = await runs.createRun({ workflow, ownerId, catalog: net.catalog });
		let clock = 1_000_000;
		const now = () => (clock += 5_000);
		const res = await advance.advanceRun({ runId: row.id, ownerId, api: apiClient(), budgetMs: 1, now });
		expect(res.view.status).toBe('running');
		expect(res.view.steps[0].state).toBe('waiting');
		expect(res.view.steps[0].message).toBe('Starts on the next check');
		expect(net.calls).toHaveLength(0);
	});
});

describe('the Video node on the server', () => {
	const videoGraph = (engine) =>
		wf(
			[
				{ id: 'load', type: 'loadMesh', x: 0, y: 0, params: { url: GLB } },
				{ id: 'vid', type: 'video', x: 200, y: 0, params: { engine, move: 'turntable', grokSeconds: 6, filename: 'chair-spin' } },
			],
			[edge('e1', 'load', 'vid')],
		);

	it('refuses the on-device engine at preflight, since it needs a browser', async () => {
		const res = await startRun(await save(videoGraph('own')));
		expect(res.status).toBe(422);
		expect(res.json.issues).toEqual([{ node: 'vid', level: 'error', message: `Video: ${executors.VIDEO_DEVICE_MESSAGE}` }]);
	});

	it('renders a Grok cinematic clip through hero-clip, collected on a later poll', async () => {
		on('POST /api/v1/models/hero-clip', [202, { data: { status: 'generating', job: 'hc_1', poll_url: '/api/v1/models/hero-clip?job=hc_1', seconds: 6 } }]);
		on('GET /api/v1/models/hero-clip?job=hc_1', [200, { data: { status: 'done', clip_url: 'https://three.ws/cdn/clips/hc_1.mp4', page_url: '/clip/hc_1', duration: 6 } }]);
		const first = await startRun(await save(videoGraph('grok')));
		expect(first.json.status).toBe('running');
		expect(callsTo('POST /api/v1/models/hero-clip')[0].body).toMatchObject({ glb_url: GLB, duration: 6, tier: 'lite' });
		const done = await poll(first.json.run_id);
		expect(done.json.status).toBe('done');
		expect(done.json.outputs).toEqual([
			{ node: 'vid', label: 'Video', iter: null, kind: 'file', url: 'https://three.ws/cdn/clips/hc_1.mp4', filename: expect.stringMatching(/^chair-spin.*\.mp4$/), format: 'mp4' },
			{ node: 'vid', label: 'Video', iter: null, kind: 'link', url: 'http://localhost/clip/hc_1', title: 'Open clip page' },
		]);
	});

	it('says plainly when Grok video is not available instead of failing vaguely', async () => {
		on('POST /api/v1/models/hero-clip', [503, { error: 'clips_unavailable', message: 'Hero clips are not configured.' }]);
		const res = await startRun(await save(videoGraph('grok')));
		expect(res.json.status).toBe('failed');
		expect(res.json.steps[1]).toMatchObject({ state: 'failed', message: executors.VIDEO_GROK_UNAVAILABLE_MESSAGE });
	});
});
