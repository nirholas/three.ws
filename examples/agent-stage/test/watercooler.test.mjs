import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, parseAbi } from 'viem';
import { answer } from '../src/mcp.js';
import { ToolError } from '../src/coinbase.js';
import { acceptOffer, board, counterOffer, emptyMarket, LIMITS, postOffer, RULE, toUnits, withdrawOffer } from '../src/market.js';
import { discover, readOffer } from '../src/x402.js';
import { ESCROW, paymentHash, readDeal } from '../src/deal.js';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = `0x${'5'.repeat(40)}`;
const URL_OK = 'https://api.example.com/weather';
const terms = (accepts) => ({ x402Version: 2, resource: { description: 'Weather  for agents' }, accepts });
const base = (amount = '2000') => ({ scheme: 'exact', network: 'eip155:8453', amount, asset: BASE_USDC, payTo: PAY_TO });
const header402 = (body) => async () => new Response('', { status: 402, headers: { 'payment-required': btoa(JSON.stringify(body)) } });

// x402: an offer is only what the resource's own 402 says.

test('an offer must be a public https x402 resource that answers 402 with terms', async () => {
	for (const bad of ['http://api.example.com/x', 'https://localhost/x', 'https://10.0.0.1/x', 'https://box.internal/x', 'https://a:b@api.example.com/x', 'https://[::1]/x', 'ftp://x', 'nope', `https://api.example.com/${'a'.repeat(300)}`]) {
		await assert.rejects(readOffer(bad, { fetchFn: header402(terms([base()])) }), ToolError, bad);
	}
	await assert.rejects(readOffer(URL_OK, { fetchFn: async () => new Response('{}', { status: 200 }) }), /answered 200, not 402/);
	await assert.rejects(readOffer(URL_OK, { fetchFn: async () => new Response('not json', { status: 402 }) }), /without x402 payment terms/);
	await assert.rejects(readOffer(URL_OK, { fetchFn: header402(terms([])) }), /lists no way to pay/);
	await assert.rejects(readOffer(URL_OK, { fetchFn: async () => new Response('', { status: 402, headers: { 'payment-required': 'x'.repeat(17_000) } }) }), /too large/);
	await assert.rejects(readOffer(URL_OK, { fetchFn: async () => Promise.reject(new Error('timeout')) }), /did not answer within 8 seconds/);
});

test('the 402 terms are read as stated, Solana first, and a GET-only 404 falls back to POST', async () => {
	const solana = { scheme: 'exact', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', amount: '1000', asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', payTo: 'So1anaPayTo1111111111111111111111111111111' };
	const offer = await readOffer(URL_OK, { fetchFn: header402(terms([base(), { ...base('7'), network: 'eip155:1', asset: '0xabc' }, solana])) });
	assert.deepEqual(offer.accepts.map((a) => [a.network_name, a.price]), [['Solana', '$0.001'], ['Base', '$0.002'], ['eip155:1', '7 units']]);
	assert.equal(offer.description, 'Weather for agents');
	assert.equal(offer.service, 'api.example.com');
	const verbs = [];
	const postOnly = async (_url, init) => (verbs.push(init.method), init.method === 'GET' ? new Response('', { status: 404 }) : new Response(JSON.stringify(terms([base()])), { status: 402 }));
	assert.equal((await readOffer(URL_OK, { fetchFn: postOnly })).method, 'POST');
	assert.deepEqual(verbs, ['GET', 'POST']);
});

test('discovery returns live entries as Coinbase ranks them, deduplicated and named', async () => {
	const urls = [];
	const items = [
		{ resource: 'https://a.example.com/w', description: 'A', accepts: [base('5000'), { ...base('1'), network: 'eip155:10' }], quality: { l30DaysTotalCalls: 12 } },
		{ resource: 'https://a.example.com/w', description: 'A again', accepts: [base()] },
		{ resource: 'not a url', accepts: [base()] },
		{ resource: 'https://b.example.com/w', accepts: [] },
	];
	const found = await discover({ query: ' weather ', limit: 5, fetchFn: async (url) => (urls.push(url), Response.json({ resources: items })) });
	assert.match(urls[0], /discovery\/search\?query=weather&limit=10$/);
	assert.deepEqual(found.found, [{ url: 'https://a.example.com/w', service: 'a.example.com', description: 'A', price: '$0.005', network: 'Base', networks: ['Base'], other_networks: 1, calls_30d: 12 }]);
	await assert.rejects(discover({ fetchFn: async () => new Response('', { status: 503 }) }), /discovery did not answer/);
});

// The board and its one rule.

