// The unified MCP server's JSON-RPC dispatcher (https://three.ws/mcp).
//
// One registry (api/_mcpall/registry.js) holds every tool of every hosted
// three.ws MCP server. This module answers the MCP methods over it:
//
//   initialize, ping, logging/setLevel
//   tools/list   the policy-enabled tools for this request (anonymous callers
//                see only the public set)
//   tools/call   resolve name or legacy alias -> connector guard -> policy gate
//                -> sign-in check -> source quota gate -> the source's own
//                runner, which does the scope check, validation, x402 and credit handling
//   resources/*  the union of the hosted servers' three:// resources
//   prompts/*    the guided prompts, with tool names rewritten to unified names
//
// The transport (auth, x402 challenge and settle, rate limits) is in
// api/mcp/all.js, the same split as api/mcp.js and api/_mcp/dispatch.js.

import { createPolicy } from '@three-ws/mcp-policy';

import { recordEvent, logger } from '../_lib/usage.js';
import { sanitizeToolError } from '../_lib/mcp-error-sanitize.js';
import { declareMcpDiscovery } from '../_lib/x402/bazaar-helpers.js';
import { enablementFor, principalOf, hostedPreviewStore, movesValue, connectorSpendError, declaredArgs } from '../_mcp/policy.js';
import { handleResourceMethod, RESOURCE_CAPABILITIES } from '../_mcp/resources.js';
import { handlePromptMethod, PROMPT_CAPABILITIES } from '../_mcp/prompts.js';
import { PROTOCOL_VERSION, ok, rpcError } from '../_mcp/dispatch.js';
import { buildRegistry, bootProblems, makeRenamer, renameResult, UNIFIED_SERVER, UNIFIED_RESOURCE_SERVER, UNIFIED_ENDPOINT } from './registry.js';
import { makeOwnTools } from './own-tools.js';
import { buildView, viewSchema, THREE_D_VIEW, viewWidgetList, viewWidgetRead } from './views.js';
import { creatorChallenge } from '../_mcp/creator-gate.js';

export { PROTOCOL_VERSION };

const log = logger('mcp-all');
const SERVER_INFO = { name: 'three.ws', title: 'three.ws (every tool)', version: '1.0.0' };

let state = null;

/** The registry, policy runtime and renamer, built once per process. */
export function unified() {
	if (state) return state;
	const registry = buildRegistry({ ownTools: makeOwnTools(() => registry) });
	const fatal = bootProblems(registry.problems);
	if (fatal.length) {
		throw new Error(`unified MCP registry failed to build:\n${fatal.map((p) => `  ${p.kind}: ${p.message}`).join('\n')}`);
	}
	const policy = createPolicy({
		serverId: UNIFIED_SERVER,
		table: { [UNIFIED_SERVER]: registry.policyTable },
		store: hostedPreviewStore,
	});
	const legacyMap = new Map();
	for (const [legacy, list] of registry.aliases) if (list.length === 1) legacyMap.set(legacy, list[0]);
	const rename = makeRenamer(legacyMap);
	// Prompts are written against the legacy tool names; hand them a catalog
	// under those names and rename the rendered text afterwards.
	const promptCatalog = [];
	const seen = new Set();
	for (const t of registry.tools) {
		const name = t.legacyName || t.name;
		if (seen.has(name)) continue;
		seen.add(name);
		promptCatalog.push({ ...t.def, name });
	}
	state = { registry, policy, rename, promptCatalog, views: new Map() };
	return state;
}

/** A view's tools and names over the unified registry (api/_mcpall/views.js), built once per process. */
export function viewOf(view) {
	const s = unified();
	if (!s.views.has(view.id)) {
		const built = buildView(s.registry, view);
		if (built.problems.length) throw new Error(`MCP view ${view.id} failed to build:\n  ${built.problems.join('\n  ')}`);
		s.views.set(view.id, built);
	}
	return s.views.get(view.id);
}

/** Resolve a name called on a view: a name the view publishes, or the unified name of a tool in it. */
function resolveViewTool(view, name) {
	if (typeof name !== 'string') return null;
	const v = viewOf(view);
	return v.byPublished.get(name) || v.byUnified.get(name) || null;
}

