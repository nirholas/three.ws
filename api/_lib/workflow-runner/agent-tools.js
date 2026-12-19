// The workflow tools an agent calls over MCP: list_workflows, run_workflow and
// workflow_run_status. One implementation behind both 3D Studio servers: the
// free studio (api/_mcp-studio/workflow-tools.js, served by /api/mcp-studio
// and /api/mcp-grok) and the paid catalog (api/_mcp3d/tools/workflows.js,
// /api/mcp-3d). They run exactly what POST /api/workflows/<id>/run runs
// (./runs.js, ./advance.js): same preflight, same runner, same credential
// rules, so a graph behaves the same from the page, the API and an agent.
//
// Every call answers inside its budget. run_workflow advances the run once, so
// a short graph (load a model, preview, export) can finish in the first call;
// a longer one comes back running with a run_id, and the agent polls
// workflow_run_status until it is done.

import { selfOrigin } from '../self-origin.js';
import { hasScope } from '../auth.js';
import { writeScopeMissing } from '../../_mcp/creator-gate.js';
import { forwardCreatorAuth, platformAuthHeaders } from '../creator-account.js';
import { territoryRelayHeaders } from '../forge-territory.js';
import { getWorkflow, listWorkflows } from '../forge-workflows-store.js';
import { createApiClient } from './server-executors.js';
import { createRun, getRunRow, runView, fetchCatalog, describeInputs, RunError } from './runs.js';
import { advanceRun } from './advance.js';

// Leave room for the answer's trip back through the host after the last step.
const ANSWER_MARGIN_MS = 6_000;
const MAX_ADVANCE_MS = 25_000;
const DEFAULT_ADVANCE_MS = 20_000;

export const WORKFLOW_TOOL_NAMES = Object.freeze(['list_workflows', 'run_workflow', 'workflow_run_status']);

const INPUTS_DESCRIPTION =
	'Optional values for the workflow\'s input nodes, keyed by node id (list_workflows names them): ' +
	'{ "<node id>": { "text": "a brass lantern" } } for a Text prompt or a For Each of prompts (one per line), ' +
	'{ "<node id>": { "image_urls": ["https://..."] } } for an Image or a For Each of photos, ' +
	'{ "<node id>": { "glb_url": "https://.../model.glb" } } for Load 3D. Anything left out runs as saved.';

/** Tool definitions shared by both catalogs (each adds its own handler wiring). */
export const WORKFLOW_TOOL_DEFS = Object.freeze([
	{
		name: 'list_workflows',
		title: 'List your saved Forge workflows',
		description:
			'Lists the Forge workflows saved to this three.ws account (built at https://three.ws/forge/workflows), newest change first. ' +
			'Each entry has its workflow_id, name, step count and its input nodes: the node id, what it accepts (text, image_urls or glb_url) and its saved value. ' +
			'Use this to find the workflow_id and the input node ids before run_workflow. Free; needs a signed-in account.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'How many workflows to list (default 25).' },
			},
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	},
	{
		name: 'run_workflow',
		title: 'Run a saved Forge workflow',
		description:
			'Runs a whole saved Forge workflow (for example prompt, generate, remesh, export) in one call, headless, with the same steps, checks and ' +
			'allowances as the page. Use this when the user wants a pipeline they built at three.ws/forge/workflows run again, by name or with a ' +
			'new prompt, photo or model. Pass workflow_id (from list_workflows) and optional inputs that replace the saved prompt, photo or model. ' +
			'Returns run_id, status (running, done, failed or cancelled), each step with its state and outputs, and every output link (GLB files, ' +
			'exports, model pages). A short workflow can finish in this call; otherwise call workflow_run_status(run_id) after next_poll_seconds ' +
			'until status is done, then give the user the output links. If the workflow cannot run, the answer lists the issues to fix, in the ' +
			'same words the workflow page shows. Needs a signed-in account; each step that makes or edits a model counts against that account\'s ' +
			'own generation allowance exactly as it would on the page.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['workflow_id'],
			properties: {
				workflow_id: { type: 'string', minLength: 36, maxLength: 36, description: 'The workflow_id list_workflows returned.' },
				inputs: {
					type: 'object',
					description: INPUTS_DESCRIPTION,
					additionalProperties: {
						type: 'object',
						additionalProperties: false,
						properties: {
							text: { type: 'string', maxLength: 20000 },
							image_urls: { type: 'array', items: { type: 'string', maxLength: 2048 }, maxItems: 12 },
							glb_url: { type: 'string', maxLength: 2048 },
						},
					},
				},
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
	},
	{
		name: 'workflow_run_status',
		title: 'Check a Forge workflow run',
		description:
			'Status of a run that run_workflow started. Use this to follow a run whose status is running until it finishes. Each call moves the run forward for a few seconds (collecting finished GPU jobs and ' +
			'starting the next step), then returns status, each step\'s state, progress and outputs, and every output link. Call it again after ' +
			'next_poll_seconds until status is done, failed or cancelled; when done, share the GLB and export links with the user. It never ' +
			'repeats a step that already finished.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['run_id'],
			properties: {
				run_id: { type: 'string', minLength: 36, maxLength: 36, description: 'The run_id run_workflow returned.' },
			},
		},
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
	},
]);