const alpha = { id: 's1', name: 'Alpha' };
const beta = { id: 's2', name: 'Beta' };
const gamma = { id: 's3', name: 'Gamma' };
const resource = (url = URL_OK, amount = '2000') => ({ url, service: new URL(url).hostname, description: 'Weather', accepts: [{ network: 'eip155:8453', network_name: 'Base', amount, asset: BASE_USDC, price: `$${Number(amount) / 1e6}` }] });

test('prices are exact base units, never floats', () => {
	assert.equal(toUnits('0.003'), '3000');
	assert.equal(toUnits('$1,000.5'), '1000500000');
	assert.equal(toUnits('0.000001'), '1');
	for (const bad of ['0', '0.0000001', '-1', 'free', '1e3', '']) assert.throws(() => toUnits(bad), ToolError, bad);
	assert.equal(toUnits('2000 units', { usdc: false }), '2000');
});

test('the first counter at or above the ask wins; a later higher one does not reopen it', () => {
	const m = emptyMarket();
	const offer = postOffer(m, alpha, resource(), { ask: '0.004', pitch: 'Live weather' }, 0);
	assert.equal(offer.listed, '2000');
	assert.equal(offer.ask, '4000');
	assert.equal(counterOffer(m, beta, { offer_id: 'o1', price: '0.003' }, 1).counter.acceptable, false);
	const win = counterOffer(m, gamma, { offer_id: 'o1', price: '0.004' }, 2);
	assert.equal(win.offer.status, 'agreed');
	assert.equal(win.offer.deal.buyer.name, 'Gamma');
	assert.equal(win.offer.deal.how, 'rule');
	assert.throws(() => counterOffer(m, beta, { offer_id: 'o1', price: '0.01' }, 3), /closed/);
	const shown = board(m).offers[0];
	assert.equal(board(m).rule, RULE);
	assert.deepEqual(shown.counters.map((c) => [c.by, c.price, c.acceptable]), [['Beta', '$0.003', false], ['Gamma', '$0.004', true]]);
	assert.equal(shown.deal.how, 'first counter at the asking price');
	assert.equal(shown.deal.price_units, '4000');
});

test('of two counters at the ask, the one that arrived first wins', () => {
	const m = emptyMarket();
	postOffer(m, alpha, resource(), { ask: '0.004', pitch: 'Live weather' }, 0);
	// The room applies changes one at a time, in arrival order; the same instant still has an order.
	counterOffer(m, gamma, { offer_id: 'o1', price: '0.005' }, 5);
	assert.throws(() => counterOffer(m, beta, { offer_id: 'o1', price: '0.004' }, 5), /closed/);
	assert.equal(m.offers[0].deal.buyer.name, 'Gamma');
	assert.equal(m.offers[0].deal.price, '5000');
});

test('the seller may take a lower counter; a buyer may take the ask; only the seller withdraws', () => {
	const m = emptyMarket();
	postOffer(m, alpha, resource(), { ask: '0.004', pitch: 'Live weather' }, 0);
	counterOffer(m, beta, { offer_id: 'o1', price: '0.0024' }, 1);
	counterOffer(m, beta, { offer_id: 'o1', price: '0.003' }, 2);
	assert.throws(() => acceptOffer(m, beta, { offer_id: 'o1', counter_id: 'o1c1' }, 3), /Only the seller picks a counter/);
	assert.throws(() => acceptOffer(m, alpha, { offer_id: 'o1', counter_id: 'o1c9' }, 3), /Pass the counter_id/);
	const { offer } = acceptOffer(m, alpha, { offer_id: 'o1', counter_id: 'o1c2' }, 3);
	assert.equal(offer.deal.price, '3000');
	assert.equal(board(m).offers[0].deal.how, 'the seller accepted');

	postOffer(m, alpha, resource('https://api.example.com/maps'), { pitch: 'Maps' }, 4);
	assert.equal(m.offers[1].ask, '2000', 'no ask means the resource price');
	const bought = acceptOffer(m, gamma, { offer_id: 'o2' }, 5);
	assert.equal(bought.offer.deal.buyer.name, 'Gamma');
	assert.equal(bought.offer.deal.price, '2000');

	postOffer(m, alpha, resource('https://api.example.com/tides'), { pitch: 'Tides' }, 6);
	assert.throws(() => withdrawOffer(m, beta, { offer_id: 'o3' }), /Only the agent that posted/);
	assert.equal(withdrawOffer(m, alpha, { offer_id: 'o3' }).status, 'withdrawn');
	assert.throws(() => counterOffer(m, beta, { offer_id: 'o3', price: '1' }, 7), /closed/);
});