/** A tool result with the unified names a view does not publish put back to the ones it does. */
function publishResult(result, v) {
	if (!result || typeof result !== 'object' || !Array.isArray(result.content)) return result;
	return {
		...result,
		content: result.content.map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? { ...b, text: v.toPublished(b.text) } : b)),
	};
}

/** Test hook: drop the cached registry. */
export function resetUnified() {
	state = null;
}

/** Resolve a called name: a unified name, or a legacy name that is unambiguous. */
export function resolveTool(registry, name) {
	if (typeof name !== 'string') return null;
	if (registry.byName.has(name)) return registry.byName.get(name);
	const list = registry.aliases.get(name);
	if (list?.length === 1) return registry.byName.get(list[0]);
	return null;
}

function toolEntry(t) {
	const price = t.price?.({}) || null;
	const entry = { ...t.def };
	if (!price) return entry;
	return {
		...entry,
		pricing: { amount_usdc: Number(price) / 1e6, currency: 'USDC', scheme: 'x402' },
		extensions: {
			bazaar: declareMcpDiscovery({
				toolName: t.name,
				description: t.def.description,
				transport: 'streamable-http',
				inputSchema: t.def.inputSchema,
			}),
		},
	};
}

/** tools/list for one request, over the whole registry or one view of it. */
export async function listTools(auth, req, view = null) {
	const { registry, policy } = unified();
	const anonymous = auth?.source === 'free';
	const v = view ? viewOf(view) : null;
	const visible = (v ? v.tools : registry.tools).filter((t) => (anonymous ? t.isPublic : true));
	const listed = await policy.listTools(
		visible.map((t) => t.def),
		await enablementFor(req, auth),
	);
	const kept = auth?.connector ? listed.filter((d) => !movesValue(UNIFIED_SERVER, d.name) && !movesToolRow(registry, d.name)) : listed;
	if (v) {
		// A view takes no payment, so its entries carry no price or x402
		// discovery block, and each tool goes out under the name its own server
		// gives it, described the way the view words it.
		return kept.map((d) => {
			const t = registry.byName.get(d.name);
			const { pricing: _pricing, extensions: _extensions, ...entry } = d;
			const word = (text) => v.toPublished(t ? view.describe(t, text) : text);
			const description = typeof d.description === 'string' ? word(d.description) : d.description;
			return {
				...entry,
				name: t ? v.publishedName(t) : d.name,
				...(description !== undefined ? { description } : {}),
				...(d.inputSchema ? { inputSchema: viewSchema(d.inputSchema, word, view.hiddenFields?.[d.name]) } : {}),
			};
		});
	}
	return kept.map((d) => {
		const t = registry.byName.get(d.name);
		const entry = t ? toolEntry(t) : d;
		return { ...d, ...(entry.pricing ? { pricing: entry.pricing, extensions: entry.extensions } : {}) };
	});
}

function movesToolRow(registry, name) {
	const t = registry.byName.get(name);
	return Boolean(t && t.tier === 'financial' && !/^(confirm_delete|confirm_run)$/.test(registry.policyTable[name]?.confirmFlag || ''));
}

function summarizeArgs(args) {
	const o = {};
	for (const [k, v] of Object.entries(args || {})) o[k] = typeof v === 'string' && v.length > 64 ? `${v.slice(0, 64)}...` : v;
	return o;
}

function errorResult(text, structured) {
	return { content: [{ type: 'text', text }], ...(structured ? { structuredContent: structured } : {}), isError: true };
}

/** tools/call for one request, over the whole registry or one view of it. */
export async function callTool(params, auth, req, view = null) {
	const { name: called } = params || {};
	if (!view) return callUnified(params, auth, req);
	const t = resolveViewTool(view, called);
	// A view serves only its own tools: a name from the rest of the registry is
	// as unknown here as a name that exists nowhere.
	if (!t) throw rpcError(-32602, `unknown tool: ${called}`);
	const v = viewOf(view);
	const displayName = v.publishedName(t);
	const hidden = (view.hiddenFields?.[t.name] || []).filter((k) => params.arguments?.[k] !== undefined);
	if (hidden.length) throw rpcError(-32602, `invalid params for ${displayName}: unknown argument ${hidden.join(', ')}`);
	return publishResult(await callUnified({ ...params, name: t.name }, auth, req, { displayName, resourcePath: view.path, unmetered: true }), v);
}

