import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { buildServer } from '../src/index.js';
import { PAID_TOOL_NAME, PAID_TOOL_PRICE } from '../src/tools.js';

/** Connect a real MCP client to the real server over an in-memory transport pair. */
async function connect() {
	const server = buildServer();
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'test-client', version: '0.0.0' }, { capabilities: {} });
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	return { client, close: () => Promise.all([client.close(), server.close()]) };
}

test('registers exactly one free tool and one paid tool', async () => {
	const { client, close } = await connect();
	try {
		const { tools } = await client.listTools();
		assert.deepEqual(tools.map((t) => t.name).sort(), ['getting_started', PAID_TOOL_NAME].sort());

		const paidTool = tools.find((t) => t.name === PAID_TOOL_NAME);
		assert.match(paidTool.description, /USDC on Solana/);
		assert.ok(paidTool.description.includes(PAID_TOOL_PRICE), 'the price belongs in the description');
		assert.equal(paidTool.annotations.readOnlyHint, true);
		assert.equal(paidTool.annotations.destructiveHint, false);
		assert.ok(paidTool.inputSchema.properties.url, 'the paid tool takes a url');
	} finally {
		await close();
	}
});

test('the free tool answers with prices and the payment flow, with no payment', async () => {
	const { client, close } = await connect();
	try {
		const result = await client.callTool({ name: 'getting_started', arguments: {} });
		const payload = JSON.parse(result.content[0].text);

		assert.equal(payload.payment.protocol, 'x402');
		assert.equal(payload.payment.asset, 'USDC');
		assert.equal(payload.payment.network, 'solana mainnet');
		assert.equal(payload.payment.flow.length, 3);

		const paidEntry = payload.tools.find((t) => t.name === PAID_TOOL_NAME);
		assert.equal(paidEntry.price, PAID_TOOL_PRICE);
		assert.ok(
			payload.tools.some((t) => t.price === 'free'),
			'the free tool lists itself as free',
		);
		assert.ok(payload.limits.maxModelBytes > 0);
	} finally {
		await close();
	}
});

/** A facilitator on this machine that offers Solana, so quoting a price needs no network. */
async function startFacilitator() {
	const facilitator = createServer((_req, res) => {
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' }], extensions: [], signers: {} }));
	});
	await new Promise((resolve) => facilitator.listen(0, '127.0.0.1', resolve));
	return facilitator;
}

test('an unpaid call to the paid tool never returns an inspection report', async () => {
	const facilitator = await startFacilitator();
	process.env.X402_FACILITATOR_URL = `http://127.0.0.1:${facilitator.address().port}`;
	process.env.X402_PAY_TO_SOLANA = 'THREEsynthetic11111111111111111111111111111';
	const { client, close } = await connect();
	try {
		const result = await client.callTool({
			name: PAID_TOOL_NAME,
			arguments: { url: 'https://three.ws/avatars/cesium-man.glb' },
		});
		const text = result.content[0].text;
		assert.ok(!text.includes('"triangles"'), 'an unpaid call must not leak the paid report');
		assert.equal(result.isError, true);
		const quote = JSON.parse(text);
		assert.equal(quote.accepts[0].amount, '2000');
		assert.equal(quote.accepts[0].payTo, process.env.X402_PAY_TO_SOLANA);
	} finally {
		await close();
		facilitator.closeAllConnections();
		facilitator.close();
	}
});
