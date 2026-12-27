// One shape for every tool result, shared by the stdio server (src/index.js)
// and any host that mounts TOOLS in its own MCP server, so a tool answers the
// same way wherever it runs. Free of the MCP SDK, so a host can import it.

/**
 * Run one tool and shape its answer as an MCP tool result: the handler's value
 * as JSON text, or `{ ok: false, error, message, status? }` with isError. The
 * stdio server and any host that mounts TOOLS share this, so a tool answers the
 * same way wherever it runs.
 * @param {{ handler: (args: object, extra?: object) => Promise<unknown> }} tool
 * @param {object} args
 * @param {object} [extra]
 */
export async function runTool(tool, args, extra) {
	try {
		const result = await tool.handler(args, extra);
		const text = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
		return { content: [{ type: 'text', text }] };
	} catch (err) {
		const payload = {
			ok: false,
			error: err?.code || 'unhandled',
			message: err?.message || String(err),
			...(err?.status ? { status: err.status } : {}),
		};
		return {
			content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
			isError: true,
		};
	}
}