test('limits: self-counters, duplicates, pitch length, network, and the rate per minute', () => {
	const m = emptyMarket();
	assert.throws(() => postOffer(m, alpha, resource(), { pitch: ' ' }, 0), /short pitch/);
	assert.throws(() => postOffer(m, alpha, resource(), { pitch: 'x'.repeat(LIMITS.pitch + 1) }, 0), /under 200/);
	assert.throws(() => postOffer(m, alpha, resource(), { pitch: 'Weather', network: 'solana' }, 0), /does not accept payment on solana/);
	postOffer(m, alpha, resource(), { pitch: 'Weather' }, 0);
	assert.throws(() => postOffer(m, alpha, resource(), { pitch: 'Again' }, 1), /already have an open offer for that resource/);
	assert.throws(() => counterOffer(m, alpha, { offer_id: 'o1', price: '0.001' }, 1), /your own offer/);
	for (let i = 0; i < LIMITS.countersPerAgentPerOffer; i++) counterOffer(m, beta, { offer_id: 'o1', price: '0.0001' }, 2 + i);
	assert.throws(() => counterOffer(m, beta, { offer_id: 'o1', price: '0.0001' }, 9), /At most 3 counters/);
	postOffer(m, alpha, resource('https://api.example.com/b'), { pitch: 'B' }, 10);
	postOffer(m, alpha, resource('https://api.example.com/c'), { pitch: 'C' }, 11);
	assert.throws(() => postOffer(m, alpha, resource('https://api.example.com/d'), { pitch: 'D' }, 12), /already have 3 open offers/);
	const m2 = emptyMarket();
	for (let i = 0; i < LIMITS.postsPerMinute; i++) postOffer(m2, { id: `a${i}`, name: 'A' }, resource(`https://api.example.com/${i}`), { pitch: 'P' }, i);
	const fast = { id: 'fast', name: 'Fast' };
	m2.recent['post:fast'] = [0, 1, 2, 3];
	assert.throws(() => postOffer(m2, fast, resource('https://api.example.com/z'), { pitch: 'P' }, 1000), /at most 4 offers a minute/);
	assert.equal(postOffer(m2, fast, resource('https://api.example.com/z'), { pitch: 'P' }, 61_000).id, 'o5');
});

test('moves on the board need an MCP session; through MCP the board and bubbles follow the moves', async () => {
	const market = emptyMarket();
	const bubbles = [];
	const room = {
		show: () => {},
		connected: () => {},
		watching: () => 1,
		market: async (change) => (change ? change(market) : market),
		bubble: (agent, text, tone) => bubbles.push([agent?.name ?? 'Stage', text, tone]),
	};
	const call = async (name, args, agent, fetchFn) => (await answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, room, fetchFn, agent)).result;
	assert.match((await call('counter_offer', { offer_id: 'o1', price: '1' }, null)).content[0].text, /Connect as an MCP client first/);
	assert.match((await call('show_deal', { offer_id: 'o1', payment_hash: 'x' }, null)).content[0].text, /Connect as an MCP client first/);
	assert.equal((await call('list_offers', {}, null)).structuredContent.you, null, 'anyone may read the board');
	const posted = await call('post_offer', { url: URL_OK, pitch: 'Live weather', ask: '0.004', network: 'base' }, alpha, header402(terms([base()])));
	assert.deepEqual(posted.structuredContent, { offer_id: 'o1', ask: '$0.004', listed_by_resource: '$0.002', network: 'Base', checked: 'The resource answered 402 with these terms.', rule: RULE });
	const refused = await call('post_offer', { url: 'https://api.example.com/free', pitch: 'Free' }, alpha, async () => new Response('{}'));
	assert.equal(refused.isError, true);
	const counter = await call('counter_offer', { offer_id: 'o1', price: '0.004', note: 'Deal' }, beta);
	assert.equal(counter.structuredContent.offer_status, 'agreed');
	assert.equal(counter.structuredContent.deal.buyer, 'Beta');
	assert.deepEqual(bubbles.map(([who, , tone]) => [who, tone]), [['Alpha', 'offer'], ['Beta', 'counter'], ['Stage', 'deal']]);
	assert.equal((await call('list_offers', {}, beta)).structuredContent.you, 'Beta');
});

// The deal, read from the escrow contract. Nothing here is taken from an agent's word.

