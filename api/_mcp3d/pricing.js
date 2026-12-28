// Per-tool x402 pricing for the hosted 3D Studio MCP server (/api/mcp-3d).
//
// Before this map existed, every x402 call — including a high-tier GPU
// generation — settled for the flat env minimum (~$0.001) while the same job
// cost $0.05–0.50 via /api/x402/forge. Pricing is now coherent across
// surfaces: generation tools charge the SAME tier prices as the REST endpoint
// (single source: forge-tiers.js), mesh-editing tools carry flat per-call
// prices, and read-only tools (status polling, previews, inspection) stay
// free. OAuth-authenticated three.ws principals are unaffected — they remain
// operator-funded and never hit the x402 path. See api/mcp-3d.js.

import { priceAtomicsForTier, priceUsdcForTier } from '../_lib/forge-tiers.js';
import { animationClipCount } from '../_lib/apply-animation-args.js';

const USDC_DECIMALS = 6;
function usdcToAtomicString(amountUsdc) {
	return String(Math.round(Number(amountUsdc) * 10 ** USDC_DECIMALS));
}

// Generation tools price by the requested quality tier — identical numbers to
// POST /api/x402/forge so an agent pays the same regardless of transport.
const TIER_PRICED_TOOLS = Object.freeze(new Set(['text_to_3d', 'image_to_3d']));
const DEFAULT_TIER = 'standard';

// Flat per-call USDC prices for the mesh-editing and direction tools.
// GPU-backed mesh ops sit between the Granite LLM tools ($0.02–0.05) and a
// full generation; pure-LLM helpers price like a Granite chat call.
export const TOOL_PRICING = Object.freeze({
	text_to_3d: {
		amount_usdc: Number(priceUsdcForTier(DEFAULT_TIER)),
		description: `Per call — text → textured GLB. Priced by tier: $${priceUsdcForTier('draft')} draft / $${priceUsdcForTier('standard')} standard / $${priceUsdcForTier('high')} high.`,
	},
	image_to_3d: {
		amount_usdc: Number(priceUsdcForTier(DEFAULT_TIER)),
		description: `Per call — image(s) → textured GLB. Priced by tier: $${priceUsdcForTier('draft')} draft / $${priceUsdcForTier('standard')} standard / $${priceUsdcForTier('high')} high.`,
	},
	auto_rig_model: {
		amount_usdc: 0.05,
		description: 'Per call — add an animation-ready skeleton to a GLB',
	},
	capture_scene: {
		amount_usdc: 0.05,
		description: 'Per call — video → 3D scene reconstruction (coloured .ply point cloud)',
	},
	retexture_model: {
		amount_usdc: 0.05,
		description: 'Per call — repaint a full mesh from a text prompt',
	},
	retexture_region: {
		amount_usdc: 0.05,
		description: 'Per call — magic-brush retexture of a masked region',
	},
	// One image-to-3D generation at the default tier builds the new part, so it
	// costs what that generation costs over /api/x402/forge.
	regenerate_region: {
		amount_usdc: Number(priceUsdcForTier(DEFAULT_TIER)),
		description: `Per call: rebuild one region of a GLB from an instruction (one standard-tier image-to-3D generation, $${priceUsdcForTier(DEFAULT_TIER)})`,
	},
	generate_tileable_texture: {
		amount_usdc: 0.03,
		description: 'Per call: seamless tileable texture with normal map and measured seam check',
	},
	stylize_model: {
		amount_usdc: 0.02,
		description: 'Per call — voxel / brick / voronoi / lowpoly restyle',
	},
	remesh_model: {
		amount_usdc: 0.02,
		description: 'Per call — repair, simplify, or convert mesh format',
	},
	segment_model: {
		amount_usdc: 0.02,
		description: 'Per call — split a mesh into named parts',
	},
	remove_background: {
		amount_usdc: 0.01,
		description: 'Per call — cut a subject from a reference photo',
	},
	pose_model: {
		amount_usdc: 0.01,
		description: 'Per call — pose a rigged model from a text prompt',
	},
	apply_animation: {
		amount_usdc: 0.01,
		description: 'Per clip: retarget a library clip onto a rigged GLB (a list of N presets costs N clips)',
	},
	direct_prompt: {
		amount_usdc: 0.01,
		description: 'Per call — rewrite a vague idea into a tight 3D spec',
	},
	generate_material: {
		amount_usdc: 0.01,
		description: 'Per call — PBR material parameters from a description',
	},
	// Up to two LLM rounds (the second only repairs an invalid graph). On the
	// platform's xAI key that is grok-4.7 at low effort, measured at $0.008 to
	// $0.031 a graph (median about $0.019) over 48 eval prompts on 2026-12-19,
	// so the price covers a repaired call with margin.
	build_material_graph: {
		amount_usdc: 0.04,
		description: 'Per call: a validated real-time material node graph from a description',
	},
	cad_generate: {
		amount_usdc: 0.05,
		description: 'Per call: description → kernel-checked parametric CAD part (STEP, STL, GLB, drawing)',
	},
	cad_rebuild: {
		amount_usdc: 0.01,
		description: 'Per call: rebuild a CAD part at new dimensions on the OpenCascade kernel',
	},
	prepare_color_print: {
		amount_usdc: 0.01,
		description: 'Per call: split a colored model into 2-8 filaments as a painted 3MF with slicer links',
	},
	scene_forge_generate: {
		amount_usdc: 0.05,
		description: 'Per call: sentence → compiled interactive three-live scene (GLB, USDZ, play link)',
	},
	scene_forge_compile: {
		amount_usdc: 0.01,
		description: 'Per call: compile and save a three-live scene script with GLB and USDZ exports',
	},
	three_live_render: {
		amount_usdc: 0.01,
		description: 'Per call: headless render of a scene (contact sheet, view, turntable or reference overlay)',
	},
	three_live_convert: {
		amount_usdc: 0.01,
		description: 'Per call: compile a scene script to a GLB or USDZ file',
	},
	three_live_sim: {
		amount_usdc: 0.01,
		description: 'Per call: deterministic 60 Hz physics and behaviour simulation of a scene',
	},
	three_live_gym_reset: {
		amount_usdc: 0.01,
		description: 'Per episode: start a closed-loop gym episode (steps and close are free)',
	},
	three_live_from_image: {
		amount_usdc: 0.05,
		description: 'Per call: reconstruct a scene script from a photo with a vision model and compiler repair',
	},
	three_live_bake_textures: {
		amount_usdc: 0.05,
		description: 'Per call: generate the AI textures a scene asks for into a texture pack',
	},
	product_shot: {
		amount_usdc: 0.08,
		description: 'Per call: a generated scene around a hero 3D product with the product pixels locked and a signed content credential',
	},
	anchor_provenance: {
		amount_usdc: 0.05,
		description: 'Per call — sign a content credential and anchor its hash on Solana',
	},
});

