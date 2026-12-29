// The shop as an MCP server, so an outside assistant can buy from it.
// Streamable HTTP transport, stateless: each POST gets one JSON answer.
// These tools are for shoppers. They can only sell what is in the catalog at its price.

import { CoinbaseError } from './coinbase.js';

const VERSIONS = ['2025-06-18', '2025-03-26'];

const TOOLS = [
	{
		name: 'list_products',
		description: 'List everything the shop sells, with product codes and prices.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: { title: 'List products', readOnlyHint: true, openWorldHint: false },
	},
	{
		name: 'create_checkout',
		description:
			'Create a Coinbase payment link for one product. This does not move money: the shopper opens the link and pays. Show them the url exactly as returned.',
		inputSchema: {
			type: 'object',
			properties: {
				sku: { type: 'string', description: 'Product code from list_products.' },
				quantity: { type: 'integer', minimum: 1, maximum: 20, default: 1 },
			},
			required: ['sku'],
			additionalProperties: false,
		},
		annotations: { title: 'Create checkout', readOnlyHint: false, destructiveHint: false, openWorldHint: true },
	},
	{
		name: 'get_checkout',
		description: 'Check whether a checkout has been paid. Only paid: true means the money arrived.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'string', description: 'The id create_checkout returned.' } },
			required: ['id'],
			additionalProperties: false,
		},
		annotations: { title: 'Check payment', readOnlyHint: true, openWorldHint: true },
	},
];

export function createMcp(shop) {
	const run = {
		list_products: () => ({ shop: shop.name, currency: shop.currency, products: shop.products() }),
		create_checkout: ({ sku, quantity }) => shop.buy({ sku, quantity }),
		get_checkout: ({ id }) => shop.status(id),
	};

	/** @returns {Promise<object | null>} a JSON-RPC answer, or null for a notification */
	return async function handle(message) {
		const { id, method, params } = message || {};
		const fail = (code, text) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: text } });
		const ok = (result) => ({ jsonrpc: '2.0', id, result });

		if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request');
		if (id === undefined) return null;
		if (method === 'ping') return ok({});
		if (method === 'tools/list') return ok({ tools: TOOLS });
		if (method === 'initialize') {
			const asked = params?.protocolVersion;
			return ok({
				protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
				capabilities: { tools: {} },
				serverInfo: { name: 'coinbase-checkout-agent', version: '0.1.0' },
			});
		}
		if (method !== 'tools/call') return fail(-32601, `Unknown method ${method}`);
		// An array holding a tool name would match below, but not the create limit in app.js.
		if (typeof params?.name !== 'string' || !Object.hasOwn(run, params.name)) return fail(-32602, 'Unknown tool');
		try {
			const result = await run[params.name](params.arguments ?? {});
			return ok({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result });
		} catch (err) {
			if (!(err instanceof CoinbaseError)) throw err;
			return ok({ content: [{ type: 'text', text: err.message }], isError: true });
		}
	};
}
