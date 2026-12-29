// ens_sns_resolve against a fake Solana RPC and a fake facilitator: a .sol name
// is read from the chain, and a lookup that finds nothing is never charged.

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import { getSolDomainKeySync, SOL_SRS_CLASS, SRS_PROGRAM_ID } from '@bonfida/spl-name-service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Keypair } from '@solana/web3.js';

const OWNER_KEY = Keypair.fromSeed(new Uint8Array(32).fill(7)).publicKey;
const OWNER = OWNER_KEY.toBase58();
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

process.env.MCP_SVM_PAYMENT_ADDRESS ||= OWNER;
const { buildServer } = await import('../src/index.js');

// --- fake Solana RPC: one registered name, alice.sol -------------------------

const ALICE = getSolDomainKeySync('alice').pubkey;
// .sol record: tag, class, owner type (0 = wallet), owner, frozen flag, expiry (0 = never).
const record = Buffer.concat([
	Buffer.from([2]),
	SOL_SRS_CLASS.toBuffer(),
	Buffer.from([0]),
	OWNER_KEY.toBuffer(),
	Buffer.alloc(1 + 8),
]);

let rpcDown = false;
const account = (key) =>
	key === ALICE.toBase58()
		? { data: [record.toString('base64'), 'base64'], owner: SRS_PROGRAM_ID.toBase58(), lamports: 1, executable: false, rentEpoch: 0, space: record.length }
		: null;
const RPC = {
	getAccountInfo: ([key]) => ({ context: { slot: 1 }, value: account(key) }),
	getMultipleAccounts: ([keys]) => ({ context: { slot: 1 }, value: keys.map(account) }),
	getProgramAccounts: () => [],
	getTokenLargestAccounts: () => ({ context: { slot: 1 }, value: [] }),
};
const chain = http.createServer((req, res) => {
	let body = '';
	req.on('data', (d) => (body += d));
	req.on('end', () => {
		const { id, method, params } = JSON.parse(body);
		const answer = !rpcDown && RPC[method];
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(
			JSON.stringify({
				jsonrpc: '2.0',
				id,
				...(answer ? { result: answer(params) } : { error: { code: -32601, message: `no ${method}` } }),
			}),
		);
	});
});
await new Promise((r) => chain.listen(0, '127.0.0.1', r));
const RPC_URL = `http://127.0.0.1:${chain.address().port}`;
process.env.SOLANA_RPC_URL = RPC_URL;
delete process.env.SOLANA_RPC_URLS;

// --- fake facilitator ---------------------------------------------------------

let settled = 0;
const FACILITATOR = {
	'/supported': () => ({
		kinds: [{ x402Version: 2, scheme: 'exact', network: SOLANA, extra: { feePayer: OWNER } }],
		extensions: [],
		signers: {},
	}),
	'/verify': () => ({ isValid: true, payer: 'payer' }),
	'/settle': () => {
		settled += 1;
		return { success: true, payer: 'payer', transaction: 'tx', network: SOLANA };
	},
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
	if (String(url).startsWith(RPC_URL)) return realFetch(url, init);
	const answer = FACILITATOR[new URL(url).pathname];
	// Includes the built-in public RPC endpoints, so no test reaches the network.
	if (!answer) return Response.json({ error: 'offline' }, { status: 404 });
	return Response.json(answer());
};

const client = new Client({ name: 'test', version: '1.0.0' });
const [a, b] = InMemoryTransport.createLinkedPair();
await Promise.all([client.connect(a), (await buildServer()).connect(b)]);
test.after(async () => {
	globalThis.fetch = realFetch;
	await client.close();
	chain.closeAllConnections();
	chain.close();
});

async function payFor(name) {
	const params = { name: 'ens_sns_resolve', arguments: { name } };
	const { structuredContent: quote } = await client.callTool(params);
	const before = settled;
	const result = await client.callTool({
		...params,
		_meta: {
			'x402/payment': {
				x402Version: 2,
				accepted: quote.accepts[0],
				resource: quote.resource,
				extensions: quote.extensions,
				payload: { transaction: 'signed' },
			},
		},
	});
	return { result, data: result.structuredContent, charged: settled - before };
}

test('a .sol name resolves to the wallet stored on-chain and settles once', async () => {
	const { result, data, charged } = await payFor('Alice.sol');
	assert.ok(!result.isError, JSON.stringify(result.content));
	assert.equal(data.sns.name, 'alice.sol');
	assert.equal(data.sns.address, OWNER);
	assert.equal(data.sns.favoriteDomain, null);
	assert.deepEqual(data.sns.allDomains, []);
	assert.equal(data.ens, null);
	assert.equal(charged, 1);
});

test('a .sol name nobody registered is not found and is not charged', async () => {
	const { result, data, charged } = await payFor('nobody-has-this.sol');
	assert.equal(result.isError, true);
	assert.equal(data.error, 'not_found');
	assert.equal(charged, 0);
});

test('a failed chain read is reported as one, not as an unregistered name', async () => {
	rpcDown = true;
	try {
		const { result, data, charged } = await payFor('alice.sol');
		assert.equal(result.isError, true);
		assert.equal(data.error, 'lookup_failed');
		assert.equal(charged, 0);
	} finally {
		rpcDown = false;
	}
});

test('text that is not a name is refused before any lookup', async () => {
	const { result, data, charged } = await payFor('not a name');
	assert.equal(result.isError, true);
	assert.equal(data.error, 'invalid_name');
	assert.equal(charged, 0);
});
