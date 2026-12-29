import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, parseAbi } from 'viem';

// The room runs in a Durable Object. Here it gets an empty base class and storage in memory.
registerHooks({
	resolve: (name, context, next) => (name === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx) { this.ctx = ctx; } }', shortCircuit: true } : next(name, context)),
});
const { Room } = await import('../src/room.js');
const { ESCROW, paymentHash } = await import('../src/deal.js');
const { board, postOffer, counterOffer, withdrawOffer, LIMITS } = await import('../src/market.js');
const { runTool } = await import('../src/tools.js');

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

function newRoom() {
	const kept = new Map();
	const sent = [];
	const alarms = [];
	const storage = {
		get: async (key) => structuredClone(Array.isArray(key) ? new Map(key.filter((k) => kept.has(k)).map((k) => [k, kept.get(k)])) : kept.get(key)),
		put: async (key, value) => void (typeof key === 'string' ? kept.set(key, structuredClone(value)) : Object.entries(key).forEach(([k, v]) => kept.set(k, structuredClone(v)))),
		delete: async (key) => kept.delete(key),
		setAlarm: async (at) => void alarms.push(at),
	};
	const screen = { readyState: WebSocket.OPEN, send: (data) => sent.push(JSON.parse(data)) };
	return { room: new Room({ storage, getWebSockets: () => [screen] }), screen, sent, alarms };
}

