// The cost and time sentences every 3D studio tool description ends with.
//
// An agent picks a tool from its description alone, before it has called
// anything, so each description has to answer two questions up front: what the
// call costs and how long until there is a result. Prices are read from
// pricing.js (the same numbers the x402 challenge charges), so a price change
// cannot leave a description behind. Durations are the expected runs the
// handlers and the GCP worker table (MODE_ETA in api/_providers/gcp.js) report.

import { SUBMIT_BUDGET_MS } from './agent-errors.js';
import { TOOL_PRICING, studioX402Amount } from './pricing.js';
import { priceUsdcForTier } from '../_lib/forge-tiers.js';

const SUBMIT_S = Math.round(SUBMIT_BUDGET_MS / 1000);

// The hourly cap the paid tools share per caller (limits.mcp3dGenerate).
export const JOB_CALLS_PER_HOUR = 30;

// Paid tools that never touch that cap: pose_model is computed locally.
const UNCAPPED = new Set(['pose_model']);

const job = (ready) => `Returns a job_id within ${SUBMIT_S} s; ${ready} Poll generation_status with it.`;

export const TOOL_TIMING = Object.freeze({
	text_to_3d: job('it draws a reference image first, and the model is usually ready 1 to 3 minutes after that.'),
	image_to_3d: job('the model is usually ready 1 to 3 minutes later.'),
	generation_status:
		'Answers in about a second. Call it again after the poll_after seconds it returns until status is done or failed.',
	capture_scene: job('the scene is usually ready in about 4 minutes, longer for a long clip.'),
	preview_3d: 'Answers immediately.',
	render_model_video:
		'The own engine answers immediately with links that render when fetched. A Grok clip returns a job within about 30 s and is usually ready within two minutes; poll its poll_url.',
	remove_background: job('the cut-out is usually ready 5 to 10 seconds later.'),
	remesh_model: job('the mesh is usually ready 10 to 60 seconds later.'),
	stylize_model: job('the mesh is usually ready 10 to 40 seconds later.'),
	segment_model: job('the parts are usually ready 10 to 60 seconds later.'),
	retexture_model: job('the new texture is usually ready 2 to 4 minutes later.'),
	retexture_region: job('the edit is usually ready about a minute later.'),
	regenerate_region: job('it advances one step per poll and the edited model is usually ready 2 to 4 minutes later.'),
	generate_tileable_texture: job('the maps are usually ready within a minute once the worker is warm.'),
	auto_rig_model: job('the rigged GLB is usually ready 30 to 90 seconds later.'),
	pose_model: 'Answers immediately; the pose is computed locally.',
	direct_prompt: 'Answers in a few seconds.',
	generate_material: 'Answers in a few seconds.',
	save_avatar: 'Answers within 30 s; it copies the GLB into durable storage.',
	create_agent_persona: 'Answers in a few seconds.',
	get_agent_persona: 'Answers in about a second.',
	persona_say: 'Answers in a few seconds.',
});

function usd(amount) {
	return `$${Number(amount).toFixed(2)}`;
}

// The cost sentence for one tool.
export function costFact(name) {
	const included = UNCAPPED.has(name)
		? 'Included with a three.ws account (sign-in or API key).'
		: `Included with a three.ws account (sign-in or API key), up to ${JOB_CALLS_PER_HOUR} calls an hour across the paid studio tools.`;
	if (name === 'text_to_3d' || name === 'image_to_3d') {
		return (
			`Cost: ${usd(priceUsdcForTier('standard'))} per call over x402 at the default standard tier ` +
			`(${usd(priceUsdcForTier('draft'))} draft, ${usd(priceUsdcForTier('high'))} high). ${included}`
		);
	}
	const atomic = studioX402Amount(name, {});
	if (atomic && TOOL_PRICING[name]) return `Cost: ${usd(Number(atomic) / 1e6)} per call over x402. ${included}`;
	return 'Cost: free.';
}

// The cost sentence for a caller signed in to a three.ws account, which runs
// every tool at no charge inside the shared hourly cap. Surfaces that take an
// account only (the 3D suite at /mcp/3d, api/_mcpall/views.js) show this in
// place of costFact, which quotes the x402 price an anonymous caller pays.
export function accountCostFact(name) {
	if (UNCAPPED.has(name)) return 'Free with a three.ws account.';
	if (!studioX402Amount(name, {}) && name !== 'text_to_3d' && name !== 'image_to_3d') return 'Cost: free.';
	return `Free with a three.ws account, up to ${JOB_CALLS_PER_HOUR} calls an hour across the studio's GPU tools.`;
}

// The description with its cost and time sentences, once. A tool missing from
// the timing table keeps its own wording and gains only the cost.
export function withFacts(name, description) {
	const base = String(description || '').trimEnd();
	const facts = [costFact(name), TOOL_TIMING[name]].filter(Boolean).join(' ');
	if (base.includes(facts)) return base;
	return `${base}${/[.!?]$/.test(base) ? '' : '.'} ${facts}`;
}