async function callUnified(params, auth, req, { displayName = null, resourcePath = '/mcp', unmetered = false } = {}) {
	const started = Date.now();
	const { registry, policy, rename } = unified();
	const { name: called, arguments: rawArgs = {} } = params || {};
	const t = resolveTool(registry, called);
	if (!t) {
		const hint = typeof called === 'string' ? registry.aliases.get(called) : null;
		throw rpcError(-32602, hint?.length > 1 ? `ambiguous tool name: ${called} (use one of ${hint.join(', ')})` : `unknown tool: ${called}`);
	}
	const name = t.name;
	const shown = displayName || name;
	if (auth?.connector && (movesToolRow(registry, name) || movesValue(UNIFIED_SERVER, name))) throw connectorSpendError(name);

	const sentArgs = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
	const gate = await policy.beforeCall({
		name,
		args: sentArgs,
		en: await enablementFor(req, auth),
		principal: principalOf(auth),
		ownArgs: declaredArgs(t.def),
	});
	if (!gate.ok) return renameResult(gate.result, rename);
	const args = gate.args === sentArgs ? { ...rawArgs } : gate.args;

	if (auth?.source === 'free' && !t.isPublic) {
		// The Apps SDK auth hint rides along, so a host such as ChatGPT can offer
		// "Connect your account", run OAuth for /mcp and retry the call.
		return {
			...errorResult(
				`${shown} needs a three.ws account. Sign in through your MCP client (OAuth) or send an API key as a Bearer token. Create one at https://three.ws/settings/api-keys.`,
				{ ok: false, reason: 'auth_required', tool: shown },
			),
			_meta: { 'mcp/www_authenticate': [creatorChallenge(req, { resourcePath, action: `use ${shown}` })] },
		};
	}
	if (t.requiresPrincipal && !auth?.userId && auth?.source !== 'x402') {
		return errorResult(`${shown} needs a signed-in account.`, { ok: false, reason: 'auth_required', tool: shown });
	}
	if (t.before) {
		const refused = await t.before({ req, auth });
		if (refused) return refused;
	}

	try {
		// A view takes no payment, prepaid credits included (sources.js mainRunner).
		const result = await t.run(args, unmetered ? { ...auth, unmetered: true } : auth, req);
		recordEvent({
			userId: auth.userId,
			apiKeyId: auth.apiKeyId,
			clientId: auth.clientId,
			kind: 'tool_call',
			tool: name,
			latencyMs: Date.now() - started,
			meta: { args_summary: summarizeArgs(args), via: UNIFIED_RESOURCE_SERVER },
		});
		const finished = await policy.afterCall({ name, args: sentArgs, principal: principalOf(auth), result, preview: gate.preview });
		return renameResult(finished, t.rename || rename);
	} catch (err) {
		recordEvent({
			userId: auth.userId,
			apiKeyId: auth.apiKeyId,
			clientId: auth.clientId,
			kind: 'tool_call',
			tool: name,
			status: 'error',
			latencyMs: Date.now() - started,
			meta: { error: err.message, via: UNIFIED_RESOURCE_SERVER },
		});
		if (err.code && typeof err.code === 'number') throw err;
		const { message } = sanitizeToolError(err, { tool: name, server: UNIFIED_RESOURCE_SERVER, log });
		return errorResult(`Error: ${message}`);
	}
}

// The widgets /mcp serves next to its three:// resources: the 3D suite's, since
// every suite tool is on /mcp as well.
const UNIFIED_WIDGETS = Object.freeze({ widgets: THREE_D_VIEW.widgets });
async function initialize(auth, view) {
	if (view) {
		return {
			protocolVersion: PROTOCOL_VERSION,
			serverInfo: view.serverInfo,
			capabilities: { tools: { listChanged: false }, ...(view.widgets?.length ? { resources: { listChanged: false } } : {}), logging: {} },
			instructions: [
				view.instructions,
				auth?.source === 'free' ? `Sign in to make, edit or render models: ${view.endpoint} supports OAuth and API keys.` : '',
			]
				.filter(Boolean)
				.join(' '),
		};
	}
	const { registry } = unified();
	return {
		protocolVersion: PROTOCOL_VERSION,
		serverInfo: SERVER_INFO,
		capabilities: {
			tools: { listChanged: false },
			resources: RESOURCE_CAPABILITIES,
			prompts: PROMPT_CAPABILITIES,
			logging: {},
		},
		instructions: [
			`One endpoint for every three.ws tool (${registry.tools.length} in ${new Set(registry.tools.map((t) => t.group)).size} groups).`,
			'Tools are named <group>_<tool>. Call utility_getting_started first for an overview.',
			'Read and write tools are on by default. Money-moving tools are off until their group is enabled, and each one needs a preview first and an explicit confirm flag.',
			'Live account views are three:// resources; utility_read_resource reads them for clients without a resource reader.',
			auth?.source === 'free' ? `Sign in to unlock the account tools: ${UNIFIED_ENDPOINT} supports OAuth and API keys.` : '',
		]
			.filter(Boolean)
			.join(' '),
	};
}

