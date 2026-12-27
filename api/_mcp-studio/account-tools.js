// The signed-in half of /api/mcp-grok: the account's agent tools, composed
// from the core server (/api/mcp) at the dispatch layer.
//
// Grok Bot holds its credential unattended (an OAuth 2.1 grant or a connector
// API key stored as a Bot secret), so this surface lists only tools that read
// or edit agent data: the account's agents, their memory, their custom skills
// and the account's avatars. Material xAI users see carries no coins, tokens,
// prices, trading or wallets (owner rule for every xAI-facing surface), so the
// market reads, wallet and resource reads, coin-launch and domain-price lookups
// and agent creation (every new agent gets a custodial wallet) stay on /api/mcp,
// and GROK_DESCRIPTIONS / grokResult below take the wallet and on-chain wording
// out of the tools that remain. tests/mcp-grok-no-crypto.test.js fails if any
// of it comes back. A tool is admitted only when it is on GROK_ACCOUNT_TOOLS
// AND the shared policy keeps it out of the financial tier AND its scope is not
// a wallet, payment or trade scope AND the core server's own tools/list
// advertises no price for it, so a later change to the policy or the prices
// can only shrink this list, never widen it.
//
// tools/call runs only a tool this caller's tools/list would show, through the
// core dispatcher unchanged: the same tool policy (enablement, the spend gate),
// scope check, usage accounting and error sanitizing as /api/mcp. Any other
// core tool name is unknown here, whatever scopes the credential holds, so an
// OAuth grant that includes `wallet:write` still cannot reach a wallet tool
// through this URL.
//
// The core catalog is imported lazily: an anonymous studio request never pays
// for loading every core tool module.

import { POLICY } from '@three-ws/mcp-policy';
import { hasScope } from '../_lib/auth.js';

// The core server's @three-ws/mcp-policy id.
const CORE_SERVER = 'three.ws';

export const GROK_ACCOUNT_TOOLS = Object.freeze([
	// Agents
	'list_my_agents',
	'attach_avatar_to_agent',
	'identity_check',
	'call_agent',
	// Agent memory
	'remember',
	'recall',
	// Agent skills (prompt-only instruction files)
	'list_available_skills',
	'list_custom_skills',
	'get_custom_skill',
	'create_custom_skill',
	'update_custom_skill',
	'import_community_skill',
	// The account's avatars
	'list_my_avatars',
	'get_avatar',
	'get_embed_code',
	'render_avatar_image',
]);

// The descriptions this surface lists in place of the core ones that name
// wallets or on-chain identities, or that point to a core tool this surface
// does not serve (search_public_avatars is priced on /api/mcp, so it is not
// admitted here; search_catalog searches the same public avatars for free).
// The tools behave exactly as on /api/mcp.
const GROK_DESCRIPTIONS = Object.freeze({
	list_my_avatars:
		"List the signed-in user's own uploaded avatars and models at every visibility (private, unlisted and public). Returns id, name, slug, size, visibility, and direct model_url (when visibility permits). " +
		"Use this to find the id of an avatar you already own before rendering, embedding, or attaching it to an agent. It never lists other people's uploads: " +
		'to find public models anyone has shared call search_catalog, which searches them together with the curated CC0 catalog.',
	get_avatar:
		'Fetch a single avatar by id (any public avatar, or your own at any visibility) or one of your own by slug. Returns metadata and a model_url (public/unlisted) or short-lived signed URL (private, owner only). ' +
		'Use this when you already have an avatar id and need its model_url or metadata. It does not search: to find a public model by name (for example the id behind a three.ws/avatars/<id> page) call search_catalog, ' +
		'and for the ids of your own uploads call list_my_avatars.',
	list_my_agents:
		'List the agents on your account, newest first: id, name, description, brain model, whether the page is published and the page URL. ' +
		'Use this first to get the agent ids that recall, list_custom_skills, attach_avatar_to_agent and call_agent need. ' +
		'Past ten agents it returns a summary, the count and the first ten. Reads only.',
	attach_avatar_to_agent:
		'Attach a generated or rigged avatar (from forge_avatar, mesh_forge + rig_mesh, or any avatar you own) to one of your agents, ' +
		'giving the agent a persistent 3D body. Save the rigged GLB as an avatar first (list_my_avatars shows the ids), then call this ' +
		'to make it the agent\'s body; get_avatar and get_embed_code resolve the same body afterwards. Both the agent and the avatar must ' +
		'belong to the signed-in account.',
	get_embed_code:
		'Return a ready-to-paste <iframe> embed snippet (plus shareable URL, oEmbed URL and OG thumbnail) for one of your three.ws agents ' +
		'or a Forge 3D creation, to put a 3D avatar on Notion, Webflow, Framer, a blog or any site. Provide exactly one target: agent_id ' +
		'or creation_id. Use this when the user wants to show an agent or a creation on a site they control.',
});

// Input fields left out of this surface's schema, with the same reason.
const GROK_HIDDEN_FIELDS = Object.freeze({
	get_embed_code: ['chain_id', 'onchain_agent_id'],
});

