// knock_receipt takes a URL from its caller, so it must only ever reach the
// receipt endpoint of the configured three.ws origin (GHSA-82vq-wgw3-rxpw).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { TOOLS } from '../src/index.js';

const receipt = TOOLS.find((t) => t.name === 'knock_receipt');

async function withFetch(fake, run) {
	const realFetch = globalThis.fetch;
	globalThis.fetch = fake;
	try {
		return await run();
	} finally {
		globalThis.fetch = realFetch;
	}
}

test('a genuine receipt URL is read', async () => {
	const calls = [];
	const out = await withFetch(
		async (url, init) => {
			calls.push({ url: String(url), init });
			return new Response(JSON.stringify({ knock: { id: 'k1', status: 'replied', reply: 'hello' } }), { status: 200 });
		},
		() => receipt.handler({ receipt_url: 'https://three.ws/api/knock/reply?id=k1&token=a%2Bb' }),
	);
	assert.deepEqual(out, { ok: true, knock: { id: 'k1', status: 'replied', reply: 'hello' } });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, 'https://three.ws/api/knock/reply?id=k1&token=a%2Bb');
	assert.equal(calls[0].init.redirect, 'error', 'a redirect must not carry the request to another host');
});

test('any other URL is refused before a request is made', async () => {
	const refused = [
		'http://127.0.0.1:8000/api/knock/reply?id=k1&token=t',
		'http://169.254.169.254/latest/meta-data/',
		'http://collector:8000/receipt/canary',
		'http://three.ws/api/knock/reply?id=k1&token=t',
		'https://three.ws:8443/api/knock/reply?id=k1&token=t',
		'https://three.ws.evil.example/api/knock/reply?id=k1&token=t',
		'https://three.ws@evil.example/api/knock/reply?id=k1&token=t',
		'https://user:pass@three.ws/api/knock/reply?id=k1&token=t',
		'https://three.ws/api/knock/door?id=k1&token=t',
		'https://three.ws/api/knock/reply/../inbox?id=k1&token=t',
		'https://three.ws/api/knock/reply?id=k1',
		'https://three.ws/api/knock/reply?token=t',
		'.evil.example/api/knock/reply?id=k1&token=t',
		'@evil.example/api/knock/reply?id=k1&token=t',
		'file:///etc/passwd',
		'not a receipt url',
	];
	let calls = 0;
	await withFetch(
		async () => {
			calls += 1;
			return new Response('{"knock":{}}', { status: 200 });
		},
		async () => {
			for (const url of refused) {
				await assert.rejects(() => receipt.handler({ receipt_url: url }), { code: 'invalid_receipt_url' }, url);
			}
		},
	);
	assert.equal(calls, 0, 'nothing was fetched');
});

test('an internal server is never contacted, and its answers never come back', async () => {
	let hits = 0;
	const server = http.createServer((req, res) => {
		hits += 1;
		res.statusCode = req.url.startsWith('/err') ? 500 : 200;
		res.end(JSON.stringify({ knock: { reply: 'internal-secret' } }));
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}`;
	try {
		for (const path of ['/ok', '/err', '/api/knock/reply?id=k1&token=t']) {
			await assert.rejects(() => receipt.handler({ receipt_url: base + path }), (err) => {
				assert.equal(err.code, 'invalid_receipt_url');
				assert.doesNotMatch(JSON.stringify({ message: err.message, body: err.body }), /internal-secret/);
				return true;
			});
		}
	} finally {
		server.close();
	}
	assert.equal(hits, 0);
});
