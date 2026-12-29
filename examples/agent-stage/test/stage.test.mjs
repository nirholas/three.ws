import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer } from '../src/mcp.js';
import { parseLink, readBaseTx, usdc } from '../src/coinbase.js';

const SESSION = 'paymentSession_82c879c1-84e1-44ed-a8c2-1ac239cf09ad';
const PAGE = `https://payments.coinbase.com/payment-sessions/${SESSION}`;
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

function stage({ watching = 1, approvals = {} } = {}) {
	const shown = [];
	return {
		shown,
		show: (e) => shown.push(e),
		connected: (name) => shown.push({ type: 'connected', name }),
		watching: () => watching,
		askApproval: async (r) => (shown.push({ type: 'approval', ...r }), 'a1'),
		approval: async (id) => approvals[id],
	};
}
const call = async (room, name, args, fetchFn) => (await answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, room, fetchFn)).result;
const terms = (amount) => async () => new Response('', { status: 402, headers: { 'payment-required': btoa(JSON.stringify({ accepts: [{ asset: USDC, amount }] })) } });

test('only coinbase.com links, and agent links become the page people can open', () => {
	assert.equal(parseLink(`https://api.cdp.coinbase.com/platform/v2/payment-sessions/${SESSION}/authorizations/x402`).url, PAGE);
	assert.equal(parseLink('https://payments.coinbase.com/payment-links/pl_01abc').session, null);
	for (const bad of ['http://payments.coinbase.com/x', 'https://coinbase.com.evil.test/x', 'https://evilcoinbase.com/x', 'https://a@payments.coinbase.com/', 'javascript:alert(1)', 'x']) {
		assert.throws(() => parseLink(bad), undefined, bad);
	}
});

test('the amount Coinbase names wins over the one the assistant says', async () => {
	const room = stage();
	const result = await call(room, 'show_checkout', { url: PAGE, amount: '1', item: 'coffee' }, terms('5000000'));
	assert.deepEqual(result.structuredContent, { shown: true, amount: '5.00', amount_confirmed_by_coinbase: true, people_watching: 1 });
	assert.equal(room.shown[0].checked, true);
});

test('when Coinbase does not name an amount, the stage says so', async () => {
	const room = stage();
	await call(room, 'show_checkout', { url: PAGE, amount: '$12.5' }, async () => new Response('', { status: 403 }));
	assert.equal(room.shown[0].amount, '12.50');
	assert.equal(room.shown[0].checked, false);
});

test('a checkout Coinbase does not know is refused', async () => {
	const room = stage();
	const result = await call(room, 'show_checkout', { url: PAGE }, async () => new Response('', { status: 404 }));
	assert.equal(result.isError, true);
	assert.equal(room.shown.length, 0);
});

test('a payout may be sent only after approval', async () => {
	assert.equal((await call(stage({ watching: 0 }), 'ask_approval', { amount: '1', to: 'Sam' })).isError, true);
	const room = stage({ approvals: { yes: 'approved', no: 'declined', later: 'waiting' } });
	assert.equal((await call(room, 'ask_approval', { amount: '1', to: 'Sam' })).structuredContent.status, 'waiting');
	assert.equal((await call(room, 'check_approval', { id: 'yes' })).structuredContent.may_send, true);
	assert.equal((await call(room, 'check_approval', { id: 'no' })).structuredContent.may_send, false);
	assert.equal((await call(room, 'check_approval', { id: 'later' })).structuredContent.may_send, false);
	assert.equal((await call(room, 'check_approval', { id: 'made-up' })).isError, true);
});

