// Per-tool x402 discovery for the hosted 3D Studio MCP (/api/mcp-3d).
//
// An unpaid tools/call of one priced tool gets a 402 whose `bazaar` extension
// describes THAT tool as an MCP resource ({ type: 'mcp', toolName,
// inputSchema, ... }), not the endpoint-level JSON-RPC description. Bazaar
// facilitators key MCP catalog rows on (resource, toolName), and CDP catalogs a
// resource from the extensions a payer echoes back when it settles, so this is
// what lets a paid text_to_3d call land in the catalog as text_to_3d. The GET
// challenge, batches and unknown names keep the endpoint-level entry
// (discovery.js STUDIO_CHALLENGE).
//
// Single source: each entry's inputSchema is the tool's own schema from the
// catalog, cloned so nothing downstream can mutate the schema Ajv compiled.
// Examples are static, never the caller's arguments: a 402 can be echoed into
// a public catalog, and a caller's prompt must never reach it.

import { GROK_DEFAULT_MODEL } from '../_lib/chat-models.js';
import { declareMcpDiscovery } from '../_lib/x402/bazaar-helpers.js';
import { TOOL_CATALOG } from './catalog.js';
import { studioX402Amount } from './pricing.js';
import { STUDIO_CHALLENGE } from './discovery.js';
import { STUDIO_TOOL_EXAMPLES } from './wallet-mcp-listing.js';

// Results mirror the structuredContent each handler returns
// (api/_mcp3d/tools/studio.js, api/_mcp/tools/animations.js): the generation
// and mesh tools start an async job and answer with its job_id; pose_model and
// apply_animation answer in the same call. Example arguments live with the
// listing (wallet-mcp-listing.js) so the discovery checker can post them
// without loading the tool catalog.
const SAMPLE_GLB = STUDIO_TOOL_EXAMPLES.auto_rig_model.glb_url;
const MATERIAL_GRAPH_EXAMPLE = {
	graph: {
		version: 2,
		nodes: [
			{ id: 'rust', kind: 'triplanarNoise', inputs: {}, params: { scale: 3, sharpness: 4 } },
			{ id: 'iron', kind: 'color', inputs: {}, params: { hex: '#4a4a4f' } },
			{ id: 'flakes', kind: 'color', inputs: {}, params: { hex: '#b5541c' } },
			{ id: 'surface', kind: 'mix', inputs: { a: 'iron', b: 'flakes', t: 'rust' }, params: {} },
			{ id: 'rough', kind: 'float', inputs: {}, params: { value: 0.8 } },
		],
		outputs: { colorNode: 'surface', emissiveNode: null, roughnessNode: 'rough', metalnessNode: null, opacityNode: null },
	},
	provider: 'xai',
	model: GROK_DEFAULT_MODEL,
	repaired: false,
	editor_url: 'https://three.ws/scene',
};

export { STUDIO_TOOL_EXAMPLES };

const queued = (extra) => ({ job_id: 'pred_7k2m9q4x1c', status: 'queued', ...extra, eta_seconds: 60 });

export const STUDIO_RESULT_EXAMPLES = Object.freeze({
	text_to_3d: queued({ prompt: 'a brass steampunk owl, full body', tier: 'draft' }),
	image_to_3d: queued({ tier: 'standard' }),
	auto_rig_model: queued({ source_glb_url: SAMPLE_GLB }),
	apply_animation: {
		ok: true,
		animation: 'walk',
		bones_matched: 22,
		bones_total: 22,
		coverage: 1,
		format: 'clip',
	},
	pose_model: {
		seed: '4ae1977023a2568b',
		preset_id: 'wave',
		preset_label: 'Wave hello',
		group: 'Standing',
		preview_url: 'https://three.ws/pose?seed=4ae1977023a2568b&preset=wave',
	},
	retexture_model: queued({ source_mesh_url: SAMPLE_GLB, prompt: 'weathered bronze with green patina' }),
	remesh_model: queued({ source_mesh_url: SAMPLE_GLB, operation: 'simplify' }),
	stylize_model: queued({ source_mesh_url: SAMPLE_GLB, style: 'voxel' }),
	segment_model: queued({ source_mesh_url: SAMPLE_GLB, method: 'auto' }),
	regenerate_region: {
		job_id: 'region_7k2m9q4x1c',
		status: 'queued',
		stage: 'reference',
		source_mesh_url: SAMPLE_GLB,
		instruction: 'a curved wooden grip',
		region: { kind: 'part', part_name: 'handle', faces: 1840 },
		poll_after: 2,
	},
	build_material_graph: MATERIAL_GRAPH_EXAMPLE,
});

// The JSON-RPC envelope a tools/call answers with, so the example is exactly
// what the paid response body looks like.
function resultEnvelope(structuredContent) {
	return {
		jsonrpc: '2.0',
		id: 1,
		result: {
			content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
			structuredContent,
		},
	};
}

function isPriced(name) {
	return studioX402Amount(name, STUDIO_TOOL_EXAMPLES[name] || {}) !== null;
}

// One MCP entry per priced catalog tool, built once at module load. Tools
// outside the listing still get their own row (the /.well-known/x402 catalog
// advertises every priced tool the same way); they carry no example.
const TOOL_BAZAAR = new Map(
	TOOL_CATALOG.filter((tool) => tool.inputSchema && isPriced(tool.name)).map((tool) => {
		const example = STUDIO_TOOL_EXAMPLES[tool.name];
		const result = STUDIO_RESULT_EXAMPLES[tool.name];
		return [
			tool.name,
			declareMcpDiscovery({
				toolName: tool.name,
				description: tool.description,
				transport: 'streamable-http',
				inputSchema: structuredClone(tool.inputSchema),
				...(example ? { example } : {}),
				...(result ? { output: { example: resultEnvelope(result) } } : {}),
			}),
		];
	}),
);

export function studioToolBazaar(toolName) {
	return TOOL_BAZAAR.get(toolName) || null;
}

// The 402 challenge for a request body: the per-tool MCP entry when the body is
// exactly one tools/call of a priced tool, otherwise the endpoint-level one.
export function studioChallengeFor(body) {
	const calls = (Array.isArray(body) ? body : [body]).filter((m) => m?.method === 'tools/call');
	if (calls.length !== 1) return STUDIO_CHALLENGE;
	const name = calls[0]?.params?.name;
	const bazaar = typeof name === 'string' ? studioToolBazaar(name) : null;
	return bazaar ? { ...STUDIO_CHALLENGE, bazaar } : STUDIO_CHALLENGE;
}
