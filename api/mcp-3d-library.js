// The three.ws 3D Library server: public-domain 3D objects, 3D file checks and
// sign language for assistants.
//
//   POST /api/mcp-3d-library  JSON-RPC (initialize, tools/list, tools/call, resources/*)
//
// It takes no credential. This exact address is hashed into the views' origin
// (_mcp-3d-library/widgets.js), so do not move it or add a second one.

import { cors, readJson, wrap } from './_lib/http.js';
import { sendRpcResponses } from './_lib/mcp-rpc-response.js';
import { clientIp, limits } from './_lib/rate-limit.js';
import { PROTOCOL_VERSION, dispatch } from './_mcp-3d-library/dispatch.js';

const MAX_BATCH = 16;

function refuse(res, status, code, message) {
	res.statusCode = status;
	res.setHeader('content-type', 'application/json; charset=utf-8');
	res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }));
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS', origins: '*', payments: false })) return;
	if (req.method !== 'POST') {
		res.setHeader('allow', 'POST, OPTIONS');
		return refuse(res, 405, -32600, 'Send JSON-RPC with POST.');
	}
	let body;
	try {
		body = await readJson(req, 200_000);
	} catch (err) {
		return refuse(res, err.status || 400, -32700, 'That is not valid JSON.');
	}
	const batch = Array.isArray(body) ? body : [body];
	if (!batch.length || batch.length > MAX_BATCH) return refuse(res, 400, -32600, `Send 1 to ${MAX_BATCH} messages at a time.`);

	// Claude calls from its own few addresses and sends no code for the person, so
	// a per-person limit here would be one limit shared by everyone using it.
	const address = await limits.libraryAddress(clientIp(req));
	if (!address.success) {
		const wait = Math.max(1, Math.ceil((Number(address.reset) - Date.now()) / 1000)) || 60;
		res.setHeader('retry-after', String(wait));
		return refuse(res, 429, -32000, `Too many requests. Try again in ${wait} seconds.`);
	}

	const responses = (await Promise.all(batch.map((msg) => dispatch(msg)))).filter(Boolean);
	res.setHeader('mcp-protocol-version', PROTOCOL_VERSION);
	sendRpcResponses(res, body, responses);
});
