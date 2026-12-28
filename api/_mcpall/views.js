// Scoped views of the unified MCP registry (api/_mcpall/registry.js).
//
// A view is a second endpoint over the same registry that serves one slice of
// it: the same schemas, handlers, policy tiers and rate limits as /mcp, with a
// narrower tool list. Nothing is copied, so a 3D tool added to any hosted
// server shows up in the view on the next boot, the same way it shows up on
// /mcp.
//
// A view publishes each tool under the name its own server gives it
// (`forge_free`, `rig_mesh`) rather than the unified `<group>_<name>`, because
// every tool in a view shares one group and the prefix would only add noise.
// buildView reports a problem if two tools in a view would publish one name.
//
// A view takes a three.ws account only: no x402 challenge, no prices in
// tools/list and no payment header honoured. A signed-in account runs every
// tool in it operator-funded, bounded by the same per-account rate limits and
// generation quotas as /mcp, and never debits a credit plan the account holds
// for /api/mcp, so a client that lists a view (the Cursor plugin) can promise
// its users that nothing in it costs money.

import { accountCostFact, costFact } from '../_mcp3d/tool-facts.js';
import { WIDGETS, WIDGET_MIME, widgetMeta } from '../_mcp-plugin/widgets.js';

// The 3D suite leaves out the tools in the assets group that write to a chain
// (an NFT mint, an on-chain content credential, and the on-chain asset lookup
// that reads what those two wrote). They are 3D tools, but their results are
// tokens and transactions, which a 3D editor plugin does not offer.
const ONCHAIN_ASSET_TOOLS = Object.freeze(new Set(['assets_mint_3d_asset', 'assets_anchor_provenance', 'assets_get_3d_asset_onchain']));

// Two more assets tools stay out because they lead to a purchase: a synthetic
// dataset past its 24-image free preview is sold per image, and a print quote
// exists to be settled as a paid print order. The suite takes no payment, so
// it offers neither.
const PURCHASE_ASSET_TOOLS = Object.freeze(new Set(['assets_generate_synthetic_dataset', 'assets_print_quote']));

// Tools from other groups that belong in a 3D workflow: paste-ready embed code
// for a model, the docs search, the free studio's personas, which turn a
// generated GLB into a named talking 3D character, and the Spatial MCP
// validator (validate_spatial_response), which checks a 3D scene payload a
// tool returns, or one being built, against the open artifact shape.
const THREE_D_EXTRAS = Object.freeze(
	new Set([
		'integrations_get_embed_code',
		'utility_search_docs',
		'agents_create_agent_persona',
		'agents_get_agent_persona',
		'agents_persona_say',
		'utility_validate_spatial_response',
	]),
);

// Two financial-tier tools the suite still carries, because they delete the
// account's own 3D work and move no value: delete_avatar and delete_model.
// The policy keeps both off until the account turns the assets group's
// financial tier on, and each needs its preview (get_avatar, get_model) and
// confirm_delete: true, exactly as on /mcp.
const THREE_D_DELETE_TOOLS = Object.freeze(new Set(['assets_delete_avatar', 'assets_delete_model']));

// The MCP Apps widgets the suite serves as ui:// resources: the model viewer
// view_model renders in. Tools elsewhere in the suite that name another
// widget (the free studio's Apps SDK templates) still render as text here.
const THREE_D_WIDGETS = Object.freeze([WIDGETS.model]);

/** resources/list entries for a view's widgets (no HTML bodies). */
export function viewWidgetList(view) {
	return (view.widgets || []).map((w) => ({ uri: w.uri, name: w.name, title: w.title, description: w.description, mimeType: WIDGET_MIME, _meta: widgetMeta(w) }));
}

/** resources/read for one of a view's widgets, or null when the uri is not one. */
export function viewWidgetRead(view, uri) {
	const w = (view.widgets || []).find((x) => x.uri === uri);
	return w ? { contents: [{ uri: w.uri, mimeType: WIDGET_MIME, text: w.html, _meta: widgetMeta(w) }] } : null;
}

