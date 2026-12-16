// Coinbase itself is replaced by a recorder here, so these run offline. They check what we
// send and how we treat each answer. `npm run check` is the test against the real service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { createToken } from '../src/cdp-auth.js';
import { verifyWebhook } from '../src/webhook.js';
import { loadShop } from '../src/config.js';
import { createApp, rateLimiter, shopRoutes } from '../src/app.js';
import * as skill from '../public/skill/handlers.js';

const ed = generateKeyPairSync('ed25519');
const jwk = ed.privateKey.export({ format: 'jwk' });
const edSecret = Buffer.concat([Buffer.from(jwk.d, 'base64url'), Buffer.from(jwk.x, 'base64url')]).toString('base64');
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url'));

function coinbase(overrides = {}) {
	const calls = [];
	const state = { status: 'ACTIVE' };
	const fetchFn = async (url, init) => {
		calls.push({ url, init, body: init.body && JSON.parse(init.body) });
		if (overrides.answer) return overrides.answer();
		const id = '68f7a946db0529ea9b6d3a12';
		return Response.json({ id, status: state.status, url: 'https://payments.coinbase.com/payment-sessions/x' });
	};
	return { calls, state, fetchFn };
}
const open = (fake, env = {}) =>
	loadShop({ CDP_API_KEY_ID: 'key-1', CDP_API_KEY_SECRET: edSecret, ...env }, fake.fetchFn);

async function serve(shop, options = {}) {
	const server = createApp({ routes: shopRoutes({ shop, ...options }), log: () => {} });
	await new Promise((done) => server.listen(0, '127.0.0.1', done));
	return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
const post = (url, body, headers = {}) =>
	fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('Ed25519 token is bound to one method, host and path, and verifies', () => {
	const url = 'https://business.coinbase.com/sandbox/api/v1/checkouts?x=1';
	const [h, c, s] = createToken({ keyId: 'key-1', keySecret: edSecret, method: 'POST', url, now: 1_000_000 }).split('.');
	assert.equal(decode(h).alg, 'EdDSA');
	assert.equal(decode(h).kid, 'key-1');
	assert.deepEqual(decode(c), {
		sub: 'key-1', iss: 'cdp', uris: ['POST business.coinbase.com/sandbox/api/v1/checkouts'], iat: 1000, nbf: 1000, exp: 1120,
	});
	assert.ok(verify(null, Buffer.from(`${h}.${c}`), ed.publicKey, Buffer.from(s, 'base64url')));
});

test('ECDSA key with escaped newlines signs an ES256 token', () => {
	const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
	const keySecret = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).replaceAll('\n', '\\n');
	const [h, c, s] = createToken({ keyId: 'k', keySecret, method: 'GET', url: 'https://a.test/b' }).split('.');
	assert.equal(decode(h).alg, 'ES256');
	const key = { key: createPublicKey(ec.publicKey.export({ type: 'spki', format: 'pem' })), dsaEncoding: 'ieee-p1363' };
	assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), key, Buffer.from(s, 'base64url')));
});

