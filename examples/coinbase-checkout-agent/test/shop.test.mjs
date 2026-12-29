// Coinbase itself is replaced by a recorder here, so these run offline. They check what we
// send and how we treat each answer. `npm run check` is the test against the real service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createHmac, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { createToken } from '../src/cdp-auth.js';
import { verifyWebhook } from '../src/webhook.js';
import { loadShop } from '../src/config.js';
import { createShop } from '../src/shop.js';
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
	server.unref(); // a failed test must not keep the run open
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

test('a PEM key on another curve is refused', () => {
	const keySecret = generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
	assert.throws(() => createToken({ keyId: 'k', keySecret, method: 'GET', url: 'https://a.test/b' }), /P-256/);
});

test('each request to Coinbase carries its token, a new idempotency key and a timeout', async () => {
	const fake = coinbase();
	const { shop } = open(fake);
	await shop.buy({ sku: 'beans' });
	await shop.buy({ sku: 'beans' });
	const [a, b] = fake.calls.map((call) => call.init);
	const [h, c, s] = a.headers.authorization.replace(/^Bearer /, '').split('.');
	assert.ok(verify(null, Buffer.from(`${h}.${c}`), ed.publicKey, Buffer.from(s, 'base64url')));
	assert.match(a.headers['x-idempotency-key'], /^[0-9a-f-]{36}$/);
	assert.notEqual(a.headers['x-idempotency-key'], b.headers['x-idempotency-key']);
	assert.ok(a.signal instanceof AbortSignal);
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
	for (const quantity of [-1, 0, 1.5, 21, '2']) {
		assert.equal((await post(`${base}/api/checkouts`, { sku: 'croissant', quantity })).status, 400, String(quantity));
	}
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
	const noId = coinbase({ answer: () => Response.json({ status: 'ACTIVE', url: 'https://payments.coinbase.com/x' }) });
	await assert.rejects(open(noId).shop.buy({ sku: 'beans' }), /usable checkout link/);
});

test('without a key the shop says what to do', async () => {
	const { base, close } = await serve(loadShop({}, () => assert.fail('must not call out')).shop);
	const res = await post(`${base}/api/checkouts`, { sku: 'beans' });
	assert.equal(res.status, 503);
	assert.match((await res.json()).message, /CDP_API_KEY_ID/);
	close();
});

test('a malformed key is named, and is never sent or shown', async () => {
	const pem = '-----BEGIN PRIVATE KEY-----\nc2VjcmV0\n-----END PRIVATE KEY-----';
	for (const CDP_API_KEY_SECRET of [edSecret.slice(0, 40), pem]) {
		const fake = coinbase();
		const { base, close } = await serve(open(fake, { CDP_API_KEY_SECRET }).shop);
		const res = await post(`${base}/api/checkouts`, { sku: 'beans' });
		assert.equal(res.status, 503);
		const { error, message } = await res.json();
		assert.equal(error, 'bad_key');
		assert.match(message, /CDP_API_KEY_SECRET/);
		assert.ok(!message.includes(CDP_API_KEY_SECRET));
		assert.equal(fake.calls.length, 0);
		close();
	}
});

test('webhooks: genuine accepted, altered or old refused', async () => {
	const fake = coinbase();
	const { shop } = open(fake);
	const { id } = await shop.buy({ sku: 'beans' });
	const { base, close } = await serve(shop, { webhookSecret: 's3cret' });
	const payload = JSON.stringify({ id, status: 'COMPLETED', eventType: 'checkout.payment.success' });
	const signed = (t, body = payload, secret = 's3cret') =>
		`t=${t},h=content-type,v1=${createHmac('sha256', secret).update(`${t}.content-type.application/json.${body}`).digest('hex')}`;
	const now = Math.floor(Date.now() / 1000);
	const send = (signature, body = payload, type = 'application/json') =>
		fetch(`${base}/webhooks/coinbase`, { method: 'POST', headers: { 'content-type': type, 'x-webhook-signature': signature }, body });
	assert.equal((await send(signed(now, '{}'))).status, 400);
	assert.equal((await send(signed(now - 3600))).status, 400);
	assert.equal((await send(signed(now + 3600))).status, 400);
	assert.equal((await send(signed(now), payload, 'text/plain')).status, 400);
	assert.equal((await send(signed(now, 'not json'), 'not json')).status, 400);
	assert.equal((await shop.status(id)).paid, false);
	assert.equal((await send(signed(now))).status, 200);
	assert.equal((await shop.status(id)).paid, true);
	close();
});