// Every hosted MCP server in this repository that serves 3D tools, and how the
// suite carries it. Mounted sets arrive through the registry (assets group),
// so they need no line in includes(); this list is the audit record, and
// tests/mcp-3d-suite.test.js holds it to the registry: a mounted source must
// have tools in the view, and an excluded one none.
export const THREE_D_SOURCES_AUDIT = Object.freeze({
	mounted: Object.freeze({
		'mcp-3d': 'the 3D Studio: generation, editing, rigging, rendering, export, print, scenes',
		'mcp-studio': 'the free 3D Studio: forge lanes, jobs, catalog, panoramas, personas, workflows',
		mcp: 'the 3D tools of the main server: avatars, wardrobe, animation, sign language, embed code',
		motion: 'motion.three.ws, proxied: video to 3D animation, loops and retargeting',
		'3d-toolkit': '3d-toolkit.three.ws, proxied: inspect, validate, budget, render, compare, optimize, convert, embed',
		scene: '@three-ws/scene-mcp: a sentence to a 3D diorama, its export and the saved gallery',
		portal: '@three-ws/portal: a website as a walkable 3D world, and its structure',
		'ar-studio': '3d-ar-studio: AR links, AR scenes, an AR page, catalogue search and generation',
		teams: '3D Studio for teams: create, edit, restyle, game-ready, rig, print, posters, turntables, AR',
		'3d-suite': 'read_resource over the 3D asset resource, the account\'s own models (list, get, delete) and the in-chat viewer',
	}),
	excluded: Object.freeze({
		'mcp-3d-library':
			'/api/mcp-3d-library: speak_as_guide and view_3d_model render through MCP Apps widgets (ui:// resources), which a view does not serve; ' +
			'the other six are second copies of suite tools over the same modules (search_catalog, get_embed_code, inspect_model, print_analyze, sign_text, list_sign_vocabulary)',
		'chat-mcp': '/api/chat/mcp: viewer-control intents relayed to an embedded three.ws viewer through the LobeHub bridge; they do nothing without it',
		'blender-mcp': 'local only: drives a Blender on the caller\'s machine',
		'forge-desktop': 'local only: the desktop app\'s own server',
		'3d-toolkit-local': 'the toolkit\'s local-only tools (screenshot_scene, audit_models, save_to): they read the caller\'s disk and dev server; its hosted tools are mounted',
		'mcp-agent': 'agent wallets: not 3D (list_my_agents, call_agent and the rest stay on /mcp)',
	}),
});

// Exact phrases the suite words differently, because a caller here is always
// signed in and never pays. Each one is checked against the live registry by
// tests/mcp-3d-suite.test.js, so an edit whose phrase has gone fails there
// instead of silently doing nothing.
export const THREE_D_PHRASE_EDITS = Object.freeze([
	// The main server's free tools: "payment" is no longer a question here.
	['FREE, no account or payment.', 'Free, no account needed.'],
	['Free and public: no account, no payment.', 'Free and public, no account needed.'],
	// Plain wording that reads like a spend verb to a keyword scan.
	['a device-aware AR launch link', 'a device-aware AR link'],
	['Send three PNG passes', 'Provide three PNG passes'],
	['and sends that render as the first frame to Grok Imagine Video', 'and uses that render as the first frame of a Grok Imagine Video clip'],
	// product_shot states its x402 price in its own text rather than through
	// costFact; a signed-in call runs it operator-funded under the studio cap.
	['The call fails, and is not charged, when SSIM', 'The call fails when SSIM'],
	['$0.08 USDC per image.', accountCostFact('product_shot')],
	// Pointers to tools the suite leaves out (a paid print order, an on-chain
	// credential, a token-gated embed) are cut, so the agent is never sent to a
	// tool it cannot call here.
	['Use this before assets_print_quote to check whether', 'Use this to check whether'],
	['; to issue a credential for your own model call assets_anchor_provenance.', '.'],
	['; for an embed that only token holders can view call integrations_create_gated_embed instead.', '.'],
	// The suite lists no price, coin or chain wording, in a description or in a
	// field's own text. Each tool runs exactly as it does on its own server.
	['bakes them all into one GLB, priced per clip.', 'bakes them all into one GLB.'],
	['retargeted onto the same rig in one call and priced per clip.', 'retargeted onto the same rig in one call.'],
	['for a three.ws avatar, on-chain agent, or Forge creation.', 'for a three.ws agent or a Forge creation.'],
	['agent_id, OR chain_id + onchain_agent_id, OR creation_id', 'agent_id OR creation_id'],
	['render_avatar_image, embeds, and on-chain identity all work on the result', 'render_avatar_image, and embeds all work on the result'],
	['checks the signed credential and its on-chain anchor, and returns', 'checks the signed credential and its public timestamp, and returns'],
	['Use this before shipping, minting, or embedding a model', 'Use this before shipping or embedding a model'],
	['No per-call charge; rate limited per caller.', 'Rate limited per caller.'],
	['before you spend anything on it', 'before you put work into it'],
	['makes the AR launch page lead with it', 'makes the AR page lead with it'],
]);

// Input fields the suite leaves out, keyed by unified tool name. A call that
// sends one is refused, so the list and the behaviour agree.
//   get_embed_code     its chain and token id pair, which addresses an on-chain
//                      agent. /api/mcp-grok hides the same two
//                      (api/_mcp-studio/account-tools.js).
//   prepare_print_job  its /models listing, which can be a model for sale: the
//                      tool then answers "Buy it first". Every other way to name
//                      a model stays, and listings print at three.ws/print.
export const THREE_D_HIDDEN_FIELDS = Object.freeze({
	assets_prepare_print_job: Object.freeze(['listing_id']),
	integrations_get_embed_code: Object.freeze(['chain_id', 'onchain_agent_id']),
});