test('the sandbox is the default and live has to be asked for', async () => {
	const a = coinbase();
	await open(a).shop.buy({ sku: 'beans' });
	assert.match(a.calls[0].url, /business\.coinbase\.com\/sandbox\//);
	const b = coinbase();
	await open(b, { COINBASE_ENV: 'live' }).shop.buy({ sku: 'beans' });
	assert.doesNotMatch(b.calls[0].url, /sandbox/);
	assert.throws(() => open(a, { COINBASE_ENV: 'prod' }), /sandbox.*live/);
});

test('the server sets the price, whatever the caller sends', async () => {
	const fake = coinbase();
	const { base, close } = await serve(open(fake).shop);
	const res = await post(`${base}/api/checkouts`, { sku: 'croissant', quantity: 3, amount: '0.01', price: '0.01' });
	assert.equal(res.status, 200);
	assert.equal(fake.calls[0].body.amount, '11.25');
	assert.equal((await post(`${base}/api/checkouts`, { sku: 'croissant', quantity: -1 })).status, 400);
	assert.equal((await post(`${base}/api/checkouts`, { sku: 'nope' })).status, 404);
	assert.equal(fake.calls.length, 1);
	close();
});

test('an order is paid only when Coinbase says COMPLETED', async () => {
	for (const status of ['ACTIVE', 'PROCESSING', 'FAILED', 'COMPLETED']) {
		const fake = coinbase();
		const { shop } = open(fake);
		const { id } = await shop.buy({ sku: 'beans' });
		fake.state.status = status;
		assert.equal((await shop.status(id)).paid, status === 'COMPLETED', status);
	}
});

test('a link that is not on coinbase.com is refused', async () => {
	const fake = coinbase({ answer: () => Response.json({ id: 'a', status: 'ACTIVE', url: 'https://coinbase.com.evil.test/x' }) });
	await assert.rejects(open(fake).shop.buy({ sku: 'beans' }), /usable checkout link/);
});

test('without a key the shop says what to do', async () => {
	const { base, close } = await serve(loadShop({}, () => assert.fail('must not call out')).shop);
	const res = await post(`${base}/api/checkouts`, { sku: 'beans' });
	assert.equal(res.status, 503);
	assert.match((await res.json()).message, /CDP_API_KEY_ID/);
	close();
});

test('webhooks: genuine accepted, altered or old refused', async () => {
	const fake = coinbase();
	const { shop } = open(fake);
	const { id } = await shop.buy({ sku: 'beans' });
	const { base, close } = await serve(shop, { webhookSecret: 's3cret' });
	const payload = JSON.stringify({ id, status: 'COMPLETED', eventType: 'checkout.payment.success' });
	const signed = (t, body = payload) =>
		`t=${t},h=content-type,v1=${createHmac('sha256', 's3cret').update(`${t}.content-type.application/json.${body}`).digest('hex')}`;
	const now = Math.floor(Date.now() / 1000);
	const send = (signature) =>
		fetch(`${base}/webhooks/coinbase`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-signature': signature }, body: payload });
	assert.equal((await send(signed(now, '{}'))).status, 400);
	assert.equal((await send(signed(now - 3600))).status, 400);
	assert.equal((await send(signed(now))).status, 200);
	assert.equal((await shop.status(id)).paid, true);
	assert.equal(verifyWebhook({ payload, signature: signed(now), secret: '', headers: {} }), false);
	close();
});

test('MCP: an assistant can list, buy and check, and web pages cannot connect', async () => {
	const fake = coinbase();
	const { base, close } = await serve(open(fake).shop);
	const rpc = async (method, params, id = 1) => (await post(`${base}/mcp`, { jsonrpc: '2.0', id, method, params })).json();
	assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
	assert.deepEqual((await rpc('tools/list')).result.tools.map((t) => t.name), ['list_products', 'create_checkout', 'get_checkout']);
	const made = (await rpc('tools/call', { name: 'create_checkout', arguments: { sku: 'beans' } })).result;
	assert.equal(made.structuredContent.amount, '18.00');
	const bad = (await rpc('tools/call', { name: 'create_checkout', arguments: { sku: 'x' } })).result;
	assert.equal(bad.isError, true);
	assert.equal((await rpc('tools/call', { name: 'constructor' })).error.code, -32602);
	assert.equal((await post(`${base}/mcp`, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
	assert.equal((await post(`${base}/mcp`, {}, { origin: 'https://evil.test' })).status, 403);
	close();
});

test('the agent skill reaches the same shop', async () => {
	const { base, close } = await serve(open(coinbase()).shop);
	const ctx = { fetch, skillBaseURI: `${base}/skill/` };
	assert.equal((await skill.list_products({}, ctx)).products.length, 4);
	const order = await skill.create_checkout({ sku: 'flat-white' }, ctx);
	assert.equal(order.amount, '4.50');
	assert.equal((await skill.get_checkout({ id: order.id }, ctx)).paid, false);
	assert.equal((await skill.create_checkout({ sku: 'x' }, ctx)).error, 'unknown_product');
	close();
});

test('files outside public are not served, and forms cannot create orders', async () => {
	const { base, close } = await serve(open(coinbase()).shop);
	assert.equal((await fetch(`${base}/`)).status, 200);
	for (const path of ['/..%2fpackage.json', '/%2e%2e/src/app.js', '/..%2f.env']) {
		assert.equal((await fetch(base + path)).status, 404, path);
	}
	const form = await fetch(`${base}/api/checkouts`, { method: 'POST', body: new URLSearchParams({ sku: 'beans' }) });
	assert.equal(form.status, 415);
	close();
});

test('rate limit resets each minute', () => {
	let t = 0;
	const hit = rateLimiter(2, () => t);
	hit('a'); hit('a'); hit('b');
	assert.throws(() => hit('a'), /Too many/);
	t = 60_000;
	hit('a');
});
