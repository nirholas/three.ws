// Forge workflows saved to an account, on the real schema (schema.sql plus every
// migration, on PGlite): the store validates each graph with the page's own
// parser, keeps private workflows to their owner, and the endpoint gates writes
// on a signed-in caller with the right scope.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from '../_helpers/pglite-sql.js';
import { createFullSchemaDb } from '../_helpers/pglite-full-schema.js';
import { invoke } from '../_helpers/scim-harness.js';

const holder = vi.hoisted(() => ({ db: null, user: null }));

vi.mock('../../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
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
let handler;
let ownerId;
let otherId;

const GRAPH = {
	kind: 'three.ws/forge-workflow',
	version: 1,
	name: 'Chair pipeline',
	nodes: [
		{ id: 'load', type: 'loadMesh', x: 0, y: 0, params: { url: 'https://three.ws/cdn/chair.glb', name: 'Chair', backend: 'sneaky' } },
		{ id: 'out', type: 'export', x: 300, y: 0, params: { format: 'glb', filename: 'chair' } },
	],
	edges: [{ id: 'e1', from: { node: 'load', port: 'mesh' }, to: { node: 'out', port: 'mesh' } }],
};

const api = (method, { body, query = {}, user } = {}) => {
	if (user !== undefined) holder.user = user;
	const qs = new URLSearchParams(query).toString();
	return invoke(handler, { method, url: `/api/workflows${qs ? `?${qs}` : ''}`, query, headers: { 'content-type': 'application/json', host: 'three.ws' }, body });
};

beforeAll(async () => {
	({ pg: fullPg } = await createFullSchemaDb());
	holder.db = createPgliteSql({ pg: fullPg });
	store = await import('../../api/_lib/forge-workflows-store.js');
	handler = (await import('../../api/workflows.js')).default;
}, 300_000);

beforeEach(async () => {
	holder.db = createPgliteSql({ pg: fullPg });
	const { sql } = holder.db;
	await sql`delete from forge_workflows`;
	await sql`delete from users where email like '%@workflows.test'`;
	[{ id: ownerId }] = await sql`insert into users (email, display_name) values ('ada@workflows.test', 'Ada') returning id`;
	[{ id: otherId }] = await sql`insert into users (email, display_name) values ('bo@workflows.test', 'Bo') returning id`;
	holder.user = { id: ownerId };
});

describe('forge_workflows migration', () => {
	it('creates the table with the visibility check and the owner index', async () => {
		const { sql } = holder.db;
		const cols = await sql`select column_name, data_type from information_schema.columns where table_name = 'forge_workflows' order by ordinal_position`;
		expect(cols.map((c) => c.column_name)).toEqual(['id', 'owner_id', 'name', 'graph', 'visibility', 'created_at', 'updated_at']);
		await expect(sql`insert into forge_workflows (owner_id, name, graph, visibility) values (${ownerId}, 'x', '{}'::jsonb, 'secret')`).rejects.toThrow();
		const idx = await sql`select indexname from pg_indexes where tablename = 'forge_workflows'`;
		expect(idx.map((i) => i.indexname)).toContain('forge_workflows_owner_idx');
	});
});

describe('the workflow store', () => {
	it('stores a graph rebuilt by the page parser: undeclared params are dropped', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: GRAPH });
		expect(saved).toMatchObject({ name: 'Chair pipeline', visibility: 'private', node_count: 2 });
		expect(saved.graph.nodes[0].params).toEqual({ url: 'https://three.ws/cdn/chair.glb', name: 'Chair' });
		expect(saved.graph.kind).toBe('three.ws/forge-workflow');
	});

	it('refuses a graph the page would refuse, with the page sentence', async () => {
		const bad = { ...GRAPH, nodes: [{ id: 'x', type: 'teleport', x: 0, y: 0, params: {} }] };
		await expect(store.saveWorkflow({ ownerId, graph: bad })).rejects.toMatchObject({ status: 400, message: 'Node 1 uses an unknown type "teleport".' });
		await expect(store.saveWorkflow({ ownerId, graph: '{nope' })).rejects.toMatchObject({ message: 'That file is not valid JSON.' });
	});

	it('keeps a private workflow to its owner and shows unlisted ones to anyone', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: GRAPH });
		expect(await store.getWorkflow(saved.id, ownerId)).toMatchObject({ id: saved.id });
		expect(await store.getWorkflow(saved.id, otherId)).toBeNull();
		expect(await store.getWorkflow(saved.id, null)).toBeNull();
		await store.saveWorkflow({ ownerId, id: saved.id, graph: GRAPH, visibility: 'unlisted' });
		expect(await store.getWorkflow(saved.id, otherId)).toMatchObject({ id: saved.id, visibility: 'unlisted' });
	});

	it('replaces only a workflow the caller owns', async () => {
		const saved = await store.saveWorkflow({ ownerId, graph: GRAPH });
		await expect(store.saveWorkflow({ ownerId: otherId, id: saved.id, graph: GRAPH })).rejects.toMatchObject({ status: 404 });
		const renamed = await store.saveWorkflow({ ownerId, id: saved.id, name: 'Renamed', graph: GRAPH });
		expect(renamed.name).toBe('Renamed');
		expect(renamed.graph.name).toBe('Renamed');
	});

	it('lists newest change first and deletes only the owner\'s', async () => {
		const a = await store.saveWorkflow({ ownerId, name: 'A', graph: GRAPH });
		const b = await store.saveWorkflow({ ownerId, name: 'B', graph: GRAPH });
		await store.saveWorkflow({ ownerId: otherId, name: 'C', graph: GRAPH });
		await store.saveWorkflow({ ownerId, id: a.id, name: 'A2', graph: GRAPH });
		expect((await store.listWorkflows(ownerId)).map((w) => w.name)).toEqual(['A2', 'B']);
		expect(await store.deleteWorkflow(b.id, otherId)).toBe(false);
		expect(await store.deleteWorkflow(b.id, ownerId)).toBe(true);
		expect((await store.listWorkflows(ownerId)).map((w) => w.id)).toEqual([a.id]);
	});

	it('caps how many workflows one account keeps', async () => {
		const { sql } = holder.db;
		await sql`insert into forge_workflows (owner_id, name, graph) select ${ownerId}, 'w' || g, '{}'::jsonb from generate_series(1, ${store.MAX_WORKFLOWS_PER_OWNER}) g`;
		await expect(store.saveWorkflow({ ownerId, graph: GRAPH })).rejects.toMatchObject({ status: 409, code: 'too_many_workflows' });
	});
});