// Example values in a core field description that name a chain.
const GROK_FIELD_DESCRIPTIONS = Object.freeze({
	list_available_skills: { tag: 'Exact tag, for example "3d" or "writing".' },
});

/** The descriptor this surface lists for a core tool. */
export function grokDescriptor(tool) {
	const description = GROK_DESCRIPTIONS[tool.name] || tool.description;
	const hidden = new Set(GROK_HIDDEN_FIELDS[tool.name] || []);
	const fields = GROK_FIELD_DESCRIPTIONS[tool.name] || {};
	const props = tool.inputSchema?.properties;
	if (!props || (!hidden.size && !Object.keys(fields).length)) return { ...tool, description };
	const properties = {};
	for (const [key, value] of Object.entries(props)) {
		if (hidden.has(key)) continue;
		properties[key] = fields[key] ? { ...value, description: fields[key] } : value;
	}
	return { ...tool, description, inputSchema: { ...tool.inputSchema, properties } };
}

// Result fields this surface drops: an agent's chain address and wallet.
const HIDDEN_RESULT_KEYS = new Set(['solana_address', 'wallet_address', 'wallet', 'wallets', 'chain_id', 'onchain_agent_id']);

function scrub(value) {
	if (Array.isArray(value)) return value.map(scrub);
	if (!value || typeof value !== 'object') return value;
	return Object.fromEntries(Object.entries(value).filter(([k]) => !HIDDEN_RESULT_KEYS.has(k)).map(([k, v]) => [k, scrub(v)]));
}

/**
 * A core JSON-RPC response with the wallet and chain fields taken out of its
 * result, in structuredContent and in any JSON text block.
 */
export function grokResult(response) {
	const result = response?.result;
	if (!result || typeof result !== 'object') return response;
	const content = Array.isArray(result.content)
		? result.content.map((block) => {
				if (block?.type !== 'text' || typeof block.text !== 'string') return block;
				let parsed;
				try {
					parsed = JSON.parse(block.text);
				} catch {
					return block;
				}
				const clean = scrub(parsed);
				return JSON.stringify(clean) === JSON.stringify(parsed) ? block : { ...block, text: JSON.stringify(clean, null, 2) };
			})
		: result.content;
	return { ...response, result: { ...result, content, ...(result.structuredContent ? { structuredContent: scrub(result.structuredContent) } : {}) } };
}

// Scopes that authorize moving value. A tool that needs one of these is a wallet,
// payment, trade or launch tool whatever its policy tier says.
const VALUE_SCOPE = /^(wallet|payments?|trade|trading|spend|launch)[:.]/;

/** Does the shared policy or the tool's own scope make this core tool value-moving? */
export function movesValue(name, tools = null) {
	if (POLICY[CORE_SERVER]?.[name]?.tier === 'financial') return true;
	const scope = tools?.[name]?.scope;
	return typeof scope === 'string' && VALUE_SCOPE.test(scope);
}

const ADMITTED = new Set(GROK_ACCOUNT_TOOLS.filter((name) => !movesValue(name)));

/** Is `name` an account tool this surface serves? */
export function isAccountTool(name) {
	return typeof name === 'string' && ADMITTED.has(name);
}

let corePromise = null;
function loadCore() {
	corePromise ??= Promise.all([import('../_mcp/catalog.js'), import('../_mcp/dispatch.js')]).then(([catalog, dispatch]) => ({
		tools: catalog.TOOLS,
		dispatch: dispatch.dispatch,
	}));
	return corePromise;
}

/**
 * The account tools a signed-in caller sees on tools/list: admitted, granted by
 * the credential's scope (a tool it could only be refused is left out), enabled
 * by the account's MCP tool settings, and unpriced. The last two come from the
 * core server's own tools/list for this caller, so this surface can never show
 * a tool /api/mcp would hide from the same credential.
 */
export async function accountToolCatalog(auth, req) {
	if (!auth?.userId) return [];
	const { tools, dispatch } = await loadCore();
	const listed = await dispatch({ jsonrpc: '2.0', id: 'grok-account-tools', method: 'tools/list' }, auth, req);
	return (listed?.result?.tools || [])
		.filter((t) => {
			if (!ADMITTED.has(t.name) || t.pricing || movesValue(t.name, tools)) return false;
			const scope = tools[t.name]?.scope;
			return !scope || hasScope(auth.scope, scope);
		})
		.map(grokDescriptor);
}

/**
 * Run one tools/call for an account tool through the core dispatcher, but only
 * when this caller's tools/list shows it. Returns the JSON-RPC response exactly
 * as /api/mcp would, or null when the tool is not listed for this caller.
 */
export async function callAccountTool(msg, auth, req) {
	const listed = await accountToolCatalog(auth, req);
	if (!listed.some((t) => t.name === msg.params?.name)) return null;
	const { dispatch } = await loadCore();
	return grokResult(await dispatch(msg, auth, req));
}
