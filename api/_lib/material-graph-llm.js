// Materials by prompt: a language model builds a Scene Studio material graph
// (the TSL node graph the Nodes tab compiles) from a sentence.
//
// Grok first: the caller's own saved Grok key (BYOK, /api/user/provider-keys)
// when they have one, else the platform's xAI key where the server holds one.
// The request goes to the xAI Responses API with strict structured output: `text.format` is a json_schema
// generated from the graph schema itself (toJsonSchema in
// src/scene-studio/tsl-graph-schema.js), so Grok can only answer with
// well-formed nodes, one alternative per node kind. Same request shape as the
// X search rung in api/_lib/x-search.js. Without a key (or when xAI refuses or
// fails), the free LLM chain answers instead, with the schema in the prompt and
// the JSON extracted from the reply.
//
// Either way the result is checked with validateGraph. A graph that fails gets
// one repair round that sends the validation errors back to the same lane; if
// it still fails, the caller gets an honest 422 with the errors. A canned
// preset is never passed off as a generated graph.

import { loadOwnerGrokKey } from './agent-grok-key.js';
import { hostXaiAllowed } from './xai-access.js';
import { GROK_BUDGET_MODEL, XAI_API_BASE } from './chat-models.js';
import { env as platformEnv } from './env.js';
import { llmComplete } from './llm.js';
import { fetchUpstream } from './upstream-fetch.js';
import { recordXaiUsage } from './xai-usage.js';
import {
	GRAPH_VERSION, LIMITS, NODE_KINDS, OUTPUT_SLOTS, llmKinds, migrateGraph, toJsonSchema, typeLabel, validateGraph,
} from '../../src/scene-studio/tsl-graph-schema.js';
import { PRESETS } from '../../src/scene-studio/tsl-presets.js';

export const XAI_RESPONSES_URL = `${XAI_API_BASE}/responses`;
const XAI_BREAKER = 'xai:material-graph';
const XAI_TIMEOUT_MS = 60_000;
const CHAIN_TIMEOUT_MS = 45_000;
const MAX_OUTPUT_TOKENS = 8_000;
export const SCHEMA_NAME = 'tsl_material_graph';
export const MAX_PROMPT_CHARS = 600;

// The budget Grok: strict json_schema output carries the structure, so the
// graph does not need the flagship's extra reasoning at three times the price.
export const MATERIAL_GRAPH_GROK_MODEL = GROK_BUDGET_MODEL;

export class MaterialGraphError extends Error {
	constructor(message, { status = 502, code = 'material_graph_failed', errors = null } = {}) {
		super(message);
		this.name = 'MaterialGraphError';
		this.status = status;
		this.code = code;
		this.errors = errors;
	}
}

// ── Prompt ──────────────────────────────────────────────────────────────

function kindLine(kind) {
	const def = NODE_KINDS[kind];
	const ins = def.inputs.map((p) => `${p.key}:${p.types.map(typeLabel).join('|')}${p.optional ? '?' : ''}`).join(', ');
	const params = def.params.map((p) => (p.type === 'number' ? `${p.key} ${p.min}..${p.max}` : p.type === 'enum' ? `${p.key} one of ${p.options.join('/')}` : `${p.key} hex colour`)).join(', ');
	const out = ['float', 'vec2', 'vec3', 'color', 'texture'].includes(def.output) ? typeLabel(def.output) : 'same type as its inputs';
	return `- ${kind}: ${def.summary} inputs [${ins}] params [${params}] -> ${out}`;
}

function exampleGraph() {
	const preset = PRESETS.find((p) => p.key === 'brushed-metal');
	return JSON.stringify({ nodes: preset.graph.nodes, outputs: preset.graph.outputs });
}

