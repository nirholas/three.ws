// POST /api/material-graph: build a Scene Studio material graph from a prompt.
//
//   GET  /api/material-graph   discovery doc (no account needed)
//   POST /api/material-graph   { prompt, base_graph? } -> { graph, provider, model, repaired }
//
// The Nodes tab's "Describe a material" box and the build_material_graph MCP
// tool both land here (the tool calls buildMaterialGraph directly). Grok first
// (xAI Responses API, strict json_schema built from the graph schema), the free
// LLM chain without a key; see api/_lib/material-graph-llm.js. Like
// api/material-studio.js, every call needs a three.ws account (an LLM call is
// spent on it) and is rate limited per account.

import { cors, json, error, method, wrap, readJson, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import { requireCreator } from './_lib/creator-account.js';
import { buildMaterialGraph, MaterialGraphError, MAX_PROMPT_CHARS } from './_lib/material-graph-llm.js';
import { migrateGraph, validateGraph } from '../src/scene-studio/tsl-graph-schema.js';

export const maxDuration = 120;

const ROUTE = '/api/material-graph';

const discovery = wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;
	return json(res, 200, {
		route: ROUTE,
		description:
			'Build a three.ws Scene Studio material graph (a TSL node graph that compiles to a three.js ' +
			'MeshStandardNodeMaterial) from a description. Works with Grok (xAI structured output) and falls ' +
			'back to the free LLM chain. Every answer passes the graph validator; an answer that fails twice ' +
			'is reported as 422, never replaced by a preset. Needs a three.ws account.',
		method: 'POST',
		body: `{ prompt: string (3 to ${MAX_PROMPT_CHARS} chars), base_graph?: graph to edit instead of starting fresh }`,
		returns: '{ graph, provider, model, repaired }',
		graph_format: 'https://three.ws/docs/scene-studio#nodes-tab-material-node-canvas',
		mcp_tool: 'build_material_graph',
		sign_in_url: 'https://three.ws/login',
	});
});

const post = wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;
	const who = await requireCreator(req, res, { action: 'build materials by prompt' });
	if (!who) return;
	const userId = who.user?.id || null;
	const rl = await limits.materialGraphBuild(userId ? `user:${userId}` : clientIp(req));
	if (!rl.success) return rateLimited(res, rl, 'Material building limit reached. Try again shortly.');

	const body = await readJson(req, 400_000);
	let baseGraph = null;
	if (body.base_graph != null) {
		baseGraph = migrateGraph(body.base_graph);
		const check = validateGraph(baseGraph, { requireOutput: false });
		if (!check.ok) return json(res, 400, { error: 'invalid_base_graph', message: `base_graph is not valid: ${check.errors[0].message}`, errors: check.errors });
		if (baseGraph.nodes.some((n) => n.kind === 'texture')) {
			return error(res, 400, 'unsupported_base_graph', 'Graphs with texture nodes cannot be edited by prompt yet: their images stay in your browser.');
		}
	}
	try {
		const out = await buildMaterialGraph({ prompt: body.prompt, baseGraph, userId });
		return json(res, 200, { ok: true, ...out });
	} catch (err) {
		if (err instanceof MaterialGraphError) {
			return json(res, err.status, { error: err.code, message: err.message, ...(err.errors ? { errors: err.errors } : {}) });
		}
		throw err;
	}
});

export default function handler(req, res) {
	if (req.method === 'GET') return discovery(req, res);
	return post(req, res);
}
