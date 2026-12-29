import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { withX402 } from '../../packages/x402-fetch/src/index.js';

// The README's own `fetchTerms`, run against made-up answers. Nothing is paid.
const readme = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
const [source] = readme.match(/async function fetchTerms[\s\S]*?\n}\n/);
const URL_MCP = 'https://mcp.example/';
const terms = { x402Version: 2, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '1000', asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', payTo: `0x${'5'.repeat(40)}` }] };
const wallet = { address: `0x${'2'.repeat(40)}`, signTypedData: async () => `0x${'1'.repeat(130)}` };

/** Calls through the README's fetch; `answer` is what the server says to a request without payment. */
async function call(answer) {
	const paid = [];
	const fetch = async (_url, init) => {
		const payment = new Headers(init?.headers).get('x-payment');
		paid.push(Boolean(payment));
		return payment ? Response.json({ ok: true }) : answer();
	};
	const fetchTerms = new Function('fetch', `${source}; return fetchTerms;`)(fetch);
	const res = await withX402(fetchTerms, { wallet, maxPaymentUsd: 0.1 })(URL_MCP, { method: 'POST', body: '{}' });
	return { status: res.status, paid };
}

test('payment terms are paid whether they come with 402 or 401, in the body or the header', async () => {
	const header = { 'payment-required': btoa(JSON.stringify(terms)) };
	for (const status of [402, 401]) {
		assert.deepEqual(await call(() => Response.json(terms, { status })), { status: 200, paid: [false, true] });
		assert.deepEqual(await call(() => new Response('', { status, headers: header })), { status: 200, paid: [false, true] });
	}
});

test('a 401 without payment terms stays a 401', async () => {
	assert.deepEqual(await call(() => Response.json({ error: 'unauthorized' }, { status: 401 })), { status: 401, paid: [false] });
	assert.deepEqual(await call(() => new Response('no', { status: 401 })), { status: 401, paid: [false] });
});
