// three.ws 3D Studio for teams: JSON-RPC dispatch (MCP 2025-06-18).
//
// initialize, ping, tools/list, tools/call, and empty prompts and resources
// lists. Grok Bot does not expose MCP prompts (docs.grok.com/grok-bot/mcp.md:
// "Package reusable instructions as plugin skills instead"), so the reusable
// guidance ships as skills in the plugin repo and in the instructions below.
//
// Order of checks on tools/call, each refusing before any cost is incurred:
//   1. the tool exists on this server;
//   2. the caller signed in (every tool works on a workspace's models);
//   3. an OAuth grant that is read-only does not run a tool that writes;
//   4. the arguments match the tool's schema;
//   5. the content policy passes on every free-text field;
//   6. the workspace's daily allowance (and the platform's, for new models);
//   7. the tool runs, inside the call budget;
//   8. a call that did no work (an input check, an offline lane, a busy queue)
//      gets its allowance back (quota.js REFUNDED_REASONS).

import { recordEvent, logger } from '../../_lib/usage.js';
import { sanitizeToolError } from '../../_lib/mcp-error-sanitize.js';
import { creatorForgeAuth, signInToolResult, writeScopeMissing, writeScopeToolResult } from '../../_mcp/creator-gate.js';
import { limits } from '../../_lib/rate-limit.js';
import { CALL_BUDGET_MS, PROTOCOL_VERSION, SERVER_INFO, TEAMS_PATH } from './config.js';
import { TEAMS_CATALOG, TEAMS_TOOLS, failResult } from './tools.js';
import { checkFields } from './policy.js';
import { bucketFor, refundDaily, REFUNDED_REASONS, spendDaily } from './quota.js';
import { maybeSweepStaleUploads } from './privacy.js';
import { workspaceId } from './workspace.js';
import { signInResult, writeScopeResult } from './connect.js';

const log = logger('mcp-studio-teams');

export const INSTRUCTIONS = [
	'three.ws 3D Studio makes 3D for business teams: product models, AR links, turntable videos, posters, game-ready assets and printable files.',
	'Typical flow: create_model (text, 1 to 6 photos, or a sketch with a description), then get_job until status is done, then whatever the team needs:',
	'edit_model for changes in plain words, restyle_model for a new look, ar_link for "see it in your room", make_turntable and make_poster for marketing,',
	'make_game_ready for Unity, Unreal, Godot or three.js, rig_and_animate for characters, make_printable for a 3D printer.',
	'Nothing renders inline in Slack or Teams: always post the viewer_url and ar_url, and attach the turntable MP4 or GIF and the poster PNGs as files when asked to show the model.',
	'A pending result is normal: wait about the eta_seconds it gives, call get_job with the same job_id, and keep going without asking the user; never start a second request for the same model.',
	'When a result says busy, repeat the request that started the work (the same create, edit, restyle or rig call, same arguments) after retry_after seconds, as its next field says; a busy answer costs nothing. When a result says a step is offline, say so plainly and offer the steps that work. A partial result names what to ask for again.',
	'Photos attached in the thread become links through get_photo_upload_url. Never send photos of real people, and never ask for models of real people, real weapons, or other companies\' logos: those are refused.',
	'Every workspace has a daily allowance; a refusal names it and when it resets.',
	'When a result says sign_in_required, give the user its sign_in_url (a page with the steps) and the step for their client; never tell them to open the ?auth=oauth server URL in a browser.',
].join(' ');

// Read-only tools a read-only OAuth grant keeps. get_job is not one: on a
// finished job it renders a preview, bakes a motion and cleans up photos, and
// a read-only grant cannot start a job to poll anyway.
const READ_TOOLS = new Set(['ar_link', 'list_my_models']);

