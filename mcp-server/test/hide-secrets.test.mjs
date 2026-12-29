// The operator's RPC key must never reach the client. A local server stands in
// for an RPC provider that rejects every request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { hideSecrets, withHiddenSecrets } from '../src/lib/hide-secrets.js';
import { makeEvmProvider } from '../src/lib/evm-rpc.js';
import { getAgenCClient } from '../src/tools/agenc-client.js';

const KEY = 'operator-key-0123456789abcdef';

const rpc = createServer((req, res) => {
	res.writeHead(401, { 'content-type': 'text/plain' }).end(`bad key in ${req.url}`);
});
await new Promise((resolve) => rpc.listen(0, '127.0.0.1', resolve));
test.after(() => rpc.close());
const origin = `http://127.0.0.1:${rpc.address().port}`;

test('RPC addresses are cut to their origin and secrets are replaced', () => {
	const env = {
		SOLANA_RPC_URLS: `https://a.example/v2/${KEY}, https://b.example/?api-key=${KEY}`,
		HELIUS_API_KEY: 'helius-0123456789',
		MCP_SVM_PAYMENT_ADDRESS: 'PayToAddress111111111111',
	};
	const out = hideSecrets(
		{
			list: [`https://a.example/v2/${KEY}`, `https://b.example/?api-key=${KEY}`],
			text: `401 for key ${KEY} and helius-0123456789`,
			payTo: 'PayToAddress111111111111',
			count: 3,
			none: null,
		},
		env,
	);
	assert.deepEqual(out, {
		list: ['https://a.example', 'https://b.example'],
		text: '401 for key [hidden] and [hidden]',
		payTo: 'PayToAddress111111111111',
		count: 3,
		none: null,
	});
});

test('public RPC addresses and results without secrets are left alone', () => {
	const env = { SOLANA_RPC_URL: 'https://api.mainnet-beta.solana.com' };
	const value = { source: 'https://api.mainnet-beta.solana.com', ok: true };
	assert.deepEqual(hideSecrets(value, env), value);
});

test('an error without a secret is passed on unchanged', async () => {
	const err = new TypeError('plain');
	await assert.rejects(withHiddenSecrets(async () => { throw err; })(), (e) => e === err);
});

const reads = {
	// Chain 31337 has no built-in endpoint, so nothing else can answer.
	ethers: ['MCP_EVM_RPC_31337', () => makeEvmProvider(31337).getBlockNumber()],
	AgenC: ['AGENC_RPC_URL', () => getAgenCClient('mainnet').connection.getSlot()],
};

for (const [name, [variable, read]] of Object.entries(reads)) {
	test(`a failed read through ${name} does not show the key`, async (t) => {
		const before = process.env[variable];
		process.env[variable] = `${origin}/v2/${KEY}`;
		t.after(() => {
			if (before === undefined) delete process.env[variable];
			else process.env[variable] = before;
		});
		await assert.rejects(read, (e) => e.message.includes(KEY), 'the library no longer shows the address');
		await assert.rejects(withHiddenSecrets(read), (e) => !e.message.includes(KEY) && e.message.includes('401'));
	});
}

test('the AgenC client does not hand out its address', () => {
	assert.deepEqual(Object.keys(getAgenCClient('mainnet')).sort(), ['cluster', 'connection', 'program', 'programId']);
});
