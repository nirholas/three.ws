// The Forge workflow MCP tools (list_workflows, run_workflow,
// workflow_run_status) on the free studio surfaces (/api/mcp-studio,
// /api/mcp-grok) and the paid catalog (/api/mcp-3d), on the real schema
// (PGlite). Only the network is stubbed: the run's calls to this deployment's
// own endpoints go through a fake fetch.

import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

let fullPg;
let store;
let studio;
let paid;
let pricing;
let agentTools;
let portability;
let ownerId;

const GLB = 'https://three.ws/cdn/forged/lamp.glb';
const edge = (id, from, to) => ({ id, from: { node: from, port: 'mesh' }, to: { node: to, port: 'mesh' } });
const LOAD_PREVIEW_EXPORT = {
	kind: 'three.ws/forge-workflow',
	version: 1,
	name: 'Lamp export',
	nodes: [
		{ id: 'load', type: 'loadMesh', x: 0, y: 0, params: { url: GLB } },
		{ id: 'view', type: 'preview', x: 200, y: 0, params: {} },
		{ id: 'out', type: 'export', x: 200, y: 100, params: { format: 'glb', filename: 'lamp' } },
	],
	edges: [edge('e1', 'load', 'view'), edge('e2', 'load', 'out')],
};
const PROMPT_GENERATE_EXPORT = {
	kind: 'three.ws/forge-workflow',
	version: 1,
	name: 'Prompt to GLB',
	nodes: [
		{ id: 'p', type: 'prompt', x: 0, y: 0, params: { text: 'a brass lantern' } },
		{ id: 'g', type: 'generate', x: 200, y: 0, params: { mode: 'text', engine: 'auto', tier: 'draft' } },
		{ id: 'out', type: 'export', x: 400, y: 0, params: { format: 'glb', filename: 'lantern' } },
	],
	edges: [{ id: 'e1', from: { node: 'p', port: 'text' }, to: { node: 'g', port: 'prompt' } }, edge('e2', 'g', 'out')],
};

let calls;
let jobPolls;
function fakeFetch(url, init = {}) {
	const u = new URL(url);
	const path = u.pathname + u.search;
	const method = init.method || 'GET';
	calls.push({ method, path, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined });
	const respond = (status, body) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
	if (path === '/api/forge?catalog=1') return respond(200, { backends: [], tools: {} });
	if (method === 'POST' && path === '/api/forge') return respond(202, { job_id: 'gen_mcp', status: 'queued', eta_seconds: 60 });
	if (method === 'GET' && path === '/api/forge?job=gen_mcp') {
		jobPolls += 1;
		return respond(200, jobPolls < 2 ? { status: 'running' } : { status: 'done', glb_url: 'https://three.ws/cdn/lantern.glb' });
	}
	return respond(404, { error: 'not_found' });
}

const req = () => ({ headers: { host: 'localhost', authorization: 'Bearer sk_test_mcp_owner' } });
const account = () => ({ userId: ownerId, source: 'apikey', scope: 'avatars:read avatars:write' });
const rpc = (name, args) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
const anonAuth = { userId: null, rateKey: '127.0.0.1', scope: '' };

beforeAll(async () => {
	({ pg: fullPg } = await createFullSchemaDb());
	holder.db = createPgliteSql({ pg: fullPg });
	store = await import('../api/_lib/forge-workflows-store.js');
	studio = await import('../api/_mcp-studio/dispatch.js');
	paid = await import('../api/_mcp3d/catalog.js');
	pricing = await import('../api/_mcp3d/pricing.js');
	agentTools = await import('../api/_lib/workflow-runner/agent-tools.js');
	portability = await import('../api/_lib/tool-schema-portability.js');
}, 300_000);