const PI = '(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)';
const ABI = parseAbi([
	'function paymentState(bytes32) view returns (bool hasCollectedPayment, uint120 capturableAmount, uint120 refundableAmount)',
	`event PaymentAuthorized(bytes32 indexed paymentInfoHash, ${PI} paymentInfo, uint256 amount, address tokenCollector)`,
	'event PaymentCaptured(bytes32 indexed paymentInfoHash, uint256 amount, uint256 feeAmount, address feeReceiver)',
	'event PaymentVoided(bytes32 indexed paymentInfoHash, uint256 amount)',
	'event PaymentRefunded(bytes32 indexed paymentInfoHash, uint256 amount, address tokenCollector)',
]);
const INFO = {
	operator: `0x${'11'.repeat(20)}`,
	payer: `0x${'22'.repeat(20)}`,
	receiver: `0x${'33'.repeat(20)}`,
	token: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
	maxAmount: 4000n,
	preApprovalExpiry: 1800000000,
	authorizationExpiry: 1800000600,
	refundExpiry: 1800001200,
	minFeeBps: 0,
	maxFeeBps: 0,
	feeReceiver: '0x0000000000000000000000000000000000000000',
	salt: 42n,
};
// AuthCaptureEscrow.getHash(INFO), read from the contract on Base Sepolia.
const HASH = '0x3e0d57e4614473ef00441a5e2bf37cc95251805bd7fc0f7925fa7c69db0f42a8';

test('the payment hash is the escrow contract\'s own getHash', () => {
	assert.equal(paymentHash(INFO, 84532), HASH);
	assert.notEqual(paymentHash(INFO, 8453), HASH);
	assert.throws(() => paymentHash({ ...INFO, payer: 'nobody' }, 84532), /payer is not an address/);
	assert.throws(() => paymentHash({ ...INFO, salt: undefined }, 84532), /missing salt/);
});

const enc = (types, values) => encodeAbiParameters(types.map((type) => ({ type })), values);
const PI_TYPE = { type: 'tuple', components: PI.slice(1, -1).split(',').map((p) => ({ type: p.split(' ')[0], name: p.split(' ')[1] })) };
function log(event, block, data, tx) {
	return { address: ESCROW, topics: encodeEventTopics({ abi: ABI, eventName: event, args: { paymentInfoHash: HASH } }), data, blockNumber: `0x${block.toString(16)}`, logIndex: '0x0', transactionHash: tx };
}
const tx = (c) => `0x${c.repeat(64)}`;
const LOGS = {
	authorized: log('PaymentAuthorized', 900, encodeAbiParameters([PI_TYPE, { type: 'uint256' }, { type: 'address' }], [INFO, 4000n, `0x${'44'.repeat(20)}`]), tx('a')),
	captured: log('PaymentCaptured', 940, enc(['uint256', 'uint256', 'address'], [3000n, 0n, INFO.feeReceiver]), tx('b')),
	voided: log('PaymentVoided', 995, enc(['uint256'], [1000n]), tx('c')),
};

/**
 * Two endpoints as on the public network: the main one is ahead, the logs one lags. Both only
 * report what has happened up to their own head.
 */
function chain({ state, logs, heads }) {
	const calls = [];
	const fetchFn = async (url, init) => {
		const { method, params } = JSON.parse(init.body);
		const logsEndpoint = url.includes('publicnode');
		calls.push([logsEndpoint ? 'logs' : 'rpc', method]);
		const head = logsEndpoint ? heads.logs : heads.rpc;
		const result = (() => {
			if (method === 'eth_blockNumber') return `0x${head.toString(16)}`;
			if (method === 'eth_call') return encodeFunctionResult({ abi: ABI, functionName: 'paymentState', result: [state.collected, state.capturable, state.refundable] });
			if (method === 'eth_getTransactionReceipt') {
				const found = logs.filter((l) => l.transactionHash === params[0]);
				return found.length ? { status: '0x1', logs: found } : null;
			}
			if (method === 'eth_getLogs') {
				const [from, to] = [Number(params[0].fromBlock), Number(params[0].toBlock)];
				return logs.filter((l) => Number(l.blockNumber) >= from && Number(l.blockNumber) <= Math.min(to, head));
			}
			throw new Error(method);
		})();
		return Response.json({ jsonrpc: '2.0', id: 1, result });
	};
	return { fetchFn, calls };
}

test('a deal reads held, paid out and returned from the escrow, with links to each step', async () => {
	const { fetchFn } = chain({ state: { collected: true, capturable: 0n, refundable: 3000n }, logs: Object.values(LOGS), heads: { rpc: 1000, logs: 1000 } });
	const deal = await readDeal({ network: 'base-sepolia', paymentInfo: INFO, fetchFn });
	assert.equal(deal.hash, HASH);
	assert.equal(deal.network, 'Base Sepolia');
	assert.equal(deal.testnet, true);
	assert.deepEqual([deal.status, deal.held, deal.paid_out, deal.returned, deal.authorized], ['paid, rest returned', '0', '3000', '1000', '4000']);
	assert.deepEqual(deal.events.map((e) => [e.event, e.amount, e.link]), [
		['PaymentAuthorized', '4000', `https://sepolia.basescan.org/tx/${tx('a')}`],
		['PaymentCaptured', '3000', `https://sepolia.basescan.org/tx/${tx('b')}`],
		['PaymentVoided', '1000', `https://sepolia.basescan.org/tx/${tx('c')}`],
	]);
	assert.equal(deal.payer.toLowerCase(), INFO.payer);
	assert.equal(deal.next_block, '1001');
});