test('webhooks: without a secret, one signed with an empty secret is refused', () => {
	const t = Math.floor(Date.now() / 1000);
	const signature = `t=${t},h=content-type,v1=${createHmac('sha256', '').update(`${t}.content-type.application/json.{}`).digest('hex')}`;
	for (const secret of ['', undefined]) {
		assert.equal(verifyWebhook({ payload: '{}', signature, secret, headers: { 'content-type': 'application/json' } }), false);
	}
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

test('rate limit: a flood of new callers does not reset anyone', () => {
	const hit = rateLimiter(1, () => 0);
	hit('a');
	for (let i = 0; i < 4999; i++) hit(`other-${i}`);
	assert.throws(() => hit('one-more'), /Too many/);
	assert.throws(() => hit('a'), /Too many/);
});

test('only create_checkout uses up the MCP rate limit', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // stay within one minute
	const { base, close } = await serve(open(coinbase()).shop);
	const call = (name, args) =>
		post(`${base}/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
	for (let i = 0; i < 25; i++) assert.equal((await call('list_products')).status, 200);
	for (let i = 0; i < 20; i++) assert.equal((await call('create_checkout', { sku: 'beans' })).status, 200);
	assert.equal((await call('create_checkout', { sku: 'beans' })).status, 429);
	close();
});

test('an MCP tool name that is not text cannot get past the rate limit', async () => {
	const fake = coinbase();
	const { base, close } = await serve(open(fake).shop);
	for (const name of [['create_checkout'], { toString: 1, valueOf: 1 }, null]) {
		const params = { name, arguments: { sku: 'beans' } };
		const res = await post(`${base}/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params });
		assert.equal((await res.json()).error?.code, -32602);
	}
	assert.equal(fake.calls.length, 0);
	close();
});

test('one address can create 20 checkouts a minute over HTTP', async (t) => {
	t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // stay within one minute
	const fake = coinbase();
	const { base, close } = await serve(open(fake).shop);
	for (let i = 0; i < 20; i++) assert.equal((await post(`${base}/api/checkouts`, { sku: 'beans' })).status, 200);
	assert.equal((await post(`${base}/api/checkouts`, { sku: 'beans' })).status, 429);
	assert.equal(fake.calls.length, 20);
	close();
});

test('a body over 64 KB is refused and the connection is closed', async () => {
	const { base, close } = await serve(open(coinbase()).shop);
	const res = await post(`${base}/api/checkouts`, { sku: 'x'.repeat(70_000) });
	assert.equal(res.status, 413);
	assert.equal(res.headers.get('connection'), 'close');
	close();
});

test('HEAD answers like GET, without a body', async () => {
	const { base, close } = await serve(open(coinbase()).shop);
	for (const path of ['/', '/api/shop']) {
		const res = await fetch(base + path, { method: 'HEAD' });
		assert.equal(res.status, 200, path);
		assert.equal(await res.text(), '');
	}
	assert.equal((await fetch(`${base}/nope`, { method: 'HEAD' })).status, 404);
	close();
});

test('GET /mcp answers 405, which MCP clients read as "no event stream"', async () => {
	const { base, close } = await serve(open(coinbase()).shop);
	const res = await fetch(`${base}/mcp`);
	assert.equal(res.status, 405);
	assert.equal(res.headers.get('allow'), 'POST');
	close();
});

test('odd paths are refused without a server error', async () => {
	const { base, close } = await serve(open(coinbase()).shop);
	// node:http sends the path untouched; fetch would tidy it first.
	const status = (path) =>
		new Promise((done, fail) => {
			const req = request(base, { path }, (res) => done(res.resume().statusCode));
			req.on('error', fail).end();
		});
	assert.equal(await status('/%00'), 404);
	assert.equal(await status('/index.html/x'), 404);
	assert.equal(await status(`/${'a'.repeat(5000)}`), 404);
	assert.equal(await status('//'), 400);
	assert.equal(await status('/%E0%A4%A'), 400);
	close();
});

