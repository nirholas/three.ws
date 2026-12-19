// Headless workflow runs: starting one, reading it, cancelling it, and the
// view every caller (HTTP and MCP) gets back.
//
// A run is a snapshot of a saved workflow's graph with the caller's inputs
// applied, checked by the page's own preflight (src/forge-workflows/graph.js)
// plus the few checks only the server needs, then stored in
// forge_workflow_runs. advance.js moves it forward while someone polls.

import { sql } from '../db.js';
import { preflight, blockingIssues, sanitizeParams, upstreamOf, outgoingEdges } from '../../../src/forge-workflows/graph.js';
import { NODE_TYPES } from '../../../src/forge-workflows/node-types.js';
import { toolUnavailable } from '../../../src/forge-tool-availability.js';
import { catalogForCaller, GROK_TOOL } from '../../../src/forge-workflows/image-nodes.js';
import { xaiKeyFor } from '../xai-access.js';
import { xaiImageConfigured } from '../xai-image.js';
import { MODLY_SERVER_MESSAGE, VIDEO_DEVICE_MESSAGE } from './server-executors.js';

export const RUN_STATUSES = Object.freeze(['queued', 'running', 'done', 'failed', 'cancelled']);
export const TERMINAL_RUN = new Set(['done', 'failed', 'cancelled']);
// Runs a person may have going at once. Each run works one step at a time, so
// this bounds how many of their GPU jobs a headless caller can hold open.
export const MAX_ACTIVE_RUNS = 3;
// A run nobody has polled for this long no longer counts against that cap.
const ACTIVE_WINDOW = '6 hours';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_URL = 2048;
const HTTPS_RE = /^https:\/\/\S+$/i;

export class RunError extends Error {
	constructor(status, code, message, extra = {}) {
		super(message);
		this.name = 'RunError';
		this.status = status;
		this.code = code;
		this.extra = extra;
	}
}

export function isRunId(id) {
	return typeof id === 'string' && UUID_RE.test(id);
}

export function nodeLabel(node) {
	return node?.params?.title?.trim?.() || NODE_TYPES[node?.type]?.label || 'Node';
}

// ── Inputs ──────────────────────────────────────────────────────────────────

// Which node types take a run input, and which fields.
const INPUT_FIELDS = Object.freeze({
	prompt: ['text'],
	image: ['image_urls'],
	loadMesh: ['glb_url'],
	forEach: ['text', 'image_urls'],
});

/** The input nodes of a workflow, as list_workflows describes them to an agent. */
export function describeInputs(graph) {
	return (graph?.nodes || [])
		.filter((n) => INPUT_FIELDS[n.type])
		.map((n) => {
			const p = n.params || {};
			const current =
				n.type === 'prompt' ? { text: p.text || '' }
				: n.type === 'image' ? { image_urls: (p.images || []).map((i) => i.url) }
				: n.type === 'loadMesh' ? { glb_url: p.url || '' }
				: p.mode === 'text' ? { text: p.prompts || '' }
				: { image_urls: (p.images || []).map((i) => i.url) };
			const accepts = n.type === 'forEach' ? (p.mode === 'text' ? ['text'] : ['image_urls']) : INPUT_FIELDS[n.type];
			return { node: n.id, type: n.type, label: nodeLabel(n), accepts, current };
		});
}

function imageUrls(v) {
	const list = typeof v === 'string' ? [v] : Array.isArray(v) ? v : null;
	if (!list) return null;
	return list.filter((u) => typeof u === 'string' && u.length <= MAX_URL && HTTPS_RE.test(u.trim())).map((u) => u.trim());
}

/**
 * Apply run inputs to a graph: { <node id>: { text | image_urls | glb_url } }.
 * Each input overrides that node's params and is rebuilt by sanitizeParams, so
 * an input can never carry more than the node's own form could.
 * @returns {{ workflow: object, issues: Array }}
 */