/** System prompt shared by both lanes. Exported for the tests. */
export function systemPrompt({ includeSchema = false } = {}) {
	const lines = [
		'You design real-time PBR materials as node graphs for three.ws Scene Studio. The graph compiles to a three.js MeshStandardNodeMaterial with TSL.',
		'Answer with ONE JSON object only: {"nodes":[...],"outputs":{...}}. No prose, no markdown fences.',
		'Each node is {"id","kind","inputs","params"}. "id" is short camelCase, unique, letters/digits/_/- only. "inputs" maps each input name to the id of the node wired in (null only for inputs marked ?). "params" holds every param of that kind, inside its range.',
		`"outputs" maps each of ${OUTPUT_SLOTS.map((s) => `${s.key} (${s.types.map(typeLabel).join('|')})`).join(', ')} to a node id or null. Wire at least colorNode; set roughnessNode and metalnessNode for a believable surface.`,
		'Types: a number broadcasts against any vector; vector2 and vector3/colour cannot meet in one math node. Noise outputs 0..1. Use time for animation, uv or position for patterns, triplanarNoise for surfaces without good UVs.',
		`At most ${LIMITS.maxNodes} nodes; 6 to 20 is typical. No loops.`,
		'Node kinds:',
		...llmKinds().map(kindLine),
		`Example (brushed metal): ${exampleGraph()}`,
	];
	if (includeSchema) lines.push(`JSON Schema the answer must satisfy: ${JSON.stringify(toJsonSchema())}`);
	return lines.join('\n');
}

function userPrompt(prompt, baseGraph) {
	if (!baseGraph) return `Build a material: ${prompt}`;
	const base = { nodes: baseGraph.nodes.map(({ id, kind, inputs, params }) => ({ id, kind, inputs, params })), outputs: baseGraph.outputs };
	return `Here is the current graph:\n${JSON.stringify(base)}\nChange it as asked and return the whole updated graph: ${prompt}`;
}

function repairPrompt(previousText, errors) {
	const list = errors.slice(0, 20).map((e) => `- ${e.message}`).join('\n');
	return `Your previous graph:\n${String(previousText).slice(0, 12_000)}\nIt fails these checks:\n${list}\nReturn the whole corrected graph as one JSON object.`;
}

// ── Parsing and checking ────────────────────────────────────────────────