test('a sku that is not text is refused, by HTTP and by MCP', async () => {
	const fake = coinbase();
	const { base, close } = await serve(open(fake).shop);
	const sku = { toString: 1, valueOf: 1 };
	assert.equal((await post(`${base}/api/checkouts`, { sku })).status, 400);
	const params = { name: 'create_checkout', arguments: { sku } };
	const res = await post(`${base}/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params });
	assert.equal((await res.json()).result.isError, true);
	assert.equal(fake.calls.length, 0);
	close();
});

test('broken answers from Coinbase are reported as Coinbase errors', async () => {
	const cut = () =>
		new Response(new ReadableStream({ start: (c) => c.error(new Error('timed out')) }), { status: 200 });
	await assert.rejects(open(coinbase({ answer: cut })).shop.buy({ sku: 'beans' }), { code: 'unreachable', status: 502 });
	const page = () => new Response('<html>');
	await assert.rejects(open(coinbase({ answer: page })).shop.buy({ sku: 'beans' }), { code: 'coinbase_error', status: 502 });
	const long = () => new Response('x'.repeat(10_000), { status: 500 });
	await assert.rejects(open(coinbase({ answer: long })).shop.buy({ sku: 'beans' }), (err) => err.message.length < 400);
	const denied = () => new Response('Unauthorized', { status: 401 });
	await assert.rejects(open(coinbase({ answer: denied })).shop.buy({ sku: 'beans' }), { code: 'http_401', message: /View/ });
});

test('an x402 link that is not on coinbase.com is dropped', async () => {
	const answer = (x402_url) => () =>
		Response.json({ id: 'a', status: 'ACTIVE', url: 'https://payments.coinbase.com/x', x402_url });
	const good = 'https://api.cdp.coinbase.com/x402';
	assert.equal((await open(coinbase({ answer: answer(good) })).shop.buy({ sku: 'beans' })).x402Url, good);
	assert.equal((await open(coinbase({ answer: answer('https://evil.test/') })).shop.buy({ sku: 'beans' })).x402Url, undefined);
});

const catalog = { shop: 'Test', currency: 'USD', products: [{ sku: 'a', name: 'A', price: '1.00' }] };
const link = 'https://payments.coinbase.com/x';

test('many people watching one order cause one Coinbase request every two seconds', async () => {
	let t = 10_000;
	let gets = 0;
	const checkouts = {
		create: async () => ({ id: 'a', status: 'ACTIVE', url: link }),
		get: async () => (gets++, { status: 'ACTIVE' }),
	};
	const shop = createShop({ catalog, checkouts, now: () => t });
	await shop.buy({ sku: 'a' });
	await Promise.all(Array.from({ length: 50 }, () => shop.status('a')));
	await shop.status('a');
	assert.equal(gets, 1);
	t += 2000;
	await shop.status('a');
	assert.equal(gets, 2);
});

test('while Coinbase fails, it is still asked only once every two seconds', async () => {
	let t = 10_000;
	let gets = 0;
	const checkouts = {
		create: async () => ({ id: 'a', status: 'ACTIVE', url: link }),
		get: async () => {
			gets++;
			throw new Error('429');
		},
	};
	const shop = createShop({ catalog, checkouts, now: () => t });
	await shop.buy({ sku: 'a' });
	await assert.rejects(shop.status('a'), /429/);
	for (let i = 0; i < 10; i++) assert.equal((await shop.status('a')).status, 'ACTIVE');
	assert.equal(gets, 1);
	t += 2000;
	await assert.rejects(shop.status('a'), /429/);
	assert.equal(gets, 2);
});

test('the 501st order drops the oldest one', async () => {
	let n = 0;
	const checkouts = {
		create: async () => ({ id: `id-${++n}`, status: 'ACTIVE', url: link }),
		get: async () => ({ status: 'ACTIVE' }),
	};
	const shop = createShop({ catalog, checkouts });
	for (let i = 0; i < 500; i++) await shop.buy({ sku: 'a' });
	assert.equal((await shop.status('id-1')).id, 'id-1');
	await shop.buy({ sku: 'a' });
	await assert.rejects(shop.status('id-1'), { code: 'unknown_checkout' });
	assert.equal((await shop.status('id-2')).id, 'id-2');
});

test('a late poll or webhook cannot undo a payment, but a refund counts', async () => {
	let answer;
	const checkouts = {
		create: async () => ({ id: 'a', status: 'ACTIVE', url: link }),
		get: () => new Promise((done) => (answer = done)),
	};
	const shop = createShop({ catalog, checkouts });
	await shop.buy({ sku: 'a' });
	const polling = shop.status('a');
	shop.applyWebhook({ id: 'a', status: 'COMPLETED' });
	answer({ status: 'PROCESSING' });
	assert.equal((await polling).paid, true);
	shop.applyWebhook({ id: 'a', status: 'FAILED' });
	assert.equal((await shop.status('a')).paid, true);
	shop.applyWebhook({ id: 'a', status: 'REFUNDED' });
	shop.applyWebhook({ id: 'a', status: 'COMPLETED' });
	assert.equal((await shop.status('a')).status, 'REFUNDED');
});
