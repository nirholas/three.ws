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
import { GROK_DEFAULT_MODEL, XAI_API_BASE } from './chat-models.js';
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
// One time budget per request. Production sits behind a Cloudflare Tunnel,
// which drops a response that takes over 100 s (HTTP 524), and grok-4.7 at low
// effort answered in 5 to 65 s over 48 eval prompts (median about 25 s). The
// first Grok answer may use 70 s, which leaves the free chain room to answer
// if Grok fails; a repair round or a chain call only starts with enough left.
const REQUEST_BUDGET_MS = 90_000;
const GROK_FIRST_ROUND_MS = 70_000;
const GROK_REPAIR_MIN_MS = 20_000;
const CHAIN_TIMEOUT_MS = 45_000;
const CHAIN_MIN_MS = 8_000;
const MAX_OUTPUT_TOKENS = 8_000;
export const SCHEMA_NAME = 'tsl_material_graph';
export const MAX_PROMPT_CHARS = 600;

// The flagship at low reasoning effort. Chosen from a 24-prompt eval rendered
// side by side (scripts/material-graph-eval.mjs, docs/ops/grok-internal-testing.md,
// 2026-12-19): it was valid on the first answer every time and drew the most
// convincing materials (brick mortar, emissive seams, veins, iridescence) at
// about $0.02 a graph. grok-4.3 was cheaper but flatter; with no reasoning it
// failed 3 in 24; grok-4.7 at its default effort took two to five minutes.
export const MATERIAL_GRAPH_GROK_MODEL = GROK_DEFAULT_MODEL;
export const MATERIAL_GRAPH_REASONING_EFFORT = 'low';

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

// Pattern recipes in the node vocabulary above. Without them every model
// tested (scripts/material-graph-eval.mjs, 2026-12-19) drew blobs for marble
// veins, skipped wood rings and brick mortar, and let pulsing glows fade to
// black. Each line names only kinds and params that exist.
const RECIPES = [
	'Recipes (the object is about 1 unit across; positionLocal is the best pattern coordinate):',
	'- Build a 0..1 mask, then mix(colourA, colourB, mask) for colorNode and mix two floats with the same mask for roughnessNode, so the pattern shows in both.',
	'- Thin veins or cracks (marble, dry mud, lava): noise of positionLocal (scale 2..4) times 3..6, add channel x of positionLocal times 4, sin, abs, smoothstep edge0 0 edge1 0.06..0.12, oneMinus: 1 on the line, 0 elsewhere.',
	'- Stripes: channel y of positionLocal times the count (4..20), add time times a speed to scroll, fract, then smoothstep 0.45..0.55 (or step 0.5) for hard bands.',
	'- Grid lines and panel seams: fract of a coordinate times the count (4..10), smoothstep 0..0.04 then oneMinus gives one set of lines; do it for x and y and join them with max.',
	'- Checkerboard: step 0.5 of fract(channel x times n) and of fract(channel y times n), then abs(sub(a, b)).',
	'- Bricks: rows = fract(y times 6); offset every other row by adding step 0.5 of fract(y times 3) times 0.5 to x times 3 before its fract; mortar = max of the two oneMinus(smoothstep 0..0.06) line masks.',
	'- Wood (oak, pine, planks) is rings and grain, never veins: mul positionLocal by vec3(1, 0, 1), length, times 8..20, add noise of positionLocal (scale 2) times 2, sin, times 0.5, add 0.5; mix a light and a dark brown by it, and add fine noise at scale 40..80 for grain.',
	'- Speckles or flakes: step 0.7..0.85 of noise at scale 20..60 gives sparse spots.',
	'- Snow, moss or dust on top: channel y of normalWorld, smoothstep 0.2..0.7, as the mix t.',
	'- Pulse: sin(time times speed) times 0.4 add 0.6, so a glow never goes fully dark; put glow in emissiveNode and keep the base colour dark where it glows.',
	'- Rim or iridescence: view = sub(cameraPosition, positionWorld), div it by its length, dot with normalWorld, abs, oneMinus gives fresnel 0 facing the camera and 1 at the edges; mix colours by it or by fract(fresnel times 2 add time times 0.2).',
	'- Glass or water: opacityNode 0.2..0.6 and roughness 0.02..0.2. Metals: metalness 1 and the tint in colorNode. Everything else: metalness 0.',
	'- Noise scale 1..4 is broad variation, 20..80 fine grain. Keep colours in a believable range: real white and black surfaces sit around 0.8 and 0.04.',
];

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
		...RECIPES,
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
		reasoning: { effort: MATERIAL_GRAPH_REASONING_EFFORT },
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

async function grokRound({ key, request, fetchImpl, recordUsage, accountId = null, timeoutMs }) {
	let res;
	try {
		res = await fetchImpl(
			XAI_RESPONSES_URL,
			{
				method: 'POST',
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify(request),
			},
			{ name: XAI_BREAKER, timeoutMs, attempts: 1, okWhen: () => true },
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

async function viaGrok({ prompt, baseGraph, key, fetchImpl, recordUsage, accountId = null, left }) {
	const text = await grokRound({ key, request: buildGrokRequest({ prompt, baseGraph }), fetchImpl, recordUsage, accountId, timeoutMs: Math.min(GROK_FIRST_ROUND_MS, left()) });
	let checked = checkModelGraph(extractJson(text));
	if (checked.graph) return { graph: checked.graph, repaired: false };
	if (left() < GROK_REPAIR_MIN_MS) return { errors: checked.errors };
	const repairText = await grokRound({ key, request: buildGrokRequest({ prompt, baseGraph, repair: { previousText: text, errors: checked.errors } }), fetchImpl, recordUsage, accountId, timeoutMs: left() });
	checked = checkModelGraph(extractJson(repairText));
	return checked.graph ? { graph: checked.graph, repaired: true } : { errors: checked.errors };
}

// ── Free chain lane ─────────────────────────────────────────────────────

async function viaChain({ prompt, baseGraph, complete, userId, left }) {
	const system = systemPrompt({ includeSchema: true });
	const accept = (t) => extractJson(t) !== null;
	const call = (user) => complete({ system, user, maxTokens: 4_000, timeoutMs: Math.min(CHAIN_TIMEOUT_MS, left()), accept, track: { userId, tool: 'material-graph' } });
	if (left() < CHAIN_MIN_MS) throw new Error('no time left for the free chain');
	const first = await call(userPrompt(prompt, baseGraph));
	let checked = checkModelGraph(extractJson(first.text));
	if (checked.graph) return { graph: checked.graph, repaired: false, provider: first.provider, model: first.model };
	if (left() < CHAIN_MIN_MS) return { errors: checked.errors, provider: first.provider, model: first.model };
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
export async function buildMaterialGraph({ prompt, baseGraph = null, userId = null, env = platformEnv, fetchImpl = fetchUpstream, complete = llmComplete, recordUsage = recordXaiUsage, loadUserKey = loadOwnerGrokKey, hostAllowed = hostXaiAllowed, now = Date.now }) {
	const deadline = now() + REQUEST_BUDGET_MS;
	const left = () => deadline - now();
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
			const out = await viaGrok({ prompt: text, baseGraph, key, fetchImpl, recordUsage: userKey ? () => {} : recordUsage, accountId: userId, left });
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
		out = await viaChain({ prompt: text, baseGraph, complete, userId, left });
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