export const THREE_D_VIEW = Object.freeze({
	id: '3d',
	// The OAuth protected resource and canonical URL path. /api/mcp/3d (the
	// route target) is an alias of it in api/_lib/mcp-resources.js.
	path: '/mcp/3d',
	endpoint: 'https://three.ws/mcp/3d',
	serverInfo: Object.freeze({ name: 'three.ws-3d', title: 'three.ws 3D suite', version: '1.0.0' }),
	hiddenFields: THREE_D_HIDDEN_FIELDS,
	widgets: THREE_D_WIDGETS,
	/** Every 3D tool: generation, editing, rigging, animation, rendering, export, print, scenes and the catalog. */
	includes(t) {
		if (THREE_D_EXTRAS.has(t.name) || THREE_D_DELETE_TOOLS.has(t.name)) return true;
		return t.group === 'assets' && t.tier !== 'financial' && !ONCHAIN_ASSET_TOOLS.has(t.name) && !PURCHASE_ASSET_TOOLS.has(t.name);
	},
	/**
	 * A tool's description, or one of its fields', as this view lists it: the 3D
	 * Studio's x402 price sentence becomes the signed-in one, and the phrase
	 * edits above apply.
	 */
	describe(t, text) {
		if (typeof text !== 'string') return text;
		let out = text;
		if (t.source === 'mcp-3d' && t.legacyName) {
			const priced = costFact(t.legacyName);
			if (priced !== 'Cost: free.') out = out.split(priced).join(accountCostFact(t.legacyName));
		}
		for (const [from, to] of THREE_D_PHRASE_EDITS) out = out.split(from).join(to);
		return out;
	},
	instructions: [
		'The whole three.ws 3D suite on one endpoint: generate models, avatars, materials, textures, CAD parts, dioramas and scenes; edit, retexture, remesh, segment and rig them;',
		'animate, pose and render them, or capture motion from a video (mocap_*); inspect, validate, optimize, convert and print-check any GLB (toolkit_* for renders and size budgets);',
		'export to AR and OpenUSD and build AR links and pages (ar_*); walk any website as a 3D world (walk_site); and search a free catalog of ready-made assets.',
		'Search before generating: search_catalog covers the curated catalog and the public models users have shared (search_public_avatars covers only the latter), and look at a finished model (look_at_model) before calling it done.',
		'Find models the user made earlier with list_my_models, and show one in the conversation with view_model.',
		'A generation that returns status "pending" carries a job id: collect it with check_job (generation_status for text_to_3d and image_to_3d, mocap_get_motion_job for motion, teams_get_job for teams_* tools).',
		'Every tool runs on your free three.ws account; nothing here costs money.',
	].join(' '),
});

export const VIEWS = Object.freeze([THREE_D_VIEW]);

/**
 * A tool's input schema as a view lists it: the hidden fields left out, and
 * every `description` in it passed through `word`.
 * @param {object} schema
 * @param {(text: string) => string} word
 * @param {readonly string[]} [hidden] top-level field names to leave out
 */
export function viewSchema(schema, word, hidden = []) {
	const walk = (node) => {
		if (Array.isArray(node)) return node.map(walk);
		if (!node || typeof node !== 'object') return node;
		return Object.fromEntries(Object.entries(node).map(([k, x]) => [k, k === 'description' && typeof x === 'string' ? word(x) : walk(x)]));
	};
	const out = walk(schema);
	if (hidden.length && out?.properties) out.properties = Object.fromEntries(Object.entries(out.properties).filter(([k]) => !hidden.includes(k)));
	return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The tools a view serves and how they are named.
 * @param {{ tools: object[] }} registry from buildRegistry()
 * @param {typeof THREE_D_VIEW} view
 * @returns {{
 *   tools: object[], byPublished: Map<string, object>, byUnified: Map<string, object>,
 *   publishedName: (t: object) => string, toPublished: (text: string) => string, problems: string[]
 * }}
 */
export function buildView(registry, view) {
	const tools = registry.tools.filter((t) => view.includes(t));
	const byPublished = new Map();
	const problems = [];
	const publishedName = (t) => t.legacyName || t.name;
	for (const t of tools) {
		const name = publishedName(t);
		if (byPublished.has(name)) {
			problems.push(`view ${view.id}: "${name}" is published by both ${byPublished.get(name).name} and ${t.name}`);
			continue;
		}
		byPublished.set(name, t);
	}
	// Unified names that turn up in text the unified layer writes (a policy
	// preview naming its confirm tool, a registry description) are put back to
	// the names this view publishes. Only names with an underscore are touched.
	const back = new Map(tools.filter((t) => t.name !== publishedName(t)).map((t) => [t.name, publishedName(t)]));
	const names = [...back.keys()].sort((a, b) => b.length - a.length);
	const re = names.length ? new RegExp(`(?<![A-Za-z0-9_])(${names.map(escapeRe).join('|')})(?![A-Za-z0-9_])`, 'g') : null;
	const toPublished = (text) => (re && typeof text === 'string' ? text.replace(re, (m) => back.get(m) || m) : text);
	return { tools, byPublished, byUnified: new Map(tools.map((t) => [t.name, t])), publishedName, toPublished, problems };
}