const seller = { id: 's1', name: 'Alpha' };
const buyer = { id: 's2', name: 'Beta' };
const other = { id: 's3', name: 'Gamma' };
const HASH = `0x${'1'.repeat(64)}`;
const PAYER = `0x${'22'.repeat(20)}`;
const RECEIVER = `0x${'33'.repeat(20)}`;
const deal = (over = {}) => ({ hash: HASH, network: 'Base Sepolia', chain_id: 84532, testnet: true, token: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', usdc: true, payer: PAYER, receiver: RECEIVER, status: 'held', held: '4000', paid_out: '0', returned: '0', authorized: '4000', state: { collected: true, capturable: '4000', refundable: '0' }, events: [], next_block: '1001', ...over });

const resource = (n) => ({ url: `https://api.example.com/${n}`, service: 'api.example.com', description: 'Weather', accepts: [{ network: 'eip155:8453', network_name: 'Base', amount: '4000', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', price: '$0.004' }] });
async function agreed(room, count = 1) {
	await room.market((m) => {
		for (let n = 1; n <= count; n++) {
			postOffer(m, seller, resource(n), { pitch: 'Live weather' });
			counterOffer(m, buyer, { offer_id: `o${n}`, price: '0.004' });
		}
	});
}
const settlement = async (room, n = 0) => (await room.market()).offers[n].deal.settlement;

test('only the buyer or the seller attaches a settlement, and a call without a session is neither', async () => {
	const { room } = newRoom();
	await agreed(room);
	await assert.rejects(room.attachDeal('o1', deal(), null), /Only the buyer or the seller/);
	await assert.rejects(room.attachDeal('o1', deal(), other), /Only the buyer or the seller/);
	assert.equal(await settlement(room), null);
	assert.deepEqual(await room.attachDeal('o1', deal(), buyer), { id: 'o1', matches: true, also_claimed_by: [] });
});

test('a settlement matches only in the offer\'s token, and for the price', async () => {
	const { room } = newRoom();
	await agreed(room);
	assert.equal((await room.attachDeal('o1', deal({ usdc: false, token: `0x${'9'.repeat(40)}` }), buyer)).matches, false);
	assert.equal((await settlement(room)).right_token, false);
	assert.equal((await room.attachDeal('o1', deal({ held: '3999' }), buyer)).matches, false);
	assert.equal((await room.attachDeal('o1', deal({ held: '0', returned: '4000', status: 'returned' }), buyer)).matches, false, 'money that went back settles nothing');
	assert.equal((await room.attachDeal('o1', deal({ held: '1000', paid_out: '3000' }), buyer)).matches, true);
	assert.deepEqual([(await settlement(room)).payer, (await settlement(room)).receiver], [PAYER, RECEIVER], 'the board can show who pays whom');
});

const shown = async (room) => board(await room.market()).offers.map((o) => o.deal.settlement && [o.deal.settlement.matches, o.deal.settlement.also_claimed_by]);

test('a payment named by two offers counts for neither, whoever came first', async () => {
	const { room } = newRoom();
	await agreed(room, 2);
	assert.equal((await room.attachDeal('o2', deal(), buyer)).matches, true);
	assert.deepEqual(await room.attachDeal('o1', deal(), seller), { id: 'o1', matches: null, also_claimed_by: ['o2'] });
	assert.deepEqual(await shown(room), [[null, ['o2']], [null, ['o1']]]);
	await room.attachDeal('o2', deal({ hash: `0x${'2'.repeat(64)}` }), buyer);
	assert.deepEqual(await shown(room), [[null, ['o2']], [true, []]], 'the first payment was linked to both');
	await room.attachDeal('o2', deal({ held: '3999' }), buyer);
	assert.deepEqual((await shown(room))[0], [true, []], 'a claim the payment does not cover takes nothing away');
	await room.attachDeal('o2', deal({ hash: `0x${'2'.repeat(64)}` }), buyer);
	assert.deepEqual(await shown(room), [[null, ['o2']], [true, []]]);
});

test('a payment stays linked to the offer it settled when that offer names another one', async () => {
	const { room } = newRoom();
	await agreed(room, 2);
	assert.equal((await room.attachDeal('o1', deal(), buyer)).matches, true);
	const unknown = deal({ hash: `0x${'e'.repeat(64)}`, token: null, usdc: false, status: 'not found', held: '0' });
	assert.equal((await room.attachDeal('o1', unknown, buyer)).matches, false);
	assert.deepEqual(await room.attachDeal('o2', deal(), buyer), { id: 'o2', matches: null, also_claimed_by: ['o1'] });
	assert.deepEqual(await shown(room), [[false, []], [null, ['o1']]]);
	await room.attachDeal('o2', unknown, buyer);
	assert.deepEqual(await room.attachDeal('o1', deal(), buyer), { id: 'o1', matches: null, also_claimed_by: ['o2'] });
});

test('a payment that never settled an offer is free for another one', async () => {
	const { room } = newRoom();
	await agreed(room, 2);
	await room.attachDeal('o1', deal({ token: null, usdc: false, held: '4000' }), buyer);
	await room.attachDeal('o1', deal({ held: '3999' }), buyer);
	await room.attachDeal('o1', deal({ hash: `0x${'2'.repeat(64)}` }), buyer);
	assert.deepEqual(await room.attachDeal('o2', deal(), buyer), { id: 'o2', matches: true, also_claimed_by: [] });
});

test('a payment stays linked to the offer it settled when that offer leaves the board', async () => {
	const { room } = newRoom();
	await agreed(room);
	await room.attachDeal('o1', deal(), buyer);
	await room.market((m) => {
		for (let n = 0; n <= LIMITS.keepClosed; n++) {
			const agent = { id: `x${n}`, name: `X${n}` };
			withdrawOffer(m, agent, { offer_id: postOffer(m, agent, resource(n), { pitch: 'p' }).id });
		}
	});
	const id = await room.market((m) => {
		const offer = postOffer(m, seller, resource(2), { pitch: 'Again' });
		counterOffer(m, buyer, { offer_id: offer.id, price: '0.004' });
		return offer.id;
	});
	assert.equal((await room.market()).offers.some((o) => o.id === 'o1'), false);
	assert.deepEqual(await room.attachDeal(id, deal(), buyer), { id, matches: null, also_claimed_by: ['o1'] });
});

test('every offer that names a payment follows it', async () => {
	const { room } = newRoom();
	await agreed(room, 2);
	await room.showDeal(deal(), await room.attachDeal('o1', deal(), buyer));
	await room.showDeal(paid('4000'), await room.attachDeal('o2', paid('4000'), buyer));
	assert.deepEqual([(await settlement(room)).status, (await settlement(room, 1)).status], ['paid', 'paid']);
});

test('a payment in a token the stage has not seen is unknown, not wrong', async () => {
	const { room } = newRoom();
	await agreed(room);
	const unseen = deal({ token: null, usdc: false, payer: null, receiver: null });
	assert.equal((await room.attachDeal('o1', unseen, buyer)).matches, null);
	assert.equal((await settlement(room)).right_token, null);
	assert.equal((await room.attachDeal('o1', { ...unseen, held: '3999' }, buyer)).matches, false);
	assert.equal((await room.attachDeal('o1', deal(), buyer)).matches, true, 'linking it again with its terms settles it');
});

test('show_deal asks for the terms when it cannot see the token, and remembers them once it has', async () => {
	const { room } = newRoom();
	await agreed(room);
	escrow({ refundable: 4000n });
	const first = await runTool('show_deal', { payment_hash: HASH, offer_id: 'o1' }, room, fetch, buyer);
	assert.match(first.next, /payment_info, or with the authorize transaction/);
	await room.showDeal(paid('4000'), null);
	const again = await runTool('show_deal', { payment_hash: HASH, offer_id: 'o1' }, room, fetch, buyer);
	assert.deepEqual([again.matches_agreed_price, again.paid_out, again.next], [true, '4000', undefined]);
	assert.deepEqual(await room.knownDeal(HASH, 8453), {}, 'a hash belongs to one chain');
	assert.deepEqual(await room.knownDeal('constructor', 84532), {});
});

const ABI = parseAbi(['function paymentState(bytes32) view returns (bool, uint120, uint120)', 'event PaymentRefunded(bytes32 indexed paymentInfoHash, uint256 amount, address tokenCollector)']);
function escrow({ refundable, logs = [], head = '0x7d0' }) {
	globalThis.fetch = async (_url, init) => {
		const { method } = JSON.parse(init.body);
		const result = { eth_blockNumber: head, eth_getLogs: logs, eth_call: encodeFunctionResult({ abi: ABI, functionName: 'paymentState', result: [true, 0n, refundable] }) }[method];
		return Response.json({ jsonrpc: '2.0', id: 1, result });
	};
}
const refund = { address: ESCROW, topics: encodeEventTopics({ abi: ABI, eventName: 'PaymentRefunded', args: { paymentInfoHash: HASH } }), data: encodeAbiParameters([{ type: 'uint256' }, { type: 'address' }], [4000n, PAYER]), blockNumber: '0x7d0', logIndex: '0x0', transactionHash: `0x${'d'.repeat(64)}` };
const authorized = { kind: 'held', event: 'PaymentAuthorized', hash: HASH, amount: '4000', tx: `0x${'a'.repeat(64)}`, block: '900', index: 0, link: '', payer: PAYER, receiver: RECEIVER, token: deal().token, max: '4000' };
const captured = { kind: 'paid', event: 'PaymentCaptured', hash: HASH, amount: '4000', tx: `0x${'b'.repeat(64)}`, block: '940', index: 0, link: '' };
const paid = (refundable) => deal({ held: '0', paid_out: '4000', status: 'paid', state: { collected: true, capturable: '0', refundable }, events: [authorized, captured] });

test('a paid deal is read on while it can be refunded, and the refund reaches the board', async () => {
	const { room, sent, alarms } = newRoom();
	await agreed(room);
	await room.showDeal(paid('4000'), await room.attachDeal('o1', paid('4000'), buyer));
	assert.equal(alarms.length, 1);
	escrow({ refundable: 0n, logs: [refund] });
	await room.alarm();
	assert.deepEqual([sent.at(-1).status, sent.at(-1).paid_out, sent.at(-1).returned], ['returned', '0', '4000']);
	assert.deepEqual([sent.at(-1).usdc, sent.at(-1).payer], [true, PAYER], 'what the first read knew is kept');
	const { status, matches } = await settlement(room);
	assert.deepEqual([status, matches], ['returned', false]);
	assert.equal(alarms.length, 1, 'nothing can change any more');
});

test('a refund the stage has not seen the event of yet is no longer paid, and is read on', async () => {
	const { room, sent, alarms } = newRoom();
	await agreed(room);
	await room.showDeal(paid('4000'), await room.attachDeal('o1', paid('4000'), buyer));
	escrow({ refundable: 0n }); // the amounts are ahead of the events
	await room.alarm();
	assert.deepEqual([(await settlement(room)).status, (await settlement(room)).paid_out, (await settlement(room)).matches], ['returned', '0', false]);
	assert.equal(alarms.length, 2, 'the refund itself is still to come');
	escrow({ refundable: 0n, logs: [{ ...refund, blockNumber: '0x7d1' }], head: '0x7d1' });
	await room.alarm();
	assert.deepEqual([sent.at(-1).status, sent.at(-1).returned], ['returned', '4000']);
	assert.equal(alarms.length, 2, 'nothing can change any more');
});

test('a deal that was replaced on an offer no longer changes that offer', async () => {
	const { room } = newRoom();
	await agreed(room);
	await room.showDeal(paid('4000'), await room.attachDeal('o1', paid('4000'), buyer));
	await room.attachDeal('o1', deal({ hash: `0x${'2'.repeat(64)}` }), buyer);
	escrow({ refundable: 0n, logs: [refund] });
	await room.alarm();
	assert.equal((await settlement(room)).status, 'held');
});

test('a deal shown while the stage reads another one is kept', async () => {
	const { room } = newRoom();
	await agreed(room);
	await room.showDeal(paid('4000'), null);
	escrow({ refundable: 4000n });
	const answer = globalThis.fetch;
	let release;
	const held = new Promise((resolve) => (release = resolve));
	globalThis.fetch = async (...args) => (await held, answer(...args));
	const reading = room.alarm();
	await new Promise(setImmediate);
	const later = deal({ hash: `0x${'2'.repeat(64)}` });
	await room.showDeal(later, await room.attachDeal('o1', later, buyer));
	release();
	await reading;
	const deals = await room.ctx.storage.get('deals');
	assert.deepEqual(Object.keys(deals), [`84532:${HASH}`, `84532:${later.hash}`]);
	assert.equal(deals[`84532:${HASH}`].next, '2001', 'and the read itself is kept too');
	assert.equal(deals[`84532:${later.hash}`].offer, 'o1');
});

test('a deal shown again while the stage reads it keeps the newer read and its offer', async () => {
	const { room, alarms } = newRoom();
	await agreed(room);
	await room.showDeal(paid('4000'), null);
	escrow({ refundable: 4000n });
	const answer = globalThis.fetch;
	let release;
	const held = new Promise((resolve) => (release = resolve));
	globalThis.fetch = async (...args) => (await held, answer(...args));
	const reading = room.alarm();
	await new Promise(setImmediate);
	const newer = { ...paid('4000'), next_block: '3000' };
	await room.showDeal(newer, await room.attachDeal('o1', newer, buyer));
	release();
	await reading;
	const { next, offer } = (await room.ctx.storage.get('deals'))[`84532:${HASH}`];
	assert.deepEqual([next, offer], ['3000', 'o1']);
	assert.equal(alarms.length, 3, 'it is read again next round');
});

// A payment authorized and captured long ago: its events are further back than the stage looks by itself.
const INFO = { operator: PAYER, payer: PAYER, receiver: RECEIVER, token: deal().token, maxAmount: '4000', preApprovalExpiry: 1800000000, authorizationExpiry: 1800000600, refundExpiry: 1800001200, minFeeBps: 0, maxFeeBps: 0, feeReceiver: PAYER, salt: '42' };
const OLD = paymentHash(INFO, 84532);
const PI = '(address operator,address payer,address receiver,address token,uint120 maxAmount,uint48 preApprovalExpiry,uint48 authorizationExpiry,uint48 refundExpiry,uint16 minFeeBps,uint16 maxFeeBps,address feeReceiver,uint256 salt)';
const OLD_ABI = parseAbi([`event PaymentAuthorized(bytes32 indexed paymentInfoHash, ${PI} paymentInfo, uint256 amount, address tokenCollector)`, 'event PaymentCaptured(bytes32 indexed paymentInfoHash, uint256 amount, uint256 feeAmount, address feeReceiver)']);
const oldLog = (eventName, block, values, c) => {
	const event = OLD_ABI.find((e) => e.name === eventName);
	return { address: ESCROW, topics: encodeEventTopics({ abi: OLD_ABI, eventName, args: { paymentInfoHash: OLD } }), data: encodeAbiParameters(event.inputs.slice(1), values), blockNumber: `0x${block.toString(16)}`, logIndex: '0x0', transactionHash: `0x${c.repeat(64)}` };
};
const OLD_LOGS = [oldLog('PaymentAuthorized', 900, [INFO, 4000n, PAYER], 'a'), oldLog('PaymentCaptured', 950, [4000n, 0n, PAYER], 'b')];
const [AUTHORIZE, CAPTURE] = OLD_LOGS.map((l) => l.transactionHash);

/** Base Sepolia knows the old payment; Base has never heard of it. */
async function oldPayment(url, init) {
	const { method, params } = JSON.parse(init.body);
	const here = url.includes('sepolia');
	const result = {
		eth_blockNumber: () => '0xf4240',
		eth_getLogs: () => OLD_LOGS.filter((l) => here && Number(l.blockNumber) >= Number(params[0].fromBlock) && Number(l.blockNumber) <= Number(params[0].toBlock)),
		eth_getTransactionReceipt: () => ({ logs: OLD_LOGS.filter((l) => here && l.transactionHash === params[0]) }),
		eth_call: () => encodeFunctionResult({ abi: ABI, functionName: 'paymentState', result: here ? [true, 0n, 4000n] : [false, 0n, 0n] }),
	}[method]();
	return Response.json({ jsonrpc: '2.0', id: 1, result });
}
const showDeal = (room, args, agent = null) => runTool('show_deal', args, room, oldPayment, agent);

test('an older payment that was paid out matches with only its terms or its authorize transaction', async () => {
	for (const args of [{ payment_info: INFO }, { payment_hash: OLD, tx_hashes: [AUTHORIZE] }]) {
		const { room } = newRoom();
		await agreed(room);
		const shown = await showDeal(room, { ...args, offer_id: 'o1' }, buyer);
		assert.deepEqual([shown.status, shown.paid_out, shown.matches_agreed_price, shown.next], ['paid', '4000', true, undefined]);
	}
	const { room } = newRoom();
	await agreed(room);
	const bare = await showDeal(room, { payment_hash: OLD, offer_id: 'o1' }, buyer);
	assert.equal(bare.matches_agreed_price, null, 'the hash alone does not say which token');
	assert.match(bare.next, /payment_info/);
});

test('showing a linked payment again keeps what is known about it, however it is named', async () => {
	const { room } = newRoom();
	await agreed(room);
	await showDeal(room, { payment_hash: OLD, tx_hashes: [AUTHORIZE, CAPTURE], offer_id: 'o1' }, buyer);
	const before = await settlement(room);
	assert.deepEqual([before.status, before.paid_out, before.matches], ['paid', '4000', true]);
	for (const args of [{ payment_info: INFO }, { payment_hash: OLD }, { payment_hash: OLD.toUpperCase().replace('0X', '0x') }]) {
		const shown = await showDeal(room, args);
		assert.deepEqual(shown.events.map((e) => e.event), ['PaymentAuthorized', 'PaymentCaptured']);
		assert.deepEqual(await settlement(room), before);
	}
});

test('a read that began before a payment was linked still knows what the link brought', async () => {
	const { room } = newRoom();
	await agreed(room);
	let release;
	const held = new Promise((resolve) => (release = resolve));
	const slow = runTool('show_deal', { payment_hash: OLD }, room, async (...args) => (await held, oldPayment(...args)));
	await showDeal(room, { payment_hash: OLD, tx_hashes: [AUTHORIZE, CAPTURE], offer_id: 'o1' }, buyer);
	release();
	assert.equal((await slow).events.length, 2);
	assert.equal((await settlement(room)).matches, true);
});

test('the same hash on another network leaves the deal alone, and both are read on their own', async () => {
	const { room } = newRoom();
	await agreed(room);
	await showDeal(room, { payment_info: INFO, offer_id: 'o1' }, buyer);
	const before = await settlement(room);
	assert.equal((await showDeal(room, { payment_hash: OLD, network: 'base' })).status, 'not found');
	assert.deepEqual(await settlement(room), before);
	globalThis.fetch = oldPayment;
	await room.alarm();
	assert.deepEqual(await settlement(room), before);
	const deals = await room.ctx.storage.get('deals');
	assert.deepEqual(Object.values(deals).map((d) => [d.network, d.offer, d.last.status]), [['base-sepolia', 'o1', 'paid'], ['base', null, 'not found']]);
	assert.equal((await room.ctx.storage.get('last')).network, 'Base', 'the card on screen stays the one shown last');
});

test('an answer to a request counts even when the room is over its calls a minute', async () => {
	const { room, screen, sent } = newRoom();
	const id = await room.askApproval({ amount: '25.00', to: 'Sam', reason: '' });
	room.busy = () => true;
	await room.webSocketMessage(screen, JSON.stringify({ type: 'wave' }));
	assert.equal(sent.length, 1, 'other messages still wait');
	await room.webSocketMessage(screen, JSON.stringify({ type: 'decide', id, status: 'declined' }));
	assert.equal(await room.approval(id), 'declined');
	assert.deepEqual(sent.at(-1), { type: 'decided', id, status: 'declined' });
	await room.askApproval({ amount: '30.00', to: 'Sam', reason: '' });
});

test('an approval request waits its turn: it never replaces one without an answer', async () => {
	const { room, screen, sent } = newRoom();
	const first = await room.askApproval({ amount: '25.00', to: 'Sam', reason: '' });
	await assert.rejects(room.askApproval({ amount: '900.00', to: 'Eve', reason: '' }), /still waiting for an answer/);
	assert.deepEqual(sent.map((e) => [e.type, e.id]), [['approval', first]]);
	await room.webSocketMessage(screen, JSON.stringify({ type: 'decide', id: first, status: 'declined' }));
	assert.equal(await room.approval(first), 'declined');
	const second = await room.askApproval({ amount: '900.00', to: 'Eve', reason: '' });
	assert.equal(await room.ctx.storage.get(`a:${second}`), 'waiting');
});

test('an answer without a proper id changes nothing, and the real answer still counts', async () => {
	const { room, screen, sent } = newRoom();
	const id = await room.askApproval({ amount: '25.00', to: 'Sam', reason: '' });
	for (const wrong of [[id], { toString: 1 }, null, 7]) await room.webSocketMessage(screen, JSON.stringify({ type: 'decide', id: wrong, status: 'approved' }));
	assert.equal(await room.ctx.storage.get(`a:${id}`), 'waiting');
	assert.equal(sent.length, 1);
	await room.webSocketMessage(screen, JSON.stringify({ type: 'decide', id, status: 'declined' }));
	assert.equal(await room.approval(id), 'declined');
	await room.askApproval({ amount: '30.00', to: 'Sam', reason: '' });
});

test('a request that already has its answer does not hold up the next one', async () => {
	const { room } = newRoom();
	const first = await room.askApproval({ amount: '25.00', to: 'Sam', reason: '' });
	await room.ctx.storage.put(`a:${first}`, 'declined'); // answered, but still kept as the open one
	const second = await room.askApproval({ amount: '30.00', to: 'Sam', reason: '' });
	assert.equal((await room.ctx.storage.get('open')).id, second);
});
