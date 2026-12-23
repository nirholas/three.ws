// The three.ws 3D suite MCP server, Streamable HTTP transport (MCP 2025-06-18,
// JSON-RPC 2.0). Served at https://three.ws/mcp/3d and /api/mcp/3d: every 3D
// tool in the unified registry (api/_mcpall/views.js THREE_D_VIEW) behind one
// endpoint and one sign-in, under each tool's own name.
//
// It differs from /mcp (api/mcp/all.js) in two ways. It lists only the 3D
// tools. And it takes a three.ws account only, never a payment: an
// unauthenticated MCP client is answered 401 with the OAuth challenge for this
// resource, a payment header is ignored, and no tool carries a price. A
// signed-in account runs every tool operator-funded, inside the same per-IP and
// per-account rate limits as /mcp and the generation quota each tool's own
// server applies.
//
// POST: JSON-RPC (single or batch). GET: the OAuth challenge, or 405 for a
// signed-in caller (the view has no resource stream). DELETE: end the
// (stateless) session.

import { cors, readJson, wrap } from '../_lib/http.js';
import { extractBearer, authenticateBearer } from '../_lib/auth.js';
import { acceptedAudiences, mcpResourceFor } from '../_lib/mcp-resources.js';
import { issueSession, trackMcp } from '../_lib/mcp-clients.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { priceBatch, isDiscoveryOnlyBatch } from '../_lib/mcp-batch-price.js';
import { send401, sendJsonRpcError, handleTerminate, isMcpProtocolClient } from '../_mcp/auth.js';
import { PROTOCOL_VERSION, dispatch, priceOptions } from '../_mcpall/server.js';
import { THREE_D_VIEW } from '../_mcpall/views.js';
import { sendRpcResponses } from '../_lib/mcp-rpc-response.js';

const VIEW = THREE_D_VIEW;
const BATCH_CAP = 32;
const SIGN_IN = 'sign in to three.ws so this connector can make and edit 3D models for your account';

/**
 * The caller's principal: a verified account, an anonymous caller (only for a
 * batch the view serves without an account), or null once a 401 has been sent.
 */
async function principal(req, res, body) {
	const bearer = extractBearer(req);
	if (bearer) {
		const auth = await authenticateBearer(bearer, { audience: acceptedAudiences(mcpResourceFor(VIEW.path)) });
		if (!auth) {
			send401(res, 'missing or invalid access token', { req, resourcePath: VIEW.path });
			return null;
		}
		return auth;
	}
	// Anonymous: the free calls (catalog search, docs, job status), and the
	// discovery handshake for a plain HTTP client such as a registry crawler.
	// An MCP protocol client is refused here even on initialize, because an MCP
	// client starts OAuth only when the server answers 401.
	const { allFree } = priceBatch(body, priceOptions(VIEW));
	if (allFree || (isDiscoveryOnlyBatch(body) && !isMcpProtocolClient(req))) {
		return { userId: null, rateKey: null, scope: '', source: 'free' };
	}
	send401(res, SIGN_IN, { req, resourcePath: VIEW.path });
	return null;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,HEAD,POST,DELETE,OPTIONS', origins: '*', payments: false })) return;

	if (req.method === 'GET' || req.method === 'HEAD') {
		const bearer = extractBearer(req);
		const auth = bearer ? await authenticateBearer(bearer, { audience: acceptedAudiences(mcpResourceFor(VIEW.path)) }) : null;
		if (!auth) return send401(res, bearer ? 'missing or invalid access token' : SIGN_IN, { req, resourcePath: VIEW.path });
		res.statusCode = 405;
		res.setHeader('allow', 'POST, DELETE');
		return res.end();
	}
	if (req.method === 'DELETE') return handleTerminate(req, res, { resourcePath: VIEW.path });
	if (req.method !== 'POST') return send401(res, 'method not supported', { req, resourcePath: VIEW.path });

	const body = await readJson(req, 2_000_000);
	const auth = await principal(req, res, body);
	if (!auth) return;

	const ipRl = await limits.mcpIp(clientIp(req));
	if (!ipRl.success) {
		return sendJsonRpcError(res, null, -32000, 'rate_limited', { retry_after: Math.ceil((ipRl.reset - Date.now()) / 1000) });
	}
	const userRl = await limits.mcpUser(auth.userId || auth.rateKey || clientIp(req));
	if (!userRl.success) {
		return sendJsonRpcError(res, null, -32000, 'rate_limited', { retry_after: Math.ceil((userRl.reset - Date.now()) / 1000) });
	}

	const batch = Array.isArray(body) ? body : [body];
	if (batch.length > BATCH_CAP) return sendJsonRpcError(res, null, -32600, `batch too large (max ${BATCH_CAP})`);

	const responses = [];
	for (const msg of batch) {
		const r = await dispatch(msg, auth, req, VIEW);
		if (r !== null) responses.push(r);
	}

	res.setHeader('mcp-protocol-version', PROTOCOL_VERSION);
	const issuedSessionId = issueSession(res, body);
	sendRpcResponses(res, body, responses);
	trackMcp({ surface: 'mcp-3d-suite', req, body, responses, auth, issuedSessionId });
});