export function priceFor(toolName) {
	return TOOL_PRICING[toolName] || null;
}

// Tools deliberately served at no per-call charge: discovery, status polling,
// previews, local analysis, and the persona/identity ops whose authorization is
// the 120-bit persona_id capability rather than a payment. Listing them
// explicitly (instead of letting "absent from TOOL_PRICING" silently mean free)
// is what lets tests/api/mcp-3d-challenge.test.js assert that EVERY catalog tool
// is a deliberate decision: add a GPU-backed tool to the catalog without pricing
// it and the classification test fails, rather than the tool shipping free. That
// silent-free failure is exactly the outage this module was written to end.
export const FREE_TOOLS = Object.freeze(
	new Set([
		'getting_started',
		'generation_status',
		'preview_3d',
		'save_avatar',
		'create_agent_persona',
		'get_agent_persona',
		'persona_say',
		'validate_spatial_response',
		'export_ar',
		'verify_provenance',
		// The physics grade is free for the same reason the authenticity check is:
		// a gate nobody can afford to call gates nothing. An agent that can grade
		// an asset before paying to generate, buy, or rig it spends less overall,
		// which is the point.
		'grade_sim_readiness',
		// The OpenUSD export runs on the platform's own CPU worker and is free on
		// the web route; the MCP tool matches it, rate limited per caller.
		'export_openusd',
		// Free to call because the quote and the 24-image preview cost nothing; a
		// paid render is settled over x402 on POST /api/synthetic, where the price
		// scales with the image count, so the tool never starts an unpaid job.
		'generate_synthetic_dataset',
		// Workspace reads: membership is the authorization, there is nothing to charge for.
		'list_workspaces',
		'search_workspace_assets',
		'get_workspace_asset',
		'inspect_openusd',
		// Free on purpose and permanently. An assurance check that costs money is one
		// nobody calls, and one nobody calls prevents nothing.
		'x402_preflight',
		'persona_identity',
		// Reads the wallet, balance and refusal rules for a tip or send and moves
		// nothing; charging for the preview would tax the confirm step itself.
		'persona_payment_preview',
		// Serves the three:// resources for clients that render tools but not
		// resources: discovery, which is free everywhere on this server.
		'read_resource',
		'persona_tip',
		'persona_send',
		'inspect_model',
		'optimize_model',
		'list_animations',
		'animation_signature',
		'find_similar_animations',
		'text_to_animation',
		// The three-live linter and share link are the edit loop's inner step: an
		// agent calls validate after every change, so charging for it would tax
		// iteration. Gym steps and close are covered by the paid gym_reset.
		'three_live_validate',
		'three_live_link',
		'three_live_gym_step',
		'three_live_gym_close',
		// The own engine is links to the server's turntable and still renders,
		// which carry their own per-IP render limits. The Grok engine runs only
		// on a signed-in account and spends that account's daily hero-clip
		// allowance (heroClipDaily), so there is nothing extra to charge here.
		'render_model_video',
		// Saved Forge workflows need a signed-in account, and every step a run
		// makes is charged to that account's own allowance by the endpoint it
		// calls, exactly as on the page; a per-call price would charge twice.
		'list_workflows',
		'run_workflow',
		'workflow_run_status',
		// Print preparation and slicing run on the server's own CPU, need a signed-in
		// account, and are free on /print too (docs/print.md).
		'prepare_print_job',
		'slice_print_plate',
	]),
);

// The free tools a caller with NO credentials and NO payment may call. Every
// other unpriced tool still needs an OAuth token or the flat x402 minimum, so
// this list is deliberately small: pure reads with no caller-supplied URL to
// fetch. A pay-per-call agent (Coinbase Wallet MCP pays each call through an
// approval) must be able to poll the job it paid for and look up a clip name
// without paying again for every poll.
export const PUBLIC_FREE_TOOLS = Object.freeze(new Set(['generation_status', 'list_animations']));

// The x402 `amount` (atomic-unit string) for a studio tools/call, or null for
// the free tools above. Tier-priced tools read the caller's `tier` argument so
// the 402 quote, the verified payment, and the settled charge all match the work
// actually requested; an unknown tier resolves to the standard price
// (resolveTier's fallback) rather than under-charging.
export function studioX402Amount(toolName, args) {
	if (TIER_PRICED_TOOLS.has(toolName)) {
		return String(priceAtomicsForTier(args?.tier || DEFAULT_TIER));
	}
	const price = priceFor(toolName);
	if (!price || !(price.amount_usdc > 0)) return null;
	const units = toolName === 'apply_animation' ? animationClipCount(args) : 1;
	return usdcToAtomicString(price.amount_usdc * units);
}
