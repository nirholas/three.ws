// Coinbase and Solana are replaced by recorders here, so these run offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseCommand, wordsToDigits } from '../src/commands.js';
import { createActivity, formatUsdc, toPayment } from '../src/activity.js';
import { createPairing } from '../src/pairing.js';
import { createWatchServer } from '../src/server.js';
import { dot } from '../public/dial.js';

const catalog = JSON.parse(readFileSync(new URL('../../coinbase-checkout-agent/catalog.json', import.meta.url)));
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const WALLET = 'THREEsynthetic1111111111111111111111111111';
const PAYER = 'THREEsynthetic2222222222222222222222222222';
const jwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
const secret = Buffer.concat([Buffer.from(jwk.d, 'base64url'), Buffer.from(jwk.x, 'base64url')]).toString('base64');

const spoken = [
	['sell a flat white', { type: 'sell', sku: 'flat-white', quantity: 1 }],
	['Two croissants, please.', { type: 'sell', sku: 'croissant', quantity: 2 }],
	['sell three cold brews', { type: 'sell', sku: 'cold-brew', quantity: 3 }],
	['a bag of coffee beans', { type: 'sell', sku: 'beans', quantity: 1 }],
	['charge $12 for a haircut', { type: 'request', cents: 1200, note: 'Haircut' }],
	['Charge twelve dollars and fifty cents for a haircut', { type: 'request', cents: 1250, note: 'Haircut' }],
	['make a payment link for $1,250.75 for logo design', { type: 'request', cents: 125075, note: 'Logo design' }],
	['request two hundred and ten dollars', { type: 'request', cents: 21000, note: 'Payment' }],
	['did they pay?', { type: 'status' }],
	['has it been paid', { type: 'status' }],
	['show my payments', { type: 'activity', today: false }],
	['how much came in today', { type: 'activity', today: true }],
	['how much do I have', { type: 'balance' }],
	['top up twenty five dollars', { type: 'topup', cents: 2500 }],
	['add $20 with Apple Pay', { type: 'topup', cents: 2000 }],
	['Top up', { type: 'topup', cents: null }],
	['send 50 dollars to Bob', { type: 'unknown' }],
	['what is the weather', { type: 'unknown' }],
	['', { type: 'unknown' }],
];
for (const [text, want] of spoken) test(`hears "${text}"`, () => assert.deepEqual(parseCommand(text, catalog), want));

test('number words', () => {
	assert.equal(wordsToDigits('twenty five and two hundred ten'), '25 and 210');
	assert.equal(wordsToDigits('ninety-nine'), '99');
	assert.equal(wordsToDigits('two four'), '2 4');
	assert.equal(wordsToDigits('salt and pepper'), 'salt and pepper');
});

const tx = (mine, theirs) => {
	const row = (owner, amount) => ({ mint: USDC, owner, uiTokenAmount: { amount: String(amount) } });
	return {
		blockTime: 1_797_000_000,
		meta: { err: null, preTokenBalances: [row(PAYER, theirs[0]), row(WALLET, mine[0])], postTokenBalances: [row(PAYER, theirs[1]), row(WALLET, mine[1])] },
	};
};

test('reads direction, exact amount and counterparty from a transaction', () => {
	const got = toPayment(tx([0, 12_500_001], [50_000_000, 37_499_999]), 'sig', WALLET);
	assert.equal(got.direction, 'in');
	assert.equal(got.amount, '12.500001');
	assert.equal(got.counterparty, PAYER);
	assert.equal(toPayment(tx([5_000_000, 0], [0, 5_000_000]), 'sig', WALLET).direction, 'out');
	assert.equal(toPayment(tx([5, 5], [1, 1]), 'sig', WALLET), null);
	const failed = tx([0, 1], [1, 0]);
	failed.meta.err = {};
	assert.equal(toPayment(failed, 'sig', WALLET), null);
	assert.equal(formatUsdc(1n), '0.000001');
	assert.equal(formatUsdc(4_500_000n), '4.50');
});