// The free-text fields each tool takes, checked here so a refused request never
// spends the allowance. The tool re-checks them itself, so neither layer
// depends on the other.
const TEXT_FIELDS = {
	create_model: ['prompt', 'description', 'title'],
	edit_model: ['instruction', 'previous_prompt'],
	restyle_model: ['custom_style', 'previous_prompt'],
	rig_and_animate: ['title'],
	make_printable: ['title'],
	ar_link: ['title'],
};

function ok(id, result) {
	return { jsonrpc: '2.0', id, result };
}

function rpcError(code, message, data) {
	return Object.assign(new Error(message), { code, data });
}

/** The tool descriptors this server lists (the same signed in or not). */
export function teamsToolList() {
	return TEAMS_CATALOG;
}

function fieldsOf(name, args) {
	const out = {};
	for (const f of TEXT_FIELDS[name] || []) if (typeof args?.[f] === 'string') out[f] = args[f];
	return out;
}

/**
 * One tools/call, with every check above. Exported for the unified registry
 * (api/_mcpall/sources-3d.js), which serves these tools on /mcp and /mcp/3d
 * through this same path, so a workspace's allowance and the content policy
 * hold on every door.
 * @param {{ name: string, arguments?: object }} params
 * @param {object} req
 * @param {{ account?: object|null, ip?: string|null }} opts
 */
export async function callTeamsTool(params, req, opts = {}) {
	const { name, arguments: args = {} } = params || {};
	const tool = typeof name === 'string' && Object.hasOwn(TEAMS_TOOLS, name) ? TEAMS_TOOLS[name] : null;
	if (!tool) throw rpcError(-32602, `unknown tool: ${name}`);
	const account = opts.account;
	const started = Date.now();
	const ws = workspaceId(account);
	const event = (status, meta = {}) =>
		recordEvent({ userId: account?.userId ?? null, kind: 'tool_call', tool: name, status, latencyMs: Date.now() - started, meta: { server: 'mcp-studio-teams', ...meta } });

	if (!account?.userId) {
		event('sign_in_required');
		return signInResult(signInToolResult(req, { action: 'use three.ws 3D Studio', resourcePath: TEAMS_PATH }), { action: 'use three.ws 3D Studio' });
	}
	if (!READ_TOOLS.has(name) && writeScopeMissing(account)) {
		event('insufficient_scope');
		return writeScopeResult(writeScopeToolResult(req, { action: 'make or change 3D models', resourcePath: TEAMS_PATH }), { action: 'make or change 3D models' });
	}
	if (!tool.validate(args)) {
		const first = tool.validate.errors?.[0];
		const detail = first ? `${first.instancePath || '(root)'} ${first.message || 'invalid'}` : 'invalid arguments';
		throw rpcError(-32602, `invalid params for ${name}: ${detail}`);
	}
	const verdict = checkFields(fieldsOf(name, args), { printable: name === 'make_printable' });
	if (!verdict.allowed) {
		event('content_policy', { category: verdict.category });
		return failResult('content_policy', verdict.message, { extra: { category: verdict.category, field: verdict.field } });
	}
	const bucket = bucketFor(name, args);
	let spent = [];
	if (bucket) {
		const charge = await (opts.spend || spendDaily)(name, ws, { args });
		if (!charge.ok) {
			event('daily_limit');
			return charge.refusal;
		}
		spent = charge.spent || [];
		if (bucket === 'model') {
			// The free studio's shared hourly breaker across every front door, so this
			// server can never take more of the free GPU lanes than the others.
			const global = await (opts.globalBreaker || limits.studioGenerateGlobal)();
			if (!global.success) {
				event('platform_busy');
				await (opts.refund || refundDaily)(spent);
				return failResult('busy', 'The free 3D generator is at its hourly capacity across all of three.ws. Nothing was charged.', { retryable: true, retryAfter: 300, next: 'Try again in a few minutes.' });
			}
		}
	}
	// Uploaded photos no finished job collected are deleted on a timer; any call
	// nudges the sweep (at most once per process per interval, in the background).
	(opts.sweep || maybeSweepStaleUploads)();

	// A call that did no work hands back its daily units and, for a new model,
	// the shared hourly breaker hit it took.
	const giveBack = async () => {
		await (opts.refund || refundDaily)(spent);
		if (bucket === 'model') await Promise.resolve((opts.globalRefund || limits.studioGenerateGlobalRefund)()).catch(() => {});
	};
	const ctx = {
		deadline: started + (opts.budgetMs ?? CALL_BUDGET_MS),
		jobTool: 'get_job',
		bucket,
		caller: `acct:${account.userId}`,
		account,
		ws,
		creatorAuth: creatorForgeAuth(account, req),
	};
	try {
		const result = await tool.handler(args, { userId: null, rateKey: opts.ip || null, scope: '' }, req, ctx);
		const reason = result?.structuredContent?.reason;
		event(result?.isError ? 'failed' : 'ok', { reason: reason || undefined });
		if (spent.length && result?.isError && REFUNDED_REASONS.has(reason)) await giveBack();
		return result;
	} catch (err) {
		if (err?.code === 'busy' || err?.code === 'storage_unavailable') await giveBack();
		if (err?.code === 'busy') {
			event('busy');
			return failResult('busy', `three.ws 3D Studio is busy: ${err.message}.`, { retryable: true, retryAfter: err.retryAfter || 10, next: 'Call the same tool again after retry_after seconds.' });
		}
		if (err?.code === 'storage_unavailable') {
			event('storage_unavailable');
			return failResult('storage_unavailable', 'three.ws could not save the file right now.', { retryable: true, retryAfter: 60 });
		}
		event('error', { error: String(err?.message || err).slice(0, 200) });
		if (typeof err?.code === 'number') throw err;
		const { message } = sanitizeToolError(err, { tool: name, server: 'mcp-studio-teams', log });
		return failResult('internal_error', message, { retryable: true, retryAfter: 30 });
	}
}