export function applyInputs(graph, inputs) {
	const issues = [];
	const workflow = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, params: { ...(n.params || {}) } })) };
	if (inputs == null) return { workflow, issues };
	if (typeof inputs !== 'object' || Array.isArray(inputs)) {
		return { workflow, issues: [{ key: 'inputs', level: 'error', message: 'inputs is an object keyed by node id, e.g. { "<node id>": { "text": "a brass lantern" } }.' }] };
	}
	for (const [nodeId, value] of Object.entries(inputs)) {
		const node = workflow.nodes.find((n) => n.id === nodeId);
		const push = (message) => issues.push({ key: `input:${nodeId}`, nodeId, level: 'error', message });
		if (!node) {
			push(`This workflow has no node "${String(nodeId).slice(0, 80)}". list_workflows (or GET /api/workflows?id=) names its input nodes.`);
			continue;
		}
		const fields = INPUT_FIELDS[node.type];
		const label = nodeLabel(node);
		if (!fields) {
			push(`${label} is not an input node. Inputs go to Text prompt, Image, Load 3D and For Each nodes.`);
			continue;
		}
		if (!value || typeof value !== 'object' || Array.isArray(value)) {
			push(`${label}: pass an object with ${fields.join(' or ')}.`);
			continue;
		}
		const p = node.params;
		if (node.type === 'prompt') {
			if (typeof value.text !== 'string') push(`${label}: pass { "text": "..." }.`);
			else p.text = value.text;
		} else if (node.type === 'image') {
			const urls = imageUrls(value.image_urls ?? value.image_url);
			if (!urls?.length) push(`${label}: pass { "image_urls": ["https://..."] } with a public https photo link.`);
			else p.images = [{ url: urls[0], name: 'photo' }];
		} else if (node.type === 'loadMesh') {
			const url = typeof value.glb_url === 'string' ? value.glb_url.trim() : '';
			if (!HTTPS_RE.test(url) || url.length > MAX_URL) push(`${label}: pass { "glb_url": "https://..." } with a public https link to a .glb.`);
			else p.url = url;
		} else if (node.type === 'forEach') {
			if (value.text !== undefined) {
				if (typeof value.text !== 'string') push(`${label}: text is one prompt per line.`);
				else Object.assign(p, { mode: 'text', prompts: value.text });
			} else {
				const urls = imageUrls(value.image_urls);
				if (!urls?.length) push(`${label}: pass { "text": "one prompt per line" } or { "image_urls": [...] }.`);
				else Object.assign(p, { mode: 'image', images: urls.map((url, i) => ({ url, name: `photo ${i + 1}` })) });
			}
		}
		node.params = sanitizeParams(NODE_TYPES[node.type], p);
	}
	return { workflow, issues };
}

// ── Preflight ───────────────────────────────────────────────────────────────

/**
 * The page's preflight, plus what only a headless run has to refuse: the
 * browser-only Modly engine, a Video step set to render on the device, and an
 * Export format the page converts in the browser but the server can only
 * convert through the remesh worker.
 */
export function serverPreflight(workflow, { catalog = null } = {}) {
	const modlyNodes = new Set(workflow.nodes.filter((n) => n.type === 'generate' && n.params?.engine === 'modly').map((n) => n.id));
	const issues = preflight(workflow, NODE_TYPES, { catalog, signedIn: true }).filter((i) => !(modlyNodes.has(i.nodeId) && i.key.includes(':v:')));
	for (const id of modlyNodes) {
		const node = workflow.nodes.find((n) => n.id === id);
		issues.push({ key: `${id}:server:modly`, nodeId: id, level: 'error', message: `${nodeLabel(node)}: ${MODLY_SERVER_MESSAGE}` });
	}
	for (const n of workflow.nodes) {
		if (n.type !== 'video' || n.params?.engine === 'grok') continue;
		issues.push({ key: `${n.id}:server:video`, nodeId: n.id, level: 'error', message: `${nodeLabel(n)}: ${VIDEO_DEVICE_MESSAGE}` });
	}
	const remeshDown = toolUnavailable(catalog?.tools, 'remesh');
	for (const n of workflow.nodes) {
		if (n.type !== 'export') continue;
		const format = n.params?.format || 'glb';
		if (format === 'glb') continue;
		const fromGameReady = format === 'fbx' && [...upstreamOf(workflow, n.id)].some((id) => workflow.nodes.find((x) => x.id === id)?.type === 'gameready');
		if (fromGameReady || !remeshDown) continue;
		issues.push({
			key: `${n.id}:server:convert`,
			nodeId: n.id,
			level: 'error',
			message: `${nodeLabel(n)}: converting to ${format.toUpperCase()} runs on the server's remesh worker, which is not available on three.ws right now. Set the format to GLB, or run this workflow on /forge/workflows, which converts in your browser.`,
		});
	}
	return issues;
}

/** The live catalog (engines, tool availability), read the way the page reads it. */
export async function fetchCatalog(api) {
	try {
		const { res, data } = await api.request('/api/forge?catalog=1', { timeoutMs: 8000 });
		return res.ok && data && typeof data === 'object' ? data : null;
	} catch {
		return null;
	}
}

// ── Store ───────────────────────────────────────────────────────────────────

