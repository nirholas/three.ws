// Runs agent_reputation and the hire reputation reads against a fake chain that
// answers only the calls the ERC-8004 reference contracts answer (the ABI in
// packages/agent-3d) and a fake payment facilitator. No network, no wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Interface, toBeHex, zeroPadValue } from 'ethers';

import {
	IDENTITY_REGISTRY_ABI,
	REGISTRY_DEPLOYMENTS,
	REPUTATION_REFERENCE_ABI,
} from '../../packages/agent-3d/src/erc8004/abi.js';
import { buildServer } from '../src/index.js';
import { rankCandidates, readAgentReputation } from '../src/lib/agent-registry.js';
import { BUILTIN_RPCS } from '../src/lib/evm-rpc.js';

const REGISTRY = REGISTRY_DEPLOYMENTS[8453];
const OWNER = '0x1111111111111111111111111111111111111111';
const EMPTY_WALLET = '0x2222222222222222222222222222222222222222';
const CLIENTS = [
	'0x3333333333333333333333333333333333333333',
	'0x4444444444444444444444444444444444444444',
];

// --- fake chain -------------------------------------------------------------

const identity = new Interface(IDENTITY_REGISTRY_ABI);
const reputation = new Interface(REPUTATION_REFERENCE_ABI);

// agentId → [value, valueDecimals] the summary reports. #9 has no feedback, and
// #404 is not registered.
const SUMMARIES = { 1: [8750n, 2], 2: [-40n, 0], 3: [560n, 0] };
let ownerOfFails = false;
let logsFail = false;
let extraLogs = [];
let chainDown = false;

const IDENTITY_CALLS = {
	balanceOf: ([owner]) => [owner === OWNER ? 1n : 0n],
	ownerOf: ([id]) => id !== 404n && [OWNER],
	tokenURI: ([id]) => id !== 404n && ['ipfs://agent'],
};
const REPUTATION_CALLS = {
	getClients: ([id]) => [SUMMARIES[id] ? CLIENTS : []],
	getSummary: ([id, clients]) => {
		assert.deepEqual([...clients], CLIENTS); // the contract reverts on an empty list
		return [2n, ...SUMMARIES[id]];
	},
};

function ethCall({ to, data }) {
	const isIdentity = to.toLowerCase() === REGISTRY.identityRegistry.toLowerCase();
	const iface = isIdentity ? identity : reputation;
	const fn = iface.parseTransaction({ data });
	const answer = fn && (isIdentity ? IDENTITY_CALLS : REPUTATION_CALLS)[fn.name]?.(fn.args);
	return answer ? iface.encodeFunctionResult(fn.name, answer) : null;
}

const FEEDBACK = reputation.getEvent('NewFeedback');
const FEEDBACK_LOG = {
	address: REGISTRY.reputationRegistry,
	...reputation.encodeEventLog(FEEDBACK, [
		1n, CLIENTS[0], 1n, 8750n, 2, 'starred', 'starred', '', '', 'ipfs://feedback', `0x${'00'.repeat(32)}`,
	]),
	blockNumber: '0x10',
	blockHash: `0x${'aa'.repeat(32)}`,
	transactionHash: `0x${'bb'.repeat(32)}`,
	transactionIndex: '0x0',
	logIndex: '0x0',
	removed: false,
};

function feedbackLogs(topics) {
	if (topics[0] !== FEEDBACK.topicHash) return [];
	return [FEEDBACK_LOG, ...extraLogs].filter((log) => !topics[1] || log.topics[1] === topics[1]);
}

function answerRpc({ id, method, params }) {
	const ok = (result) => ({ jsonrpc: '2.0', id, result });
	const fail = (error) => ({ jsonrpc: '2.0', id, error });
	if (method === 'eth_chainId') return ok('0x2105');
	if (method === 'eth_blockNumber') return ok('0x20');
	if (method === 'eth_getLogs') {
		return logsFail ? fail({ code: -32600, message: 'block range too large' }) : ok(feedbackLogs(params[0].topics));
	}
	if (method === 'eth_call') {
		if (ownerOfFails && params[0].data.startsWith(identity.getFunction('ownerOf').selector)) {
			return fail({ code: -32005, message: 'rate limited' });
		}
		const result = ethCall(params[0]);
		return result ? ok(result) : fail({ code: 3, message: 'execution reverted', data: '0x' });
	}
	return fail({ code: -32601, message: `unexpected ${method}` });
}

