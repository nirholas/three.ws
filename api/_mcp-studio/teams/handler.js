// HTTP transport for three.ws 3D Studio for teams (Streamable HTTP, MCP 2025-06-18).
//
//   POST     JSON-RPC (one message or a batch of up to 16), answered as JSON
//   GET      405: this server opens no server-initiated stream. A browser GET
//            (Accept has text/html, not text/event-stream) or `?connect` gets
//            the "How to connect" page (./connect.js) instead.
//   OPTIONS  CORS preflight
//
// Authentication is the studio's (../handler.js signedInAccount): a three.ws
// OAuth 2.1 access token for this resource (or the platform resource), or a
// three.ws connector API key, as the bearer. `?auth=oauth` on the URL makes an
// anonymous request answer 401 with the RFC 9728 challenge, which is what starts
// OAuth in Grok Bot and every other MCP client; the plain URL answers anonymous
// discovery (initialize, tools/list) so a directory can read the tool list, and
// every tool call then answers with how to sign in. The signed-in account is the
// workspace.
//
// Limits: a transport cap per workspace (per IP for anonymous discovery), the
// per-account request cap every MCP server shares, and the per-workspace daily
// allowances in ./quota.js, applied per tool call in ./dispatch.js.

import { cors, wrap, readJson, rateLimited } from '../../_lib/http.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import { issueSession, trackMcp } from '../../_lib/mcp-clients.js';
import { sendRpcResponses } from '../../_lib/mcp-rpc-response.js';
import { signedInAccount } from '../handler.js';
import { PROTOCOL_VERSION, TEAMS_PATH } from './config.js';
import { dispatchTeams } from './dispatch.js';
import { sendConnectPage, wantsConnectPage } from './connect.js';

const MAX_BATCH = 16;

function rpcError(res, status, code, message) {
	res.statusCode = status;
	res.setHeader('content-type', 'application/json; charset=utf-8');
	res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }));
}

/**
 * The request handler. `deps` lets tests replace the network-bound pieces
 * (account lookup, limits, dispatch options) without touching the protocol.
 */
export function teamsHandler(deps = {}) {
	const signIn = deps.signedInAccount || signedInAccount;
	const transportCap = deps.transportCap || ((ip) => limits.studioIp(ip));
	const accountCap = deps.accountCap || ((userId) => limits.mcpUser(userId));
	const preAuthCap = deps.preAuthCap || ((ip) => limits.studioTeamsAddress(ip));
	return wrap(async (req, res) => {
		if (cors(req, res, { methods: 'GET,HEAD,POST,OPTIONS', origins: '*', payments: false })) return;
		if (wantsConnectPage(req)) return sendConnectPage(res);
		if (req.method === 'GET' || req.method === 'HEAD') {
			res.statusCode = 405;
			res.setHeader('vary', 'Accept');
			res.setHeader('allow', 'POST, OPTIONS');
			res.setHeader('content-type', 'application/json; charset=utf-8');
			res.end(JSON.stringify({ error: 'method_not_allowed', error_description: 'POST JSON-RPC to this MCP endpoint' }));
			return;
		}
		if (req.method !== 'POST') return rpcError(res, 405, -32600, 'method not supported');

		const ip = clientIp(req);

		let body;
		try {
			body = await readJson(req, 1_000_000);
		} catch (err) {
			return rpcError(res, err.status || 400, -32700, err.message || 'invalid JSON');
		}
		const batch = Array.isArray(body) ? body : [body];
		if (batch.length === 0) return rpcError(res, 400, -32600, 'empty batch');
		if (batch.length > MAX_BATCH) return rpcError(res, 400, -32600, `batch too large (max ${MAX_BATCH})`);

		// Before any token is checked: a generous per-address cap, so a flood of
		// junk bearers cannot run unbounded token checks and database lookups.
		const address = await preAuthCap(ip);
		if (!address.success) return rateLimited(res, address, 'too many requests to three.ws 3D Studio from this address; slow down and retry shortly');

		const signed = await signIn(req, res, TEAMS_PATH);
		if (signed.refused) return;
		const account = signed.account;
		// The transport cap keys on the workspace once there is one. Every Grok
		// Bot user reaches us from the same shared egress, so a per-IP cap would
		// throttle every team together; only anonymous discovery keys on the IP.
		const transport = await transportCap(account ? `acct:${account.userId}` : ip);
		if (!transport.success) return rateLimited(res, transport, 'too many requests to three.ws 3D Studio; slow down and retry shortly');
		if (account) {
			const capped = await accountCap(account.userId);
			if (!capped.success) return rateLimited(res, capped, 'too many requests for this three.ws account; slow down and retry shortly');
		}

		const issuedSessionId = issueSession(res, body, 'tms');
		const responses = [];
		for (const msg of batch) {
			const r = await dispatchTeams(msg, req, { account, ip, ...(deps.dispatchOptions || {}) });
			if (r !== null) responses.push(r);
		}
		res.setHeader('mcp-protocol-version', PROTOCOL_VERSION);
		sendRpcResponses(res, body, responses);
		if (!deps.skipTracking) trackMcp({ surface: 'mcp-studio-teams', req, body, responses, auth: account, issuedSessionId });
	});
}