/**
 * Credentials for the run's calls to this deployment: the caller's own
 * credential, plus the platform's on-behalf header naming the account the MCP
 * server already verified (its OAuth token is bound to the MCP audience, so
 * the endpoints accept the account through that header instead).
 */
export function agentApiClient(req, userId) {
	return createApiClient({
		origin: selfOrigin(req),
		headers: { ...forwardCreatorAuth(req), ...platformAuthHeaders({ userId }), ...territoryRelayHeaders(req) },
	});
}

/** How long this call may advance a run, from the host's deadline when it has one. */
export function advanceBudget(deadline, now = Date.now()) {
	if (!deadline) return DEFAULT_ADVANCE_MS;
	return Math.max(0, Math.min(MAX_ADVANCE_MS, deadline - now - ANSWER_MARGIN_MS));
}

function result(text, structured, isError = false) {
	return { content: [{ type: 'text', text }], structuredContent: structured, ...(isError ? { isError: true } : {}) };
}

function failure(code, message, extra = {}) {
	return result(message, { error: true, code, message, ...extra }, true);
}

/** The run as text an agent can act on, then relay. */
export function describeRun(view) {
	const lines = [`Workflow run ${view.run_id} (${view.name}): ${view.status}.`];
	for (const s of view.steps) {
		const where = s.iter != null ? ` (item ${s.iter + 1})` : '';
		lines.push(`- ${s.label}${where}: ${s.state}${s.message ? `. ${s.message}` : ''}`);
	}
	if (view.outputs.length) {
		lines.push('Outputs:');
		for (const o of view.outputs) lines.push(`- ${o.label}${o.iter != null ? ` ${o.iter + 1}` : ''}: ${o.title || o.filename || o.kind} ${o.url}`);
	}
	if (view.status === 'running' || view.status === 'queued') {
		lines.push(`Still running. Call workflow_run_status with run_id "${view.run_id}" in about ${view.next_poll_seconds || 5} seconds.`);
	} else if (view.status === 'done') {
		lines.push(view.outputs.length ? 'Done. Give the user the output links above.' : 'Done. This workflow has no output step, so nothing was exported.');
	} else if (view.status === 'failed') {
		lines.push('A step failed; its message says why and what to change. Steps that finished are kept, so running the workflow again after the fix redoes only what is left.');
	}
	return lines.join('\n');
}