beforeEach(async () => {
	holder.db = createPgliteSql({ pg: fullPg });
	const { sql } = holder.db;
	await sql`delete from forge_workflow_runs`;
	await sql`delete from forge_workflows`;
	await sql`delete from users where email like '%@mcpwf.test'`;
	[{ id: ownerId }] = await sql`insert into users (email, display_name) values ('ada@mcpwf.test', 'Ada') returning id`;
	calls = [];
	jobPolls = 0;
	vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => vi.unstubAllGlobals());

const NAMES = ['list_workflows', 'run_workflow', 'workflow_run_status'];

describe('the workflow tools in every catalog', () => {
	it('are listed on the full and Grok studio surfaces and the paid catalog, not on ChatGPT', () => {
		for (const surface of ['full', 'grok']) expect(studio.toolCatalogFor(surface).map((t) => t.name)).toEqual(expect.arrayContaining(NAMES));
		for (const n of NAMES) expect(studio.toolCatalogFor('chatgpt').map((t) => t.name)).not.toContain(n);
		expect(paid.TOOL_CATALOG.map((t) => t.name)).toEqual(expect.arrayContaining(NAMES));
	});

	it('share one handler on every server, so the unified registry sees one tool each', () => {
		for (const n of NAMES) {
			expect(studio.toolsFor('full')[n].handler).toBe(agentTools.WORKFLOW_HANDLERS[n]);
			expect(studio.toolsFor('grok')[n].handler).toBe(agentTools.WORKFLOW_HANDLERS[n]);
			expect(paid.TOOLS[n].handler).toBe(agentTools.WORKFLOW_HANDLERS[n]);
		}
	});

	it('carry no per-call price on the paid server, and run needs avatars:write', () => {
		for (const n of NAMES) {
			expect(pricing.FREE_TOOLS.has(n)).toBe(true);
			expect(pricing.studioX402Amount(n, {})).toBeNull();
		}
		expect(paid.TOOLS.run_workflow.scope).toBe('avatars:write');
		expect(paid.TOOLS.list_workflows.scope).toBe('avatars:read');
	});

	it('have schemas xAI accepts, and tell the agent to poll and share the links', () => {
		const grok = studio.toolCatalogFor('grok').filter((t) => NAMES.includes(t.name));
		expect(portability.checkToolCatalog(grok, 'xai')).toEqual([]);
		const run = grok.find((t) => t.name === 'run_workflow');
		expect(run.description).toMatch(/workflow_run_status\(run_id\)/);
		expect(run.description).toMatch(/output links/);
	});
});

describe('calling them', () => {
	it('answers an anonymous studio call with a sign-in result, before any work', async () => {
		const r = await studio.dispatch(rpc('run_workflow', { workflow_id: '00000000-0000-4000-8000-000000000000' }), anonAuth, req(), { surface: 'grok', account: null });
		expect(r.result.isError).toBe(true);
		expect(JSON.stringify(r.result)).toMatch(/[Ss]ign in/);
		expect(calls).toHaveLength(0);
	});

	it('lists the account\'s workflows with their input nodes', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: PROMPT_GENERATE_EXPORT });
		const r = await studio.dispatch(rpc('list_workflows', {}), anonAuth, req(), { surface: 'grok', account: account() });
		expect(r.result.isError).toBeFalsy();
		const [w] = r.result.structuredContent.workflows;
		expect(w).toMatchObject({ workflow_id: saved.id, name: 'Prompt to GLB', steps: 3 });
		expect(w.inputs).toEqual([{ node: 'p', type: 'prompt', label: 'Text prompt', accepts: ['text'], current: { text: 'a brass lantern' } }]);
		expect(r.result.content[0].text).toContain(saved.id);
	});

	it('runs a short workflow to done in one Grok call, with the output link in the text', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: LOAD_PREVIEW_EXPORT });
		const r = await studio.dispatch(rpc('run_workflow', { workflow_id: saved.id }), anonAuth, req(), { surface: 'grok', account: account() });
		const sc = r.result.structuredContent;
		expect(sc.status).toBe('done');
		expect(sc.outputs.map((o) => [o.node, o.kind, o.url])).toEqual([
			['view', 'glb', GLB],
			['out', 'file', GLB],
		]);
		expect(r.result.content[0].text).toContain(`Export: lamp.glb ${GLB}`);
		expect(r.result.content[0].text).toContain('Give the user the output links');
	});

	it('runs a generation with inputs, then workflow_run_status collects it', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: PROMPT_GENERATE_EXPORT });
		const first = await studio.dispatch(rpc('run_workflow', { workflow_id: saved.id, inputs: { p: { text: 'a copper kettle' } } }), anonAuth, req(), { surface: 'full', account: account() });
		const runId = first.result.structuredContent.run_id;
		expect(first.result.structuredContent.status).toBe('running');
		expect(first.result.content[0].text).toContain(`Call workflow_run_status with run_id "${runId}"`);
		const submit = calls.find((c) => c.method === 'POST' && c.path === '/api/forge');
		expect(submit.body.prompt).toBe('a copper kettle');
		expect(submit.headers.authorization).toBe('Bearer sk_test_mcp_owner');

		let status;
		for (let i = 0; i < 3 && status?.structuredContent?.status !== 'done'; i++) {
			status = (await studio.dispatch(rpc('workflow_run_status', { run_id: runId }), anonAuth, req(), { surface: 'full', account: account() })).result;
		}
		expect(status.structuredContent.status).toBe('done');
		expect(status.structuredContent.outputs[0]).toMatchObject({ kind: 'file', url: 'https://three.ws/cdn/lantern.glb', filename: 'lantern.glb' });
		expect(calls.filter((c) => c.method === 'POST' && c.path === '/api/forge')).toHaveLength(1);
	});

	it('returns preflight issues in the page\'s words instead of starting a run', async () => {
		const broken = { ...LOAD_PREVIEW_EXPORT, nodes: LOAD_PREVIEW_EXPORT.nodes.map((n) => (n.id === 'load' ? { ...n, params: { url: '' } } : n)) };
		const saved = await store.saveWorkflow({ ownerId, graph: broken });
		const r = await paid.TOOLS.run_workflow.handler({ workflow_id: saved.id }, { userId: ownerId, scope: 'avatars:write' }, req());
		expect(r.isError).toBe(true);
		expect(r.structuredContent.code).toBe('preflight_failed');
		expect(r.content[0].text).toContain('- Load 3D: add a GLB link or upload a file.');
	});

	it('runs on the paid catalog for a signed-in principal, and refuses an anonymous one', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: LOAD_PREVIEW_EXPORT });
		const ok = await paid.TOOLS.run_workflow.handler({ workflow_id: saved.id }, { userId: ownerId, scope: 'avatars:write' }, req());
		expect(ok.structuredContent.status).toBe('done');
		const anon = await paid.TOOLS.run_workflow.handler({ workflow_id: saved.id }, { userId: null, scope: '' }, req());
		expect(anon.structuredContent.code).toBe('sign_in_required');
	});

	it('never lets one account run or read another\'s workflow', async () => {
		const [{ id: otherId }] = await holder.db.sql`insert into users (email, display_name) values ('bo@mcpwf.test', 'Bo') returning id`;
		const saved = await store.saveWorkflow({ ownerId: otherId, graph: LOAD_PREVIEW_EXPORT, visibility: 'public' });
		const r = await paid.TOOLS.run_workflow.handler({ workflow_id: saved.id }, { userId: ownerId, scope: 'avatars:write' }, req());
		expect(r.structuredContent.code).toBe('not_found');
	});

	it('lets a read-only grant read a run without moving it forward', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: PROMPT_GENERATE_EXPORT });
		const first = await paid.TOOLS.run_workflow.handler({ workflow_id: saved.id }, { userId: ownerId, scope: 'avatars:write' }, req());
		const before = calls.length;
		const read = await paid.TOOLS.workflow_run_status.handler({ run_id: first.structuredContent.run_id }, { userId: ownerId, scope: 'avatars:read' }, req());
		expect(read.structuredContent.status).toBe('running');
		expect(calls.length).toBe(before);
	});
});
