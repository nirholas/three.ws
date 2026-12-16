// The JSON-RPC server the view-only directory listings share.
//
// Each listing (/api/mcp-plugin, /api/mcp-3d-library) passes its own tools,
// views and wording. What a directory reviews about behaviour lives here: inputs
// are checked, a failed call answers with a sentence the person can act on and
// never with upstream detail, and nothing about the person is recorded.

import Ajv from 'ajv';
import addFormats from 'ajv-formats';

import { logger, recordEvent } from '../_lib/usage.js';
import { PluginToolError } from './kit.js';
import { WIDGET_MIME } from './widgets.js';

export const PROTOCOL_VERSION = '2025-06-18';

const ajv = new Ajv({ allErrors: false, useDefaults: true, coerceTypes: true, strict: false });
addFormats(ajv);

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const failure = (message) => ({ content: [{ type: 'text', text: message }], isError: true });

class RpcError extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

function argumentProblem(validate) {
	const e = validate.errors?.[0];
	const field = (e?.instancePath || '').replace(/^\//, '').replace(/\//g, '.') || e?.params?.missingProperty || e?.params?.additionalProperty;
	if (e?.keyword === 'required') return `"${field}" is needed.`;
	if (e?.keyword === 'additionalProperties') return `"${field}" is not an option here.`;
	if (e?.keyword === 'enum') return `"${field}" must be one of: ${e.params.allowedValues.join(', ')}.`;
	return field ? `"${field}" ${e.message}.` : 'Those options are not valid.';
}

/**
 * @param {object} o
 * @param {string} o.label the name this server is counted and logged under
 * @param {{ name: string, title: string, version: string }} o.info
 * @param {string} o.instructions
 * @param {object[]} o.tools
 * @param {Record<string, object>} o.widgets
 * @param {(tool: object) => object} o.describeTool one tool as tools/list publishes it
 * @param {(widget: object) => object} o.widgetMeta
 * @param {() => void} [o.onConnect] runs when an assistant connects or lists tools
 */
export function createServer({ label, info, instructions, tools, widgets, describeTool, widgetMeta, onConnect = () => {} }) {
	const byName = new Map(tools.map((t) => [t.name, { ...t, validate: ajv.compile(t.inputSchema) }]));
	const catalog = tools.map(describeTool);
	const log = logger(label);

	async function callTool(params) {
		const tool = typeof params?.name === 'string' ? byName.get(params.name) : null;
		if (!tool) throw new RpcError(-32602, 'That tool does not exist on this server.');
		const args = { ...(params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) };
		if (!tool.validate(args)) return failure(argumentProblem(tool.validate));
		const started = Date.now();
		// Counts calls, speed and errors per tool. Arguments, addresses and any id for
		// the person are left out on purpose; the privacy policy says so.
		const record = (status) => recordEvent({ kind: 'tool_call', tool: tool.name, status, latencyMs: Date.now() - started, meta: { server: label } });
		try {
			const { data, text } = await tool.run(args);
			record('ok');
			return { content: [{ type: 'text', text }], structuredContent: data };
		} catch (err) {
			record('error');
			if (err instanceof PluginToolError) return failure(err.message);
			log.warn('tool_failed', { tool: tool.name, message: err?.message });
			return failure('Something went wrong on our side. Try again in a minute.');
		}
	}

	const resource = (w) => ({ uri: w.uri, name: w.name, title: w.title, description: w.description, mimeType: WIDGET_MIME, _meta: widgetMeta(w) });

	/** Answer one JSON-RPC message, or null for a notification. */
	async function dispatch(msg) {
		const id = msg?.id;
		if (id === undefined && typeof msg?.method === 'string') return null;
		try {
			if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') throw new RpcError(-32600, 'Invalid request.');
			switch (msg.method) {
				case 'initialize':
					onConnect();
					return ok(id, {
						protocolVersion: PROTOCOL_VERSION,
						serverInfo: info,
						capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
						instructions,
					});
				case 'ping':
					return ok(id, {});
				case 'tools/list':
					onConnect();
					return ok(id, { tools: catalog });
				case 'tools/call':
					return ok(id, await callTool(msg.params));
				case 'resources/list':
					return ok(id, { resources: Object.values(widgets).map(resource) });
				case 'resources/templates/list':
					return ok(id, { resourceTemplates: [] });
				case 'resources/read': {
					const w = Object.values(widgets).find((x) => x.uri === msg.params?.uri);
					if (!w) throw new RpcError(-32002, 'That resource does not exist.');
					return ok(id, { contents: [{ uri: w.uri, mimeType: WIDGET_MIME, text: w.html, _meta: widgetMeta(w) }] });
				}
				default:
					throw new RpcError(-32601, 'That method is not supported.');
			}
		} catch (err) {
			if (!(err instanceof RpcError)) log.warn('rpc_failed', { method: msg?.method, message: err?.message });
			return { jsonrpc: '2.0', id: id ?? null, error: { code: err instanceof RpcError ? err.code : -32603, message: err instanceof RpcError ? err.message : 'Internal error.' } };
		}
	}

	return { dispatch, toolCatalog: () => catalog };
}