describe('/api/workflows', () => {
	it('saves, reads and lists for the signed-in owner', async () => {
		const created = await api('POST', { body: { graph: GRAPH, name: 'Mine' } });
		expect(created.status).toBe(201);
		const { workflow } = created.json;
		expect(workflow).toMatchObject({ name: 'Mine', mine: true, visibility: 'private' });
		expect(workflow.owner_id).toBeUndefined();
		expect((await api('GET', { query: { id: workflow.id } })).json.workflow.id).toBe(workflow.id);
		expect((await api('GET', { query: { mine: '1' } })).json.workflows.map((w) => w.id)).toEqual([workflow.id]);
	});

	it('answers a private workflow as missing to anyone else', async () => {
		const { json } = await api('POST', { body: { graph: GRAPH } });
		const res = await api('GET', { query: { id: json.workflow.id }, user: { id: otherId } });
		expect(res.status).toBe(404);
		expect((await api('GET', { query: { id: json.workflow.id }, user: null })).status).toBe(404);
	});

	it('refuses writes without an account, and a bearer without avatars:write', async () => {
		expect((await api('POST', { body: { graph: GRAPH }, user: null })).status).toBe(401);
		const res = await api('POST', { body: { graph: GRAPH }, user: { id: ownerId, source: 'bearer', scope: 'avatars:read' } });
		expect(res.status).toBe(403);
		expect(res.json.error).toBe('insufficient_scope');
		expect((await api('POST', { body: { graph: GRAPH }, user: { id: ownerId, source: 'bearer', scope: 'avatars:write' } })).status).toBe(201);
	});

	it('answers an invalid graph with 400 and the page sentence', async () => {
		const res = await api('POST', { body: { graph: { kind: 'other' } } });
		expect(res.status).toBe(400);
		expect(res.json).toMatchObject({ error: 'invalid_workflow', error_description: 'That file is not a Forge workflow.' });
	});

	it('deletes only the caller\'s own workflow', async () => {
		const { json } = await api('POST', { body: { graph: GRAPH } });
		expect((await api('DELETE', { query: { id: json.workflow.id }, user: { id: otherId } })).status).toBe(404);
		expect((await api('DELETE', { query: { id: json.workflow.id }, user: { id: ownerId } })).json).toEqual({ deleted: true, id: json.workflow.id });
	});
});