export async function listWorkflowsTool({ userId, limit = 25 }) {
	if (!userId) return failure('sign_in_required', 'Sign in to list your saved workflows.');
	const rows = await listWorkflows(userId, { limit: Math.max(1, Math.min(100, Number(limit) || 25)) });
	const workflows = rows.map((w) => ({ workflow_id: w.id, name: w.name, visibility: w.visibility, steps: w.node_count, updated_at: w.updated_at, inputs: describeInputs(w.graph) }));
	const text = workflows.length
		? ['Saved workflows:', ...workflows.map((w) => `- ${w.name} (workflow_id ${w.workflow_id}, ${w.steps} steps${w.inputs.length ? `; inputs: ${w.inputs.map((i) => `${i.node} ${i.label} takes ${i.accepts.join(' or ')}`).join('; ')}` : ''})`)].join('\n')
		: 'No saved workflows on this account yet. Build one at https://three.ws/forge/workflows and press Save to account, then run it here.';
	return result(text, { workflows });
}

export async function runWorkflowTool({ userId, workflowId, inputs = {}, api, budgetMs }) {
	if (!userId) return failure('sign_in_required', 'Sign in to run a saved workflow.');
	const workflow = await getWorkflow(String(workflowId || ''), userId);
	if (!workflow || String(workflow.owner_id) !== String(userId)) {
		return failure('not_found', 'No workflow with that workflow_id on this account. list_workflows shows the ones you can run.');
	}
	let row;
	try {
		row = await createRun({ workflow, ownerId: userId, inputs, catalog: await fetchCatalog(api) });
	} catch (err) {
		if (!(err instanceof RunError)) throw err;
		const issues = err.extra?.issues || [];
		const text = [err.message, ...issues.map((i) => `- ${i.message}`)].join('\n');
		return failure(err.code, text, issues.length ? { issues } : {});
	}
	const { view } = await advanceRun({ runId: row.id, ownerId: userId, api, budgetMs });
	return result(describeRun(view), view, view.status === 'failed');
}

export async function workflowRunStatusTool({ userId, runId, api, budgetMs, advance = true }) {
	if (!userId) return failure('sign_in_required', 'Sign in to read a workflow run.');
	let view;
	if (advance) view = (await advanceRun({ runId: String(runId || ''), ownerId: userId, api, budgetMs })).view;
	else {
		const row = await getRunRow(String(runId || ''), userId);
		view = row ? runView(row, api.origin) : null;
	}
	if (!view) return failure('not_found', 'No run with that run_id on this account.');
	return result(describeRun(view), view, view.status === 'failed');
}

// ── Handlers ────────────────────────────────────────────────────────────────

// One set of handler functions for every server that lists these tools, so the
// unified registry (api/_mcpall/registry.js) sees one tool, not three copies.
// The free studio passes the verified account and the host's deadline in
// `ctx`; the paid catalog passes the principal as `auth`.
function principal(auth, ctx) {
	return ctx?.account?.userId ? ctx.account : auth?.userId ? { userId: auth.userId, scope: auth.scope || '', source: 'paid' } : null;
}

// Moving a run forward spends the owner's allowance, so a read-only grant
// reads the saved state instead.
function mayAdvance(who) {
	if (!who) return false;
	if (who.source === 'paid') return hasScope(who.scope, 'avatars:write');
	return !writeScopeMissing(who);
}

export const WORKFLOW_HANDLERS = Object.freeze({
	list_workflows(args, auth, _req, ctx = {}) {
		return listWorkflowsTool({ userId: principal(auth, ctx)?.userId, limit: args.limit });
	},
	run_workflow(args, auth, req, ctx = {}) {
		const who = principal(auth, ctx);
		return runWorkflowTool({ userId: who?.userId, workflowId: args.workflow_id, inputs: args.inputs || {}, api: agentApiClient(req, who?.userId), budgetMs: advanceBudget(ctx.deadline) });
	},
	workflow_run_status(args, auth, req, ctx = {}) {
		const who = principal(auth, ctx);
		return workflowRunStatusTool({ userId: who?.userId, runId: args.run_id, api: agentApiClient(req, who?.userId), budgetMs: advanceBudget(ctx.deadline), advance: mayAdvance(who) });
	},
});