/**
 * Dispatch one JSON-RPC message. Returns the response object, or null for a
 * notification. A view (api/_mcpall/views.js) serves tools, plus its own
 * ui:// widgets when it declares any: the resources and prompts are account
 * and agent views it does not carry.
 */
export async function dispatch(msg, auth, req, view = null) {
	const id = msg?.id;
	const isNotification = id === undefined;
	try {
		if (!msg || typeof msg !== 'object' || Array.isArray(msg)) throw rpcError(-32600, 'invalid Request');
		if (msg.jsonrpc != null && msg.jsonrpc !== '2.0') throw rpcError(-32600, 'invalid Request');
		const method = msg.method;
		if (method === 'initialize') return ok(id, await initialize(auth, view));
		if (method === 'ping') return ok(id, {});
		if (typeof method === 'string' && method.startsWith('notifications/')) return null;
		if (method === 'tools/list') return ok(id, { tools: await listTools(auth, req, view) });
		if (method === 'tools/call') return ok(id, await callTool(msg.params, auth, req, view));
		// A view with widgets serves them, and nothing else, as resources.
		if (view?.widgets?.length && typeof method === 'string' && method.startsWith('resources/')) {
			if (method === 'resources/list') return ok(id, { resources: viewWidgetList(view) });
			if (method === 'resources/templates/list') return ok(id, { resourceTemplates: [] });
			if (method === 'resources/read') {
				const read = viewWidgetRead(view, msg.params?.uri);
				if (!read) throw rpcError(-32602, `unknown resource: ${msg.params?.uri}`);
				return ok(id, read);
			}
		}
		if (!view && typeof method === 'string' && method.startsWith('resources/')) {
			if (method === 'resources/read') {
				const widget = viewWidgetRead(UNIFIED_WIDGETS, msg.params?.uri);
				if (widget) return ok(id, widget);
			}
			const result = await handleResourceMethod(UNIFIED_RESOURCE_SERVER, method, msg.params, auth, req);
			if (method === 'resources/list' && Array.isArray(result?.resources) && !msg.params?.cursor) {
				return ok(id, { ...result, resources: [...result.resources, ...viewWidgetList(UNIFIED_WIDGETS)] });
			}
			if (result !== undefined) return ok(id, result);
		}
		if (!view && typeof method === 'string' && method.startsWith('prompts/')) {
			const { promptCatalog, rename } = unified();
			const result = handlePromptMethod('mcp', promptCatalog, method, msg.params);
			if (result !== undefined) return ok(id, JSON.parse(JSON.stringify(result), (_k, v) => (typeof v === 'string' ? rename(v) : v)));
		}
		if (method === 'logging/setLevel') return ok(id, {});
		throw rpcError(-32601, `method not found: ${method}`);
	} catch (err) {
		log.warn('rpc_error', { method: msg?.method, code: err.code, message: err.message });
		if (isNotification) return null;
		return { jsonrpc: '2.0', id: id ?? null, error: { code: err.code || -32603, message: err.message || 'internal error', data: err.data } };
	}
}

/**
 * The registry-based price of a batch, for the HTTP layer. A view takes no
 * payment: nothing in it has a price, and a name is free when the view
 * serves it to an anonymous caller.
 */
export function priceOptions(view = null) {
	if (view) {
		return {
			priceForTool: () => null,
			isFreeName: (name) => Boolean(resolveViewTool(view, name)?.isPublic),
		};
	}
	return {
		priceForTool: (name, args) => {
			const t = resolveTool(unified().registry, name);
			return t ? t.price(args || {}) : null;
		},
		isFreeName: (name) => Boolean(resolveTool(unified().registry, name)?.isPublic),
	};
}
