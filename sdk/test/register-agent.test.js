/**
 * registerAgent(): IPFS pinning and its order relative to the on-chain mint.
 *
 * The wallet and the pinning service are fakes that share one ordered log.
 */

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import { registerAgent } from '../src/erc8004/registry.js';
import { IDENTITY_REGISTRY_ABI } from '../src/erc8004/abi.js';
import { fakeWallet } from './fake-wallet.js';

const registry = new Interface(IDENTITY_REGISTRY_ABI);
const originalFetch = globalThis.fetch;
const agent = { name: 'My Agent', description: 'Does things', endpoint: 'https://myapp.example' };

let log;
let pins;
let wallet;
let pinAnswer; // body of a successful upload, given its number
let failPin; // number of the upload that fails, counting from 1

beforeEach(() => {
	log = [];
	pins = [];
	pinAnswer = (n) => ({ IpfsHash: `cid-${n}` });
	failPin = 0;
	wallet = fakeWallet({
		log,
		logsFor: (tx) =>
			registry.parseTransaction(tx).name === 'register'
				? [registry.encodeEventLog('Registered', [7n, 'ipfs://x', tx.from])]
				: [],
	});
	globalThis.window = { ethereum: wallet.ethereum };
	globalThis.fetch = async (url, { headers, body }) => {
		log.push('pin');
		const file = body.get('file');
		pins.push({ url: String(url), headers, text: await file.text() });
		if (pins.length === failPin) return new Response('no credit', { status: 402 });
		return Response.json(pinAnswer(pins.length));
	};
});
after(() => {
	delete globalThis.window;
	globalThis.fetch = originalFetch;
});

const calls = () => wallet.sent.map((tx) => registry.parseTransaction(tx));

test('pins to Pinata and mints with metadata that is already pinned', async () => {
	const result = await registerAgent({ ...agent, apiToken: 'jwt' });

	assert.deepEqual(log, ['pin', 'transaction', 'pin', 'transaction']);
	for (const pin of pins) {
		assert.equal(pin.url, 'https://api.pinata.cloud/pinning/pinFileToIPFS');
		assert.equal(pin.headers.Authorization, 'Bearer jwt');
	}
	const [mint, update] = calls();
	assert.equal(mint.name, 'register');
	assert.equal(mint.args[0], 'ipfs://cid-1');
	assert.equal(update.name, 'setAgentURI');
	assert.deepEqual([...update.args], [7n, 'ipfs://cid-2']);

	const [first, final] = pins.map((pin) => JSON.parse(pin.text));
	assert.equal(first.name, 'My Agent');
	assert.deepEqual(first.registrations, []);
	assert.equal(final.registrations[0].agentId, 7);
	assert.equal(result.agentId, 7);
	assert.equal(result.registrationCID, 'cid-2');
});

test('sends no transaction without a pinning token', async () => {
	await assert.rejects(registerAgent(agent), /API token/);
	assert.deepEqual(log, []);
});

test('sends no transaction when the metadata cannot be pinned', async () => {
	failPin = 1;
	await assert.rejects(registerAgent({ ...agent, apiToken: 'jwt' }), /402.*no credit/);
	assert.deepEqual(log, ['pin']);
});

test('sends no transaction when the pinning service answers without a CID', async () => {
	for (const body of [{}, { error: 'quota' }, { IpfsHash: null }, { IpfsHash: '' }, null]) {
		pinAnswer = () => body;
		await assert.rejects(registerAgent({ ...agent, apiToken: 'jwt' }), /did not return a CID/);
	}
	assert.equal(calls().length, 0);
});

test('a failure after the mint reports the agent that now exists', async () => {
	failPin = 2;
	await assert.rejects(registerAgent({ ...agent, apiToken: 'jwt' }), (err) => {
		assert.equal(err.agentId, 7);
		assert.match(err.txHash, /^0x[0-9a-f]{64}$/);
		assert.match(err.message, /Agent 7 is registered/);
		return true;
	});
	assert.equal(calls().length, 1);
});