/**
 * Start a run of a saved workflow. Throws RunError(422) with the issues when
 * preflight blocks it, in the same words the page shows.
 */
export async function createRun({ workflow, ownerId, inputs = {}, catalog = null }) {
	const { workflow: graph, issues: inputIssues } = applyInputs(workflow.graph, inputs);
	// Grok steps run on the owner's own saved xAI key, or the platform key for
	// internal accounts; preflight judges them for this owner, not the deployment.
	const usesGrok = graph.nodes.some((n) => NODE_TYPES[n.type]?.tool === GROK_TOOL);
	const seen = catalog && usesGrok ? catalogForCaller(catalog, Boolean(await xaiKeyFor(ownerId, { platformConfigured: xaiImageConfigured() }))) : catalog;
	const issues = [...inputIssues, ...serverPreflight(graph, { catalog: seen })];
	const blocking = blockingIssues(issues);
	if (blocking.length) {
		throw new RunError(422, 'preflight_failed', 'This workflow cannot run yet. Fix the issues listed, then run it again.', { issues: blocking.map(publicIssue) });
	}
	const [{ count }] = await sql`
		select count(*)::int as count from forge_workflow_runs
		where owner_id = ${ownerId} and status in ('queued', 'running')
		  and updated_at > now() - ${ACTIVE_WINDOW}::interval
	`;
	if (count >= MAX_ACTIVE_RUNS) {
		throw new RunError(429, 'too_many_runs', `You have ${count} workflow runs going. Wait for one to finish, or cancel one, then start this run.`);
	}
	const warnings = issues.filter((i) => i.level === 'warning').map(publicIssue);
	const state = { cache: {}, failed: {}, scratch: {}, steps: [], outputs: [], warnings, advances: 0 };
	const [row] = await sql`
		insert into forge_workflow_runs (workflow_id, owner_id, graph_snapshot, inputs, state, status)
		values (${workflow.id}, ${ownerId}, ${JSON.stringify(graph)}::jsonb, ${JSON.stringify(inputs || {})}::jsonb, ${JSON.stringify(state)}::jsonb, 'queued')
		returning *
	`;
	return row;
}

function publicIssue(i) {
	return { node: i.nodeId || null, message: i.message, level: i.level || 'error' };
}

/** A run its owner can see; null for anyone else, so another person's run reads as missing. */
export async function getRunRow(runId, ownerId) {
	if (!isRunId(runId) || !ownerId) return null;
	const [row] = await sql`select * from forge_workflow_runs where id = ${runId} and owner_id = ${ownerId}`;
	return row || null;
}

/** Cancel a run that has not finished. Jobs already on a GPU finish and are kept. */
export async function cancelRun(runId, ownerId) {
	if (!isRunId(runId) || !ownerId) return null;
	const [row] = await sql`
		update forge_workflow_runs set status = 'cancelled', finished_at = now(), updated_at = now()
		where id = ${runId} and owner_id = ${ownerId} and status in ('queued', 'running')
		returning *
	`;
	return row || (await getRunRow(runId, ownerId));
}

// ── View ────────────────────────────────────────────────────────────────────

/** What every caller gets back: status, each step, and every output link. */
export function runView(row, origin) {
	const state = row.state || {};
	const base = String(origin || '').replace(/\/$/, '');
	const steps = Array.isArray(state.steps) && state.steps.length ? state.steps : initialSteps(row.graph_snapshot);
	const terminal = TERMINAL_RUN.has(row.status);
	const view = {
		run_id: row.id,
		workflow_id: row.workflow_id,
		name: row.graph_snapshot?.name || 'Workflow',
		status: row.status,
		steps,
		outputs: state.outputs || [],
		created_at: row.created_at,
		updated_at: row.updated_at,
		finished_at: row.finished_at || null,
		poll_url: `${base}/api/workflows/runs/${row.id}`,
	};
	if (state.warnings?.length) view.warnings = state.warnings;
	if (!terminal) {
		view.cancel_url = `${base}/api/workflows/runs/${row.id}/cancel`;
		view.next_poll_seconds = state.next_poll_seconds || 5;
	}
	return view;
}

/** Steps before the first advance: every node pending, in canvas order. */
function initialSteps(graph) {
	return (graph?.nodes || []).map((n) => ({ node: n.id, type: n.type, label: nodeLabel(n), iter: null, state: 'pending', progress: null, message: null, outputs: null }));
}

/** Nodes whose results are the run's outputs: output nodes and the ends of chains. */
export function isOutputNode(graph, node) {
	return NODE_TYPES[node.type]?.category === 'output' || outgoingEdges(graph, node.id).length === 0;
}