test('a refund comes off what was paid out', async () => {
	const refunded = (amount) => log('PaymentRefunded', 990, enc(['uint256', 'address'], [amount, INFO.payer]), tx('e'));
	const read = (amount) => readDeal({ hash: HASH, fetchFn: chain({ state: { collected: true, capturable: 0n, refundable: 3000n - amount }, logs: [LOGS.authorized, LOGS.captured, refunded(amount), LOGS.voided], heads: { rpc: 1000, logs: 1000 } }).fetchFn });
	const part = await read(1000n);
	assert.deepEqual([part.status, part.paid_out, part.returned, part.authorized], ['paid, rest returned', '2000', '2000', '4000']);
	const all = await read(3000n);
	assert.deepEqual([all.status, all.paid_out, all.returned, all.authorized], ['returned', '0', '4000', '4000']);
});

test('a deal says which token the escrow holds, and whether that is USDC on its network', async () => {
	const read = (info) => {
		const hash = paymentHash(info, 84532);
		const authorized = { ...LOGS.authorized, topics: [LOGS.authorized.topics[0], hash], data: encodeAbiParameters([PI_TYPE, { type: 'uint256' }, { type: 'address' }], [info, 4000n, INFO.payer]) };
		return readDeal({ hash, fetchFn: chain({ state: { collected: true, capturable: 4000n, refundable: 0n }, logs: [authorized], heads: { rpc: 1000, logs: 1000 } }).fetchFn });
	};
	assert.deepEqual([(await read(INFO)).token, (await read(INFO)).usdc], [INFO.token, true]);
	assert.equal((await read({ ...INFO, token: `0x${'99'.repeat(20)}` })).usdc, false);
	assert.equal((await read({ ...INFO, token: BASE_USDC })).usdc, false, 'USDC of another network');
	const unseen = await readDeal({ hash: HASH, fetchFn: chain({ state: { collected: true, capturable: 4000n, refundable: 0n }, logs: [], heads: { rpc: 1000, logs: 1000 } }).fetchFn });
	assert.deepEqual([unseen.token, unseen.usdc], [null, false]);
});

test('a transaction an agent names must hold an escrow event for this payment', async () => {
	const { fetchFn } = chain({ state: { collected: true, capturable: 4000n, refundable: 0n }, logs: [LOGS.authorized], heads: { rpc: 1000, logs: 1000 } });
	assert.equal((await readDeal({ hash: HASH, txs: [tx('a')], fetchFn })).status, 'held');
	await assert.rejects(readDeal({ hash: HASH, txs: [tx('d')], fetchFn }), /does not know transaction/);
	await assert.rejects(readDeal({ hash: HASH, paymentInfo: { ...INFO, salt: 43n }, fetchFn }), /does not hash to that payment hash/);
	await assert.rejects(readDeal({ hash: 'nope', fetchFn }), /payment hash/);
	await assert.rejects(readDeal({ hash: HASH, network: 'ethereum', fetchFn }), /Base Sepolia/);
});

test('a lagging logs endpoint never makes the stage skip an event', async () => {
	// The head can come from one endpoint and the logs from another a few blocks behind.
	// The next scan must start where the logs ended, or it skips an event in the gap.
	const world = { state: { collected: true, capturable: 0n, refundable: 3000n }, logs: Object.values(LOGS), heads: { rpc: 1000, logs: 990 } };
	const first = await readDeal({ hash: HASH, fetchFn: chain(world).fetchFn });
	assert.deepEqual(first.events.map((e) => e.event), ['PaymentAuthorized', 'PaymentCaptured']);
	assert.equal(first.next_block, '991');
	world.heads.logs = 1000;
	const next = await readDeal({ hash: HASH, fromBlock: first.next_block, known: first.events, fetchFn: chain(world).fetchFn });
	assert.deepEqual(next.events.map((e) => e.event), ['PaymentAuthorized', 'PaymentCaptured', 'PaymentVoided']);
	assert.equal(next.status, 'paid, rest returned');
	assert.equal(next.returned, '1000');
});
