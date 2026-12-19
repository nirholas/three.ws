// build_material_graph: a Scene Studio material graph from a description (MCP tool).
//
// Same core as POST /api/material-graph and the Nodes tab's "Describe a
// material" box (api/_lib/material-graph-llm.js): works with Grok through the
// xAI Responses API with strict structured output when the platform key is
// set, otherwise the free LLM chain; every graph passes the validator or the
// call fails with the validation errors, never a preset in its place. The
// graph is the document the Nodes tab loads (Library > Paste JSON) and
// compiles to a three.js MeshStandardNodeMaterial.

import { limits } from '../../_lib/rate-limit.js';
import { buildMaterialGraph, MaterialGraphError, MAX_PROMPT_CHARS } from '../../_lib/material-graph-llm.js';
import { NODE_KINDS, OUTPUT_SLOTS, migrateGraph, validateGraph } from '../../../src/scene-studio/tsl-graph-schema.js';
import { rateLimitError } from '../agent-errors.js';

function toolError(message, code, errors) {
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: { error: true, code, message, ...(errors ? { errors } : {}) },
		isError: true,
	};
}

/** One readable line per wired output: "Base color <- mix (base)". */
function summary(graph) {
	const byId = new Map(graph.nodes.map((n) => [n.id, n]));
	const outs = OUTPUT_SLOTS.filter((s) => graph.outputs[s.key]).map((s) => {
		const n = byId.get(graph.outputs[s.key]);
		return `${s.label} <- ${NODE_KINDS[n.kind].label} (${n.id})`;
	});
	return outs.join('; ');
}

export function createBuildMaterialGraphHandler({ build = buildMaterialGraph, limit = limits.materialGraphBuild } = {}) {
	return async function handler(args, auth) {
		const rl = await limit(auth?.userId || auth?.rateKey || 'anon');
		if (!rl.success) throw rateLimitError((rl.reset - Date.now()) / 1000);
		let baseGraph = null;
		if (args.base_graph) {
			baseGraph = migrateGraph(args.base_graph);
			const check = validateGraph(baseGraph, { requireOutput: false });
			if (!check.ok) return toolError(`base_graph is not valid: ${check.errors[0].message}`, 'invalid_base_graph', check.errors);
		}
		let out;
		try {
			out = await build({ prompt: args.prompt, baseGraph, userId: auth?.userId || null });
		} catch (err) {
			if (err instanceof MaterialGraphError) return toolError(err.message, err.code, err.errors);
			throw err;
		}
		const lane = out.provider === 'xai' ? `Grok (${out.model})` : `${out.provider} (${out.model})`;
		const text = [
			`Built a ${out.graph.nodes.length}-node material graph with ${lane}${out.repaired ? ', fixed after one validation round' : ''}.`,
			`Outputs: ${summary(out.graph)}.`,
			'To use it: open https://three.ws/scene, select an object, open the Nodes tab, Library > Paste JSON, paste the graph, then Apply to selected object.',
			JSON.stringify(out.graph),
		].join('\n');
		return {
			content: [{ type: 'text', text }],
			structuredContent: { graph: out.graph, provider: out.provider, model: out.model, repaired: out.repaired, editor_url: 'https://three.ws/scene' },
		};
	};
}

export const toolDefs = [
	{
		name: 'build_material_graph',
		title: 'Build a real-time material node graph from a description',
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		description:
			'Use this to design a procedural, real-time PBR material as a node graph from words ("rusty iron with orange flakes", ' +
			'"glowing cyan stripes scrolling upward"). Returns a three.ws Scene Studio material graph: typed nodes (noise, ' +
			'triplanar noise, math, colours, UV, time, world position) wired into base color, emissive, roughness, metalness ' +
			'and opacity. It compiles to a three.js MeshStandardNodeMaterial (TSL) and animates where it uses time. Every graph ' +
			'is checked for types, loops and ranges before it is returned. Pass base_graph to change an existing graph instead of ' +
			'starting fresh. Works with Grok (xAI structured output) and falls back to a free model. To get glTF PBR factors ' +
			'for a mesh instead, call generate_material. Rate limited per caller. Docs: https://three.ws/docs/scene-studio',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['prompt'],
			properties: {
				prompt: { type: 'string', minLength: 3, maxLength: MAX_PROMPT_CHARS, description: 'The material to build, in plain words.' },
				base_graph: { type: 'object', description: 'A graph a previous call returned, to edit instead of starting fresh.' },
			},
		},
		handler: createBuildMaterialGraphHandler(),
	},
];

export default { toolDefs };