test('a busy Solana endpoint is retried, and known payments are not fetched again', async () => {
	let t = 0;
	const asked = [];
	let busy = 2;
	const fetchFn = async (_url, { body }) => {
		const { method } = JSON.parse(body);
		if (busy-- > 0) return new Response('', { status: 429 });
		asked.push(method);
		if (method === 'getTokenAccountsByOwner') return Response.json({ result: { value: [{ pubkey: 'a', account: { data: { parsed: { info: { tokenAmount: { amount: '0' } } } } } }] } });
		if (method === 'getSignaturesForAddress') return Response.json({ result: [{ signature: 's1', slot: 1, err: null }] });
		return Response.json({ result: tx([0, 1_000_000], [1_000_000, 0]) });
	};
	const waits = [];
	const activity = createActivity({ wallet: WALLET, rpcUrl: 'https://rpc.test', fetchFn, now: () => t, wait: async (ms) => waits.push(ms) });
	assert.equal((await activity()).payments[0].amount, '1.00');
	assert.deepEqual(waits, [500, 1000]);
	t = 60_000;
	await activity();
	assert.equal(asked.filter((m) => m === 'getTransaction').length, 1);
	busy = 99;
	t = 120_000;
	await assert.rejects(activity(), /SOLANA_RPC_URL/);
	busy = 0;
	assert.equal((await activity()).payments.length, 1, 'a failure is not remembered');
});

test('the dial: midnight at the top, noon at the bottom, in local time, for a week', () => {
	const now = Date.UTC(2026, 11, 16, 20);
	const place = (h, tzOffset = 0) => dot({ time: Date.UTC(2026, 11, 16, h), amount: '5' }, { now, tzOffset });
	assert.equal(place(0).angle, 0);
	assert.ok(Math.abs(place(12).angle - Math.PI) < 1e-9);
	assert.ok(Math.abs(place(17, 300).angle - Math.PI) < 1e-9, '17:00 UTC is noon in New York');
	assert.equal(place(1).opacity, 1);
	assert.equal(dot({ time: now - 8 * 86_400_000, amount: '5' }, { now, tzOffset: 0 }), null);
	assert.equal(dot({ time: now + 1000, amount: '5' }, { now, tzOffset: 0 }), null);
	assert.ok(dot({ time: now, amount: '1000000' }, { now, tzOffset: 0 }).radius <= 7);
});

test('pairing: one use, expires, and cannot be guessed quickly', () => {
	let t = 0;
	const pairing = createPairing({ now: () => t });
	const code = pairing.issue();
	const wrong = code === '000000' ? '000001' : '000000';
	assert.throws(() => pairing.pair(wrong), /does not match/);
	const { token } = pairing.pair(code);
	assert.doesNotThrow(() => pairing.check({ headers: { authorization: `Bearer ${token}` } }));
	assert.throws(() => pairing.check({ headers: {} }), /Pair this watch/);
	assert.throws(() => pairing.pair(code), /expired/);
	pairing.issue();
	for (let i = 0; i < 2; i++) assert.throws(() => pairing.pair(wrong));
	assert.throws(() => pairing.pair(wrong), /Too many/);
	t = 11 * 60_000;
	const stale = createPairing({ now: () => t });
	const old = stale.issue();
	t += 11 * 60_000;
	assert.throws(() => stale.pair(old), /expired/);
});