/** The first JSON object in a model reply (fences and prose around it allowed), or null. */
export function extractJson(text) {
	if (typeof text !== 'string') return null;
	const s = text.replace(/```(?:json)?/gi, '');
	const start = s.indexOf('{');
	const end = s.lastIndexOf('}');
	if (start < 0 || end <= start) return null;
	try {
		const value = JSON.parse(s.slice(start, end + 1));
		return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}

/** Model output to a checked graph: { graph, errors }. */
export function checkModelGraph(raw) {
	if (!raw || !Array.isArray(raw.nodes)) {
		return { graph: null, errors: [{ code: 'bad_shape', message: 'The answer must be a JSON object with a "nodes" array and an "outputs" object.' }] };
	}
	const firstPass = validateGraph({ version: GRAPH_VERSION, nodes: raw.nodes, outputs: raw.outputs || {} });
	const graph = migrateGraph({ nodes: raw.nodes, outputs: raw.outputs });
	const res = validateGraph(graph);
	// Report what the model actually wrote (a dangling id, an unknown param),
	// not what the migration quietly tidied, so the repair round can fix it.
	const errors = res.ok ? [] : firstPass.ok ? res.errors : firstPass.errors;
	// Kinds left out of the model's schema (a texture names an image URL the
	// browser would fetch) are refused even when the graph is otherwise valid.
	const allowed = new Set(llmKinds());
	for (const node of graph.nodes) {
		if (NODE_KINDS[node.kind] && !allowed.has(node.kind)) {
			errors.push({ code: 'not_allowed_kind', message: `Node "${node.id}" is a ${NODE_KINDS[node.kind].label} node, which only a person can add in the editor. Use the procedural nodes instead.`, nodeId: node.id });
		}
	}
	return { graph: errors.length ? null : graph, errors };
}

/**
 * A caller's base_graph, migrated and checked before any model sees it.
 * Throws a 400 MaterialGraphError for an invalid graph, or one with texture
 * nodes (their images can be megabytes of data URL, and a model could not
 * return them anyway). Shared by POST /api/material-graph and the MCP tool.
 */
export function checkBaseGraph(raw) {
	const graph = migrateGraph(raw);
	const check = validateGraph(graph, { requireOutput: false });
	if (!check.ok) throw new MaterialGraphError(`base_graph is not valid: ${check.errors[0].message}`, { status: 400, code: 'invalid_base_graph', errors: check.errors });
	if (graph.nodes.some((n) => n.kind === 'texture')) {
		throw new MaterialGraphError('Graphs with texture nodes cannot be edited by prompt yet: their images stay in your browser.', { status: 400, code: 'unsupported_base_graph' });
	}
	return graph;
}

/** The output_text of a Responses API reply, or null. */
export function responsesText(body) {
	for (const item of body?.output || []) {
		if (item?.type !== 'message') continue;
		for (const part of item.content || []) {
			if (part?.type === 'output_text' && typeof part.text === 'string') return part.text;
		}
	}
	return null;
}

// ── Grok lane (xAI Responses API, strict structured output) ─────────────

/** The xAI Responses API request body. Pure; exported for the tests and the live proof. */
export function buildGrokRequest({ prompt, baseGraph = null, repair = null }) {
	const input = [
		{ role: 'system', content: systemPrompt() },
		{ role: 'user', content: userPrompt(prompt, baseGraph) },
	];
	if (repair) {
		input.push({ role: 'assistant', content: repair.previousText });
		input.push({ role: 'user', content: repairPrompt(repair.previousText, repair.errors) });
	}
	return {
		model: MATERIAL_GRAPH_GROK_MODEL,
		store: false,
		max_output_tokens: MAX_OUTPUT_TOKENS,
		input,
		text: { format: { type: 'json_schema', name: SCHEMA_NAME, schema: toJsonSchema(), strict: true } },
	};
}

class GrokLaneError extends Error {
	constructor(reason, message) {
		super(message);
		this.reason = reason;
	}
}

async function grokRound({ key, request, fetchImpl, recordUsage, accountId = null }) {
	let res;
	try {
		res = await fetchImpl(
			XAI_RESPONSES_URL,
			{
				method: 'POST',
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify(request),
			},
			{ name: XAI_BREAKER, timeoutMs: XAI_TIMEOUT_MS, attempts: 1, okWhen: () => true },
		);
	} catch (err) {
		throw new GrokLaneError('network', `xAI could not be reached: ${err?.message || err}`);
	}
	if (res.status === 401 || res.status === 403) throw new GrokLaneError('auth_failed', `xAI rejected the API key (HTTP ${res.status})`);
	if (res.status === 429) throw new GrokLaneError('rate_limited', 'xAI rate limit reached');
	if (!res.ok) {
		// A key xAI does not know comes back as 400 invalid-argument, not 401
		// (live answer recorded 2026-12-19, quoted in docs/scene-studio.md).
		const detail = await res.text().catch(() => '');
		if (res.status === 400 && /api key/i.test(detail)) throw new GrokLaneError('auth_failed', 'xAI rejected the API key (HTTP 400)');
		throw new GrokLaneError('upstream_error', `xAI returned HTTP ${res.status}`);
	}
	let body;
	try {
		body = await res.json();
	} catch {
		throw new GrokLaneError('bad_body', 'xAI answered with a body that is not JSON');
	}
	recordUsage({ lane: 'other', model: request.model, response: body, accountId, meta: { tool: 'material_graph' } });
	if (body?.status && body.status !== 'completed') throw new GrokLaneError('incomplete', `xAI answered with status "${body.status}"`);
	const text = responsesText(body);
	if (!text) throw new GrokLaneError('empty', 'xAI answered with no output text');
	return text;
}

async function viaGrok({ prompt, baseGraph, key, fetchImpl, recordUsage, accountId = null }) {
	const text = await grokRound({ key, request: buildGrokRequest({ prompt, baseGraph }), fetchImpl, recordUsage, accountId });
	let checked = checkModelGraph(extractJson(text));
	if (checked.graph) return { graph: checked.graph, repaired: false };
	const repairText = await grokRound({ key, request: buildGrokRequest({ prompt, baseGraph, repair: { previousText: text, errors: checked.errors } }), fetchImpl, recordUsage, accountId });
	checked = checkModelGraph(extractJson(repairText));
	return checked.graph ? { graph: checked.graph, repaired: true } : { errors: checked.errors };
}

// ── Free chain lane ─────────────────────────────────────────────────────

async function viaChain({ prompt, baseGraph, complete, userId }) {
	const system = systemPrompt({ includeSchema: true });
	const accept = (t) => extractJson(t) !== null;
	const call = (user) => complete({ system, user, maxTokens: 4_000, timeoutMs: CHAIN_TIMEOUT_MS, accept, track: { userId, tool: 'material-graph' } });
	const first = await call(userPrompt(prompt, baseGraph));
	let checked = checkModelGraph(extractJson(first.text));
	if (checked.graph) return { graph: checked.graph, repaired: false, provider: first.provider, model: first.model };
	const second = await call(`${userPrompt(prompt, baseGraph)}\n\n${repairPrompt(first.text, checked.errors)}`);
	checked = checkModelGraph(extractJson(second.text));
	if (checked.graph) return { graph: checked.graph, repaired: true, provider: second.provider, model: second.model };
	return { errors: checked.errors, provider: second.provider, model: second.model };
}

// ── Entry point ─────────────────────────────────────────────────────────

/**
 * Build a material graph from a prompt.
 * @param {object} o
 * @param {string} o.prompt
 * @param {object|null} [o.baseGraph] a migrated, valid graph to edit instead of starting fresh
 * @param {string|null} [o.userId] for spend attribution
 * @param {{GROK_API_KEY?: string}} [o.env]
 * @param {Function} [o.fetchImpl] fetchUpstream-compatible
 * @param {Function} [o.complete] llmComplete-compatible
 * @param {Function} [o.recordUsage]
 * @param {(userId: string) => Promise<string|null>} [o.loadUserKey] the caller's own saved Grok key (BYOK)
 * @param {(userId: string|null) => Promise<boolean>} [o.hostAllowed] may this caller spend the platform key
 * @returns {Promise<{ graph: object, provider: string, model: string, repaired: boolean, key_source?: 'user'|'platform', grok_fallback?: string }>}
 */
export async function buildMaterialGraph({ prompt, baseGraph = null, userId = null, env = platformEnv, fetchImpl = fetchUpstream, complete = llmComplete, recordUsage = recordXaiUsage, loadUserKey = loadOwnerGrokKey, hostAllowed = hostXaiAllowed }) {
	const text = typeof prompt === 'string' ? prompt.trim() : '';
	if (text.length < 3) throw new MaterialGraphError('Describe the material in a few words, for example "rusty iron with orange flakes".', { status: 400, code: 'missing_prompt' });
	if (text.length > MAX_PROMPT_CHARS) throw new MaterialGraphError(`Keep the description under ${MAX_PROMPT_CHARS} characters.`, { status: 400, code: 'prompt_too_long' });

	let grokFallback = null;
	// The caller's own Grok key (saved at /api/user/provider-keys) comes first
	// and serves only them; it is their spend, so it is not booked as ours. The
	// platform key is the next rung, for internal accounts only while Grok is
	// in internal testing (api/_lib/xai-access.js); everyone else gets the free chain.
	const userKey = userId ? await loadUserKey(userId).catch(() => null) : null;
	const platformKey = !userKey && env.GROK_API_KEY && (await hostAllowed(userId).catch(() => false)) ? env.GROK_API_KEY : null;
	const key = userKey || platformKey;
	const keySource = userKey ? 'user' : 'platform';
	if (key) {
		try {
			const out = await viaGrok({ prompt: text, baseGraph, key, fetchImpl, recordUsage: userKey ? () => {} : recordUsage, accountId: userId });
			if (out.graph) return { graph: out.graph, provider: 'xai', model: MATERIAL_GRAPH_GROK_MODEL, repaired: out.repaired, key_source: keySource };
			throw new MaterialGraphError('Grok answered twice, but neither graph passed the checks. Try a more concrete description.', { status: 422, code: 'invalid_graph', errors: out.errors });
		} catch (err) {
			if (!(err instanceof GrokLaneError)) throw err;
			// xAI could not answer (key refused, rate limit, outage): the free
			// chain still can. The response says which lane answered and why.
			grokFallback = err.reason;
			console.warn(`[material-graph] Grok lane unavailable (${err.message}); using the free chain`);
		}
	}

	let out;
	try {
		out = await viaChain({ prompt: text, baseGraph, complete, userId });
	} catch (err) {
		if (err?.code === 'daily_spend_cap_exceeded') throw new MaterialGraphError(err.message, { status: 429, code: err.code });
		throw new MaterialGraphError('No language model could answer right now. Try again in a minute, or start from a preset.', { status: 503, code: 'llm_unavailable' });
	}
	if (!out.graph) {
		throw new MaterialGraphError('The model answered twice, but neither graph passed the checks. Try a more concrete description.', { status: 422, code: 'invalid_graph', errors: out.errors });
	}
	const result = { graph: out.graph, provider: out.provider, model: out.model, repaired: out.repaired };
	if (grokFallback) {
		result.grok_fallback = grokFallback;
		// Whose key failed: a user's own key being refused is theirs to fix.
		result.grok_fallback_key = keySource;
	}
	return result;
}
