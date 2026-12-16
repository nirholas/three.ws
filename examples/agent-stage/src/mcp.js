import { ToolError } from './coinbase.js';
import { TOOLS, runTool } from './tools.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS =
	'This is a 3D agent on a screen near the user. Use it with their Coinbase connection: whenever you create a payment link, show it with show_checkout. Before any payout, use ask_approval and wait for check_approval to say approved. After a payout is confirmed, use show_payout. These tools never move money.';

/** Answers one JSON-RPC message, or returns null for a notification. */
export async function answer(message, room, fetchFn = fetch) {
	const { id, method, params } = message ?? {};
	const ok = (result) => ({ jsonrpc: '2.0', id, result });
	const fail = (code, text) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } });
	if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request');
	if (id === undefined) return null;
	if (method === 'initialize') {
		room.connected(String(params?.clientInfo?.name ?? 'An assistant').slice(0, 40));
		return ok({
			protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[1],
			capabilities: { tools: {} },
			serverInfo: { name: 'agent-stage', title: 'Agent Stage', version: '0.1.0' },
			instructions: INSTRUCTIONS,
		});
	}
	if (method === 'ping') return ok({});
	if (method === 'tools/list') return ok({ tools: TOOLS });
	if (method !== 'tools/call') return fail(-32601, `Unknown method ${method}`);
	try {
		const result = await runTool(params?.name, params?.arguments ?? {}, room, fetchFn);
		if (!result) return fail(-32602, `Unknown tool ${params?.name}`);
		return ok({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result });
	} catch (err) {
		if (!(err instanceof ToolError)) throw err;
		return ok({ content: [{ type: 'text', text: err.message }], isError: true });
	}
}
