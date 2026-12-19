// Forge workflows saved to an account.
//
// A workflow built on /forge/workflows can be kept on the account instead of
// only in the browser, so it can be opened anywhere and run later without the
// page (api/workflows.js, api/_lib/workflow-runner/). Every graph goes through
// the page's own parser (parseWorkflow in src/forge-workflows/graph.js) before
// it is stored: unknown node types are refused, params are rebuilt from each
// node's definition, and runtime-only params are dropped exactly as an export
// drops them. What is stored is therefore always a graph the page can load and
// the server can run.
//
// Visibility: private (owner only), unlisted (anyone with the id can read it),
// public (the same today; the gallery order lists public ones). Only the owner
// can change, delete or run a workflow.

import { sql } from './db.js';
import { parseWorkflow, serializeWorkflow } from '../../src/forge-workflows/graph.js';
import { NODE_TYPES } from '../../src/forge-workflows/node-types.js';

export const VISIBILITIES = Object.freeze(['private', 'unlisted', 'public']);
export const MAX_WORKFLOWS_PER_OWNER = 200;
const MAX_NAME = 120;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class WorkflowStoreError extends Error {
	constructor(status, code, message) {
		super(message);
		this.name = 'WorkflowStoreError';
		this.status = status;
		this.code = code;
	}
}

export function isWorkflowId(id) {
	return typeof id === 'string' && UUID_RE.test(id);
}

/**
 * Validate and normalize a graph (an object or JSON text) the way the page's
 * import does. Throws WorkflowStoreError(400) with the page's own sentence.
 */
export function normalizeGraph(raw) {
	let parsed;
	try {
		parsed = parseWorkflow(raw, NODE_TYPES);
	} catch (err) {
		throw new WorkflowStoreError(400, 'invalid_workflow', err.message);
	}
	return JSON.parse(serializeWorkflow(parsed, NODE_TYPES));
}

function view(row) {
	if (!row) return null;
	return {
		id: row.id,
		owner_id: row.owner_id,
		name: row.name,
		visibility: row.visibility,
		graph: row.graph,
		node_count: Array.isArray(row.graph?.nodes) ? row.graph.nodes.length : 0,
		created_at: row.created_at,
		updated_at: row.updated_at,
	};
}

/**
 * Create a workflow, or replace one the owner already has (`id`).
 * @param {{ ownerId: string, id?: string, name?: string, graph: object|string, visibility?: string }} input
 */
export async function saveWorkflow({ ownerId, id = null, name, graph, visibility = 'private' }) {
	if (!ownerId) throw new WorkflowStoreError(401, 'unauthorized', 'Sign in to save a workflow to your account.');
	if (!VISIBILITIES.includes(visibility)) throw new WorkflowStoreError(400, 'invalid_visibility', 'Visibility is private, unlisted or public.');
	const clean = normalizeGraph(graph);
	const title = (typeof name === 'string' && name.trim() ? name.trim() : clean.name).slice(0, MAX_NAME);
	clean.name = title;

	if (id) {
		if (!isWorkflowId(id)) throw new WorkflowStoreError(404, 'not_found', 'No workflow with that id.');
		const [row] = await sql`
			update forge_workflows
			set name = ${title}, graph = ${JSON.stringify(clean)}::jsonb, visibility = ${visibility}, updated_at = now()
			where id = ${id} and owner_id = ${ownerId}
			returning *
		`;
		if (!row) throw new WorkflowStoreError(404, 'not_found', 'No workflow with that id on your account.');
		return view(row);
	}

	const [{ count }] = await sql`select count(*)::int as count from forge_workflows where owner_id = ${ownerId}`;
	if (count >= MAX_WORKFLOWS_PER_OWNER) {
		throw new WorkflowStoreError(409, 'too_many_workflows', `An account keeps up to ${MAX_WORKFLOWS_PER_OWNER} workflows. Delete one you no longer use, then save again.`);
	}
	const [row] = await sql`
		insert into forge_workflows (owner_id, name, graph, visibility)
		values (${ownerId}, ${title}, ${JSON.stringify(clean)}::jsonb, ${visibility})
		returning *
	`;
	return view(row);
}

/**
 * Read one workflow. The owner always sees it; anyone else only when it is
 * unlisted or public. Returns null when the viewer may not see it, so a private
 * workflow is indistinguishable from a missing one.
 * @param {string} id
 * @param {string|null} viewerId
 */
export async function getWorkflow(id, viewerId = null) {
	if (!isWorkflowId(id)) return null;
	const [row] = await sql`select * from forge_workflows where id = ${id}`;
	if (!row) return null;
	if (viewerId && String(row.owner_id) === String(viewerId)) return view(row);
	return row.visibility === 'private' ? null : view(row);
}

/** The owner's workflows, most recently changed first (graphs included). */
export async function listWorkflows(ownerId, { limit = 50 } = {}) {
	if (!ownerId) return [];
	const n = Math.max(1, Math.min(MAX_WORKFLOWS_PER_OWNER, Number(limit) || 50));
	const rows = await sql`
		select * from forge_workflows where owner_id = ${ownerId}
		order by updated_at desc limit ${n}
	`;
	return rows.map(view);
}

/** Delete a workflow the owner has. Returns true when one was removed. */
export async function deleteWorkflow(id, ownerId) {
	if (!isWorkflowId(id) || !ownerId) return false;
	const rows = await sql`delete from forge_workflows where id = ${id} and owner_id = ${ownerId} returning id`;
	return rows.length > 0;
}
