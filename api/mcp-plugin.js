// The three.ws plugin server: crypto, wallets and 3D for assistants.
//
//   POST /api/mcp-plugin  JSON-RPC (initialize, tools/list, tools/call, resources/*)
//
// This is the server behind the plugin package in chatgpt-plugin/three-ws. It
// takes no credential: every tool reads public data. It is separate from
// /api/mcp-chatgpt, which makes 3D models for a signed-in account, so a change
// to either one cannot alter what the other publishes.

import { cors, readJson, wrap } from './_lib/http.js';
import { sendRpcResponses } from './_lib/mcp-rpc-response.js';
import { clientIp, limits } from './_lib/rate-limit.js';
import { chatgptSubject } from './_mcp-studio/handler.js';
import { PROTOCOL_VERSION, dispatch } from './_mcp-plugin/dispatch.js';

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

	// Everyone using an assistant reaches us from that assistant's few addresses,
	// so the per-person limit uses the anonymous subject the host sends. The wider
	// limit on the address still bounds someone who invents subjects.
	const ip = clientIp(req);
	const subject = chatgptSubject(body);
	const [person, address] = await Promise.all([limits.pluginCaller(subject ? `sub:${subject}` : `ip:${ip}`), limits.pluginAddress(ip)]);
	const denied = !person.success ? person : !address.success ? address : null;
	if (denied) {
		const wait = Math.max(1, Math.ceil((Number(denied.reset) - Date.now()) / 1000)) || 60;
		res.setHeader('retry-after', String(wait));
		return refuse(res, 429, -32000, `Too many requests. Try again in ${wait} seconds.`);
	}

	const responses = (await Promise.all(batch.map((msg) => dispatch(msg)))).filter(Boolean);
	res.setHeader('mcp-protocol-version', PROTOCOL_VERSION);
	sendRpcResponses(res, body, responses);
});