test('a payout is marked confirmed only when Base shows that amount', async () => {
	const tx = `0x${'a'.repeat(64)}`;
	const log = { address: USDC, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', `0x${'0'.repeat(64)}`, `0x${'0'.repeat(24)}${'b'.repeat(40)}`], data: '0x17d7840' };
	const base = (result) => async () => Response.json({ result });
	const room = stage();
	assert.equal((await call(room, 'show_payout', { amount: '25', to: 'Sam', tx_hash: tx }, base({ status: '0x1', logs: [log] }))).structuredContent.confirmed_onchain, true);
	assert.equal((await call(room, 'show_payout', { amount: '26', to: 'Sam', tx_hash: tx }, base({ status: '0x1', logs: [log] }))).isError, true);
	assert.equal((await call(room, 'show_payout', { amount: '25', to: 'Sam', tx_hash: tx }, base({ status: '0x0', logs: [] }))).isError, true);
	assert.equal(await readBaseTx(tx, base(null)), null);
	await call(room, 'show_payout', { amount: '3', to: 'Sam' });
	assert.equal(room.shown.at(-1).checked, false);
});

test('a payout to an address is confirmed only when Base shows it went there', async () => {
	const tx = `0x${'a'.repeat(64)}`;
	const [paid, stranger] = ['b', 'c'].map((c) => `0x${c.repeat(40)}`);
	const log = { address: USDC, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', `0x${'0'.repeat(64)}`, `0x${'0'.repeat(24)}${'b'.repeat(40)}`], data: '0x17d7840' };
	const base = async () => Response.json({ result: { status: '0x1', logs: [log] } });
	const room = stage();
	const wrong = await call(room, 'show_payout', { amount: '25', to: `Sam (${stranger})`, tx_hash: tx }, base);
	assert.equal(wrong.isError, true);
	assert.match(wrong.content[0].text, /no USDC transfer of 25\.00 to 0xcccc/);
	const label = 'Samuel Johnson, for the event photos on Friday:';
	const late = await call(room, 'show_payout', { amount: '25', to: `${label} ${stranger}`, tx_hash: tx }, base);
	assert.match(late.content[0].text, /no USDC transfer of 25\.00 to 0xcccc/, 'also when the address comes after a long name');
	assert.equal(room.shown.length, 0);
	assert.deepEqual((await call(room, 'show_payout', { amount: '25', to: paid.toUpperCase().replace('X', 'x'), tx_hash: tx }, base)).structuredContent, { shown: true, confirmed_onchain: true, recipients: [paid] });
	assert.equal(room.shown.at(-1).to_checked, true);
	await call(room, 'show_payout', { amount: '25', to: `${label} ${paid}`, tx_hash: tx }, base);
	assert.deepEqual([room.shown.at(-1).recipients, room.shown.at(-1).to_checked, room.shown.at(-1).to.length], [[paid], true, 80]);
	await call(room, 'show_payout', { amount: '25', to: 'Sam', tx_hash: tx }, base);
	assert.deepEqual([room.shown.at(-1).recipients, room.shown.at(-1).to_checked], [[paid], false], 'a name is not something Base can confirm');
});

test('3D objects: free licence and known hosts only', async () => {
	const item = (over) => ({ title: 'Cup', license: 'CC0', glb_url: 'https://pub-1.r2.dev/cup.glb', ...over });
	const library = (...items) => async () => Response.json({ result: { structuredContent: { items } } });
	const room = stage();
	await call(room, 'show_3d', { what: 'cup' }, library(item({ license: 'other', title: 'A' }), item({ glb_url: 'https://evil.test/x.glb', title: 'B' }), item({})));
	assert.deepEqual(room.shown, [{ type: 'object', title: 'Cup', glb: 'https://pub-1.r2.dev/cup.glb' }]);
	assert.equal((await call(room, 'show_3d', { what: 'cup' }, library())).isError, true);
	assert.equal((await call(room, 'show_3d', { what: ' ' }, library(item({})))).isError, true);
});

test('MCP basics', async () => {
	const room = stage();
	const hello = await answer({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'Muse' } } }, room);
	assert.equal(hello.result.protocolVersion, '2025-06-18');
	assert.equal(room.shown[0].name, 'Muse');
	assert.equal((await answer({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, room)).result.tools.length, 13);
	assert.equal(await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, room), null);
	assert.equal((await answer({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'toString' } }, room)).error.code, -32602);
	assert.equal(usdc('10000'), '0.01');
});