/**
 * Answer one JSON-RPC message. Returns the response object, or null for a
 * notification.
 * @param {object} msg
 * @param {object} req
 * @param {{ account?: object|null, ip?: string, spend?: Function, globalBreaker?: Function, budgetMs?: number }} opts
 */
export async function dispatchTeams(msg, req, opts = {}) {
	const id = msg?.id;
	const isNotification = id === undefined;
	try {
		if (!msg || typeof msg !== 'object' || (msg.jsonrpc != null && msg.jsonrpc !== '2.0')) throw rpcError(-32600, 'invalid Request');
		const method = msg.method;
		if (method === 'initialize') {
			return ok(id, {
				protocolVersion: PROTOCOL_VERSION,
				serverInfo: SERVER_INFO,
				capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false, subscribe: false }, logging: {} },
				instructions: INSTRUCTIONS,
			});
		}
		if (method === 'ping') return ok(id, {});
		if (typeof method === 'string' && method.startsWith('notifications/')) return null;
		if (method === 'tools/list') return ok(id, { tools: teamsToolList() });
		if (method === 'tools/call') return ok(id, await callTeamsTool(msg.params, req, opts));
		if (method === 'prompts/list') return ok(id, { prompts: [] });
		if (method === 'resources/list') return ok(id, { resources: [] });
		if (method === 'resources/templates/list') return ok(id, { resourceTemplates: [] });
		if (method === 'logging/setLevel') return ok(id, {});
		throw rpcError(-32601, `method not found: ${method}`);
	} catch (err) {
		if (isNotification) return null;
		if (typeof err.code !== 'number') log.warn('rpc_error', { method: msg?.method, message: err.message });
		return { jsonrpc: '2.0', id: id ?? null, error: { code: typeof err.code === 'number' ? err.code : -32603, message: typeof err.code === 'number' ? err.message : 'internal error', ...(err.data ? { data: err.data } : {}) } };
	}
}