async function start(env = {}) {
	const calls = [];
	const state = { order: 'ACTIVE', topup: 'ONRAMP_ORDER_STATUS_PENDING_PAYMENT' };
	const fetchFn = async (url, init) => {
		const body = init.body && JSON.parse(init.body);
		calls.push({ url: String(url), method: init.method, body });
		if (url.includes('business.coinbase.com')) return Response.json({ id: 'abc123', status: state.order, url: 'https://payments.coinbase.com/x' });
		if (url.includes('/onramp/orders')) {
			return Response.json({ order: { orderId: 'ord-1', status: state.topup }, paymentLink: { url: 'https://pay.coinbase.com/v2/api-onramp/apple-pay?sessionToken=t' } });
		}
		if (body.method === 'getTokenAccountsByOwner') {
			return Response.json({ result: { value: [{ pubkey: 'ata', account: { data: { parsed: { info: { tokenAmount: { amount: '7250000' } } } } } }] } });
		}
		if (body.method === 'getSignaturesForAddress') return Response.json({ result: [{ signature: 's1', slot: 2, err: null }, { signature: 's2', slot: 1, err: {} }] });
		return Response.json({ result: tx([0, 4_500_000], [4_500_000, 0]) });
	};
	let code;
	const { app } = createWatchServer({
		env: { CDP_API_KEY_ID: 'k', CDP_API_KEY_SECRET: secret, WALLET_ADDRESS: WALLET, ...env },
		fetchFn,
		announce: (c) => (code = c),
		log: () => {},
	});
	await new Promise((done) => app.listen(0, '127.0.0.1', done));
	const base = `http://127.0.0.1:${app.address().port}`;
	const call = async (path, body, token) => {
		const res = await fetch(base + path, {
			method: body ? 'POST' : 'GET',
			headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
		return { status: res.status, data: await res.json() };
	};
	const pair = async () => {
		await call('/api/pair', { code: 'x' }); // no code yet, so the server prints one
		return (await call('/api/pair', { code })).data.token;
	};
	return { calls, state, call, pair, close: () => app.close() };
}

test('charge by voice, show a code, then see it paid', async () => {
	const { calls, state, call, pair, close } = await start();
	assert.equal((await call('/api/ask', { text: 'charge $12 for a haircut' })).status, 401);
	assert.equal(calls.length, 0);
	const token = await pair();
	const { data } = await call('/api/ask', { text: 'charge $12.50 for a haircut' }, token);
	assert.equal(calls[0].body.amount, '12.50');
	assert.match(calls[0].url, /sandbox/);
	assert.match(data.say, /\$12\.50/);
	assert.match(data.order.qr[0], /^[01]+$/);
	assert.equal(data.order.qr.length, data.order.qr[0].length);
	assert.equal((await call('/api/ask', { text: 'did they pay' }, token)).data.say, 'Not yet.');
	state.order = 'COMPLETED';
	assert.match((await call('/api/ask', { text: 'did they pay' }, token)).data.say, /is paid/);
	assert.match((await call('/api/ask', { text: 'charge $5000 for a car' }, token)).data.say, /up to \$1000/);
	close();
});

test('activity reads Solana, skips failed transactions, and caches', async () => {
	const { calls, call, pair, close } = await start();
	const token = await pair();
	const { data } = await call('/api/activity', null, token);
	assert.equal(data.balance, '7.25');
	assert.deepEqual(data.payments.map((p) => [p.direction, p.amount]), [['in', '4.50']]);
	const before = calls.length;
	await call('/api/activity', null, token);
	assert.equal(calls.length, before);
	close();
});

test('Apple Pay top-up: needs consent, opens once, goes to the owner wallet, sandbox marked', async () => {
	const { calls, state, call, pair, close } = await start();
	const token = await pair();
	const { topup } = (await call('/api/ask', { text: 'top up 20 dollars' }, token)).data;
	assert.equal(calls.length, 0, 'nothing is sent to Coinbase before consent');
	assert.equal(topup.url, `http://localhost:4030/topup/#${topup.id}`);
	assert.equal((await call(`/api/topups/${topup.id}/start`, { agreed: 'yes' })).status, 400);
	const opened = await Promise.all([1, 2].map(() => call(`/api/topups/${topup.id}/start`, { agreed: true, destinationAddress: PAYER })));
	assert.deepEqual(opened.map((r) => r.status).sort(), [200, 409]);
	const orders = calls.filter((c) => c.method === 'POST' && c.url.endsWith('/onramp/orders'));
	assert.equal(orders.length, 1);
	assert.equal(orders[0].body.destinationAddress, WALLET);
	assert.equal(orders[0].body.destinationNetwork, 'solana');
	assert.equal(orders[0].body.paymentAmount, '20.00');
	assert.match(orders[0].body.partnerUserRef, /^sandbox-/);
	assert.match(opened.find((r) => r.status === 200).data.applePayUrl, /useApplePaySandbox=true/);
	assert.equal((await call(`/api/topups/${topup.id}`)).data.arrived, false);
	state.topup = 'ONRAMP_ORDER_STATUS_COMPLETED';
	assert.equal((await call(`/api/topups/${topup.id}`)).data.arrived, true);
	assert.equal((await call(`/api/topups/${'0'.repeat(32)}`)).status, 404);
	close();
});

test('live top-ups never carry sandbox details', async () => {
	const { calls, call, pair, close } = await start({ COINBASE_ENV: 'live', PUBLIC_URL: 'https://watch.example' });
	const token = await pair();
	const { topup } = (await call('/api/ask', { text: 'top up 20 dollars' }, token)).data;
	const { data } = await call(`/api/topups/${topup.id}/start`, { agreed: true });
	const { body } = calls.find((c) => c.url.endsWith('/onramp/orders'));
	assert.equal(body.partnerUserRef, 'watch-owner');
	assert.equal(body.domain, 'watch.example');
	assert.equal('phoneNumber' in body || 'email' in body, false);
	assert.doesNotMatch(data.applePayUrl, /Sandbox/);
	close();
});

test('refuses an unsafe setup', () => {
	assert.throws(() => createWatchServer({ env: { PUBLIC_URL: 'http://watch.example' } }), /https/);
	assert.throws(() => createWatchServer({ env: { WALLET_ADDRESS: '0xabc' } }), /Solana/);
});
