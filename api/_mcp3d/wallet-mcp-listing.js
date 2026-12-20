// What three.ws lists in Coinbase Wallet MCP: the hosted 3D Studio MCP and
// the subset of its tools a stranger's agent can safely pay for per call.
//
// Single source for the listing: the per-tool x402 discovery test, the
// discovery checker (scripts/verify-x402-discovery.mjs --wallet-mcp), the CDP
// validate script and the plugin draft's truth test all read these lists, so
// the plugin file in docs/partners/coinbase-wallet-mcp-plugin/ cannot name a
// tool or a price the endpoint does not serve.
//
// A tool is listed only when it makes or edits a 3D asset (or reads a job
// that does), needs no three.ws account, and cannot touch a wallet, a user's
// saved data or any chain. Prices come from pricing.js (TOOL_PRICING and the
// tier prices in forge-tiers.js); nothing here restates a number.
//
// remove_background is priced and safe but left out: generation_status does
// not yet report a finished background-removal job (its result is an image,
// not a GLB), so a paying agent could not collect the PNG.

export const WALLET_MCP_ENDPOINT_PATH = '/api/mcp-3d';

// Paid per call over x402. Order is the order the plugin presents them.
export const WALLET_MCP_PAID_TOOLS = Object.freeze([
	'text_to_3d',
	'image_to_3d',
	'auto_rig_model',
	'apply_animation',
	'pose_model',
	'retexture_model',
	'remesh_model',
	'stylize_model',
	'segment_model',
]);

// Free with no credentials and no payment (pricing.js PUBLIC_FREE_TOOLS): what
// a paying agent needs between calls, polling a job and picking a clip name.
export const WALLET_MCP_FREE_TOOLS = Object.freeze(['generation_status', 'list_animations']);

export const WALLET_MCP_TOOLS = Object.freeze([...WALLET_MCP_PAID_TOOLS, ...WALLET_MCP_FREE_TOOLS]);

// Example arguments per listed paid tool: the `example` in each tool's x402
// bazaar entry (tool-discovery.js), and what the discovery checker and the CDP
// validate script post to read each tool's 402. Static on purpose: a 402 can be
// echoed into a public catalog, so it never carries a caller's own arguments.
const SAMPLE_GLB = 'https://three.ws/cdn/forge/example/model.glb';
const SAMPLE_IMAGE = 'https://three.ws/cdn/forge/example/reference.png';

export const STUDIO_TOOL_EXAMPLES = Object.freeze({
	text_to_3d: { prompt: 'a brass steampunk owl, full body', tier: 'draft' },
	image_to_3d: { image_url: SAMPLE_IMAGE, tier: 'standard' },
	auto_rig_model: { glb_url: SAMPLE_GLB },
	apply_animation: { model_url: SAMPLE_GLB, animation: 'walk' },
	pose_model: { prompt: 'wave hello' },
	retexture_model: { mesh_url: SAMPLE_GLB, prompt: 'weathered bronze with green patina' },
	remesh_model: { mesh_url: SAMPLE_GLB, operation: 'simplify', target_faces: 20000 },
	stylize_model: { mesh_url: SAMPLE_GLB, style: 'voxel' },
	segment_model: { mesh_url: SAMPLE_GLB },
});