const chain = http.createServer((req, res) => {
	let body = '';
	req.on('data', (d) => (body += d));
	req.on('end', () => {
		res.writeHead(chainDown ? 401 : 200, { 'content-type': 'application/json' });
		const rpc = JSON.parse(body);
		res.end(JSON.stringify(Array.isArray(rpc) ? rpc.map(answerRpc) : answerRpc(rpc)));
	});
});
await new Promise((r) => chain.listen(0, '127.0.0.1', r));

// The fake is the only endpoint, so nothing can fail over to a public one.
for (const id of Object.keys(BUILTIN_RPCS)) BUILTIN_RPCS[id] = [];
process.env.MCP_AGENT_REP_RPC_8453 = `http://127.0.0.1:${chain.address().port}/key-abc123`;

// --- fake facilitator -------------------------------------------------------

let settled = 0;
const FACILITATOR = {
	'/supported': () => ({
		kinds: [
			{
				x402Version: 2,
				scheme: 'exact',
				network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
				extra: { feePayer: OWNER },
			},
		],
		extensions: [],
		signers: {},
	}),
	'/verify': () => ({ isValid: true, payer: 'payer' }),
	'/settle': () => {
		settled += 1;
		return { success: true, payer: 'payer', transaction: 'tx', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' };
	},
};
// The three.ws routes agent_hire uses. The agent id is its ERC-8004 agentId.
let hired = 0;
function threeWs(path) {
	if (path === '/api/agents/talk') {
		hired += 1;
		return () => ({ ok: true, agentName: 'Agent', response: 'done', model: 'fake' });
	}
	const id = path.match(/^\/api\/agents\/(\d+)$/)?.[1];
	return id && (() => ({ agent: { id, name: 'Agent', erc8004_agent_id: id, chain_id: 8453 } }));
}
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
	const { pathname } = new URL(url);
	const answer = FACILITATOR[pathname] || threeWs(pathname);
	if (!answer) throw new Error(`unexpected request to ${url}`);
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

// Ask, pay the quoted requirement, and report what came back and what settled.
async function payFor(args, name = 'agent_reputation') {
	const params = { name, arguments: args };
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

test('reads the summary and feedback of an agentId and settles once', async () => {
	const { result, data, charged } = await payFor({ address: '1' });
	assert.ok(!result.isError, JSON.stringify(result.content));
	assert.deepEqual(data.reputation, {
		average: 87.5,
		count: '2',
		clientCount: 2,
		summaryValue: '8750',
		summaryValueDecimals: 2,
	});
	assert.equal(data.identity.owner, OWNER);
	assert.equal(data.identity.uri, 'ipfs://agent');
	assert.equal(data.events.events.length, 1);
	assert.deepEqual(data.events.events[0], {
		kind: 'feedback',
		blockNumber: 16,
		txHash: `0x${'bb'.repeat(32)}`,
		client: CLIENTS[0],
		feedbackIndex: '1',
		value: 87.5,
		tag1: 'starred',
		tag2: '',
		endpoint: '',
		uri: 'ipfs://feedback',
	});
	assert.equal(charged, 1);
});

test('an agent without feedback has a count of zero and no average', async () => {
	const { result, data } = await payFor({ address: '9' });
	assert.ok(!result.isError, JSON.stringify(result.content));
	assert.equal(data.reputation.count, '0');
	assert.equal(data.reputation.average, null);
});

test('an agentId nobody registered is reported and is not charged', async () => {
	const { result, data, charged } = await payFor({ address: '404' });
	assert.equal(result.isError, true);
	assert.equal(data?.error, 'agent_not_registered');
	assert.match(data.message, /404/);
	assert.equal(charged, 0);
});

test('an unreadable owner only fails the lookup when there is no feedback to return', async () => {
	ownerOfFails = true;
	try {
		const unrated = await payFor({ address: '9' });
		assert.equal(unrated.data?.error, 'reputation_unavailable');
		assert.equal(unrated.charged, 0);
		const rated = await payFor({ address: '1' });
		assert.equal(rated.data.reputation.average, 87.5);
		assert.equal(rated.data.identity.owner, null);
		assert.equal(rated.charged, 1);
	} finally {
		ownerOfFails = false;
	}
});

test('a wallet that holds an agent gets an unavailable result and is not charged', async () => {
	for (const address of [OWNER, `eip155:8453:${OWNER}`]) {
		const { result, data, charged } = await payFor({ address });
		assert.equal(result.isError, true);
		assert.equal(data?.error, 'wallet_lookup_unavailable');
		assert.match(data.message, /agentId/);
		assert.equal(charged, 0);
	}
});

test('a wallet that holds no agent is told so and is not charged', async () => {
	const { data, charged } = await payFor({ address: EMPTY_WALLET });
	assert.equal(data.error, 'no_agent_registered_for_wallet');
	assert.equal(charged, 0);
});

test('an unreadable registry gives an unavailable result, without the endpoint URL or a charge', async () => {
	chainDown = true;
	try {
		for (const address of ['1', OWNER]) {
			const { result, data, charged } = await payFor({ address });
			assert.equal(result.isError, true);
			assert.equal(data?.error, 'reputation_unavailable');
			assert.doesNotMatch(JSON.stringify(result), /key-abc123/);
			assert.equal(charged, 0);
		}
	} finally {
		chainDown = false;
	}
});

test('a refused event scan is reported and leaves the summary intact', async () => {
	logsFail = true;
	try {
		const { result, data } = await payFor({ address: '1' });
		assert.ok(!result.isError, JSON.stringify(result.content));
		assert.equal(data.reputation.average, 87.5);
		assert.equal(data.events.events, null);
		assert.ok(data.events.error);
	} finally {
		logsFail = false;
	}
});

test('a feedback entry that cannot be decoded is marked and keeps the others', async () => {
	const later = { ...FEEDBACK_LOG, blockNumber: '0x11' };
	const starred = Buffer.from('starred').toString('hex');
	extraLogs = [
		// tag1 is not valid UTF-8.
		{ ...later, transactionHash: `0x${'cc'.repeat(32)}`, data: later.data.replace(starred, 'ff41fe41ff41fe') },
		// The data is cut short.
		{ ...later, transactionHash: `0x${'dd'.repeat(32)}`, data: later.data.slice(0, 66) },
	];
	assert.notEqual(extraLogs[0].data, later.data);
	try {
		const { result, data } = await payFor({ address: '1' });
		assert.ok(!result.isError, JSON.stringify(result.content));
		assert.equal(data.events.error, undefined);
		const unreadable = { kind: 'feedback', blockNumber: 17, error: 'this entry could not be decoded' };
		assert.deepEqual(data.events.events.slice(0, 2), [
			{ ...unreadable, txHash: `0x${'cc'.repeat(32)}` },
			{ ...unreadable, txHash: `0x${'dd'.repeat(32)}` },
		]);
		assert.equal(data.events.events.length, 3);
		assert.equal(data.events.events[2].tag1, 'starred');
	} finally {
		extraLogs = [];
	}
});

test('hire reputation is the average on the -1 to 1 scale the floor uses', async () => {
	const read = (erc8004_agent_id, chain_id = 8453) => readAgentReputation({ erc8004_agent_id, chain_id });
	assert.equal((await read('1')).average, 0.875);
	assert.equal((await read('1')).count, 2);
	assert.equal((await read('2')).average, -0.4);
	assert.equal((await read('9')).average, null);
	// Not a rating out of 100, so there is nothing to compare with a floor.
	assert.equal(await read('3'), null);
	// Agent 1 on a chain this server cannot read is not agent 1 on Base.
	assert.equal(await read('1', 84532), null);
});

test('discovery ranks a well rated agent above a badly rated one', async () => {
	const row = (id, erc8004_agent_id) => ({ id, name: id, erc8004_agent_id, chain_id: 8453 });
	const ranked = await rankCandidates({ task: 'anything', candidates: [row('bad', '2'), row('good', '1')] });
	assert.deepEqual(ranked.map((c) => c.agentId), ['good', 'bad']);
});

test('agent_hire applies any non-zero default floor, and a caller can override it', async () => {
	const hire = async (floor, agentId, args = {}) => {
		process.env.MCP_AGENT_HIRE_MIN_REPUTATION = floor;
		const before = hired;
		const { data, charged } = await payFor({ agentId, message: 'hello', ...args }, 'agent_hire');
		assert.equal(hired - before, charged);
		return data.error || (charged ? 'hired' : 'not charged');
	};
	try {
		// Agent 1 averages 0.875, agent 2 averages -0.4, agent 9 has no feedback.
		assert.equal(await hire('-0.2', '2'), 'reputation_below_threshold');
		assert.equal(await hire('-0.2', '9'), 'reputation_unavailable');
		assert.equal(await hire('-0.2', '1'), 'hired');
		assert.equal(await hire('-0.5', '2'), 'hired');
		assert.equal(await hire('0.5', '2'), 'reputation_below_threshold');
		assert.equal(await hire('0', '2'), 'hired');
		assert.equal(await hire('-0.2', '2', { minReputation: -0.5 }), 'hired');
	} finally {
		delete process.env.MCP_AGENT_HIRE_MIN_REPUTATION;
	}
});
