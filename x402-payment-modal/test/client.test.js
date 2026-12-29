// Core-path tests for the browser entry point (src/index.js) and the built
// bundle it produces.
//
// Two layers:
//   1. Off-browser import. The module is imported by bundlers and by SSR
//      frameworks (Next.js renders the React wrapper's tree on the server), so
//      `import`ing it outside a browser must not throw and must expose the
//      documented exports.
//   2. Real browser. A real HTTP server answers a real x402 402 challenge,
//      Chromium loads the real bundle, and a real click drives the modal to the
//      price it read off the wire. No stubs, no fake wallet: the flow is
//      asserted up to the point where a wallet signature would be required.
//      Skipped (not failed) when Playwright is unavailable, so the package
//      still tests standalone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solanaAccept } from '../server/checkout.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// Clearly-synthetic placeholder address (valid base58, 32-44 chars).
const ADDR = 'So11111111111111111111111111111111111111112';

test('the client entry imports off-browser and exposes the documented API', async () => {
	assert.equal(typeof globalThis.window, 'undefined', 'this test must run without a DOM');
	const mod = await import('../src/index.js');
	for (const name of ['pay', 'configure', 'init', 'version', 'USDC_MINT_SOLANA', 'THREE_MINT', 'KNOWN_SOLANA_TOKENS']) {
		assert.ok(name in mod, `missing export: ${name}`);
	}
	assert.equal(typeof mod.pay, 'function');
	assert.equal(typeof mod.configure, 'function');
	assert.equal(typeof mod.init, 'function');
});

test('the exported version tracks package.json', async () => {
	const { version } = await import('../src/index.js');
	assert.equal(version, pkg.version);
});

test('configure shallow-merges nested config and returns the resolved config', async () => {
	const { configure } = await import('../src/index.js');
	const cfg = configure({ checkoutOrigin: 'https://pay.example.com', brand: { name: 'Example' } });
	assert.equal(cfg.checkoutOrigin, 'https://pay.example.com');
	assert.equal(cfg.brand.name, 'Example');
	// The untouched half of `brand` survives the merge.
	assert.equal(cfg.brand.url, 'https://three.ws');
	// Restore the defaults for any later test in this process.
	configure({ checkoutOrigin: null, brand: { name: 'three.ws', url: 'https://three.ws' } });
});

test('pay rejects without an endpoint', async () => {
	const { pay } = await import('../src/index.js');
	await assert.rejects(() => pay({}), /endpoint is required/);
});

test('the client and server agree on the well-known Solana mints', async () => {
	const client = await import('../src/index.js');
	const server = await import('../server/checkout.js');
	assert.equal(client.THREE_MINT, server.THREE_MINT);
	assert.equal(client.USDC_MINT_SOLANA, server.USDC_MINT_SOLANA);
});

// ── Real-browser core path ───────────────────────────────────────────────────

async function loadChromium() {
	try {
		const { chromium } = await import('playwright');
		return chromium;
	} catch {
		return null;
	}
}

// Prefer the built bundle so this also proves the build output runs in a
// browser; fall back to source when `npm run build` has not been run yet.
function bundlePath() {
	const min = join(root, 'dist/x402.min.js');
	return existsSync(min) ? min : join(root, 'src/index.js');
}

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>x402 core path</title></head>
<body>
<button id="buy"
  data-x402-endpoint="/api/paid/hello"
  data-x402-merchant="Core Path"
  data-x402-action="Say hello">Pay &amp; Run</button>
<script type="module" src="/x402.js"></script>
</body></html>`;

test('a real 402 challenge drives the modal to its price in a browser', async (t) => {
	const chromium = await loadChromium();
	if (!chromium) return t.skip('playwright is not installed');

	const bundle = await readFile(bundlePath(), 'utf8');
	const challenge = {
		x402Version: 2,
		error: 'Payment required',
		resource: { url: 'http://127.0.0.1/api/paid/hello', description: 'A friendly hello.', mimeType: 'application/json' },
		accepts: [solanaAccept({ token: 'usdc', uiAmount: 0.25, payTo: ADDR, feePayer: ADDR, maxTimeoutSeconds: 60 })],
	};

	const server = createServer((req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		if (url.pathname === '/x402.js') {
			res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
			return res.end(bundle);
		}
		if (url.pathname === '/api/paid/hello') {
			res.writeHead(402, { 'content-type': 'application/json' });
			return res.end(JSON.stringify(challenge));
		}
		res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
		res.end(PAGE);
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}`;

	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const consoleErrors = [];
		page.on('pageerror', (err) => consoleErrors.push(String(err)));
		await page.goto(`${base}/`, { waitUntil: 'load' });

		// The module exposes itself for inline scripts and auto-binds the button.
		await page.waitForFunction(() => Boolean(window.X402));
		const api = await page.evaluate(() => ({
			version: window.X402.version,
			keys: Object.keys(window.X402).sort(),
			usdc: window.X402.tokens.USDC_MINT_SOLANA,
			bound: document.getElementById('buy').dataset.x402Bound,
		}));
		assert.equal(api.version, pkg.version);
		assert.deepEqual(api.keys, ['configure', 'init', 'pay', 'tokens', 'version']);
		assert.equal(api.usdc, challenge.accepts[0].asset, 'the bundle disagrees with the server on the USDC mint');
		assert.equal(api.bound, '1', 'the auto-binder did not bind the button');

		// Click: the modal mounts, fetches the endpoint, and renders what the
		// real 402 said. 0.25 USDC at 6 decimals is 250000 atomic units.
		await page.click('#buy');
		const dialog = page.locator('.x402-overlay [role="dialog"]');
		await dialog.waitFor({ state: 'visible', timeout: 10_000 });
		await page.waitForFunction(() => document.querySelector('[data-price]')?.textContent?.includes('0.25'), null, { timeout: 10_000 });

		assert.match(await page.locator('[data-price]').innerText(), /0\.25/);
		assert.match(await page.locator('[data-price]').innerText(), /USDC/);
		assert.match(await page.locator('[data-network]').innerText(), /Solana/i);
		assert.equal(await page.locator('[data-action]').innerText(), 'Say hello');
		// textContent, not innerText: the header uppercases the merchant in CSS.
		assert.equal(await page.locator('[data-merchant]').textContent(), 'Core Path');

		// Esc closes the modal, which is how `pay()` reports a cancellation.
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'detached', timeout: 10_000 });

		assert.deepEqual(consoleErrors, [], 'the page threw');
	} finally {
		await browser.close();
		await new Promise((resolve) => server.close(resolve));
	}
});

test('switching to an unknown token updates the price and the authorization line in a browser', async (t) => {
	const chromium = await loadChromium();
	if (!chromium) return t.skip('playwright is not installed');

	// The source, not the bundle: dist/ may predate the code under test.
	const source = await readFile(join(root, 'src/index.js'), 'utf8');
	const usdc = solanaAccept({ token: 'usdc', uiAmount: 0.25, payTo: ADDR, feePayer: ADDR });
	const accepts = [usdc, { ...usdc, asset: ADDR, amount: '25000000000000000000', extra: { ...usdc.extra, name: 'USDC', decimals: 12 } },
		{ scheme: 'exact', network: 'eip155:8453', asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: '0x0000000000000000000000000000000000000002', amount: usdc.amount }];
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route('**/*', (route) => {
			const { origin, pathname } = new URL(route.request().url());
			if (origin !== 'http://shop.test') return route.abort();
			if (pathname === '/x402.js') return route.fulfill({ contentType: 'text/javascript', body: source });
			if (pathname === '/paid') return route.fulfill({ status: 402, contentType: 'application/json', body: JSON.stringify({ x402Version: 2, accepts }) });
			return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="/x402.js"></script>' });
		});
		await page.addInitScript(() => {
			window.solana = { isPhantom: true, signTransaction() {} };
			window.solflare = { isSolflare: true, signTransaction() {} };
			window.ethereum = {};
		});
		await page.goto('http://shop.test/');
		await page.waitForFunction(() => Boolean(window.X402));
		await page.evaluate(() => { window.X402.pay({ endpoint: '/paid' }).catch(() => {}); });

		const trust = page.locator('.x402-trust span');
		await trust.waitFor();
		assert.match(await trust.innerText(), /exactly 0\.25 USDC/);
		await page.click(`[data-token-asset="${ADDR}"]`);
		assert.match(await page.locator('[data-price]').innerText(), /25,000,000,000,000,000,000 units\s+So11…1112/);
		assert.match(await trust.innerText(), new RegExp(`25,000,000,000,000,000,000 units .* of ${ADDR}`));
		assert.match(await trust.innerText(), /Base: You authorize exactly 0\.25 USDC/);
		assert.doesNotMatch(await page.locator('.x402-token-pill.x402-on').innerText(), /USDC/);
		const metas = await page.locator('.x402-wallet-meta').allInnerTexts();
		assert.deepEqual(metas, ['Solana · 25,000,000,000,000,000,000 units So11…1112', 'Solana · 25,000,000,000,000,000,000 units So11…1112', 'Base · 0.25 USDC']);
		for (const width of [900, 360]) {
			await page.setViewportSize({ width, height: 800 });
			const overflow = await page.locator('.x402-modal').evaluate((el) => el.scrollWidth - el.clientWidth);
			assert.ok(overflow <= 0, `the full address must wrap inside the modal at ${width}px`);
			const gap = await page.locator('[data-price]').evaluate((el) => {
				const digits = document.createRange();
				digits.selectNodeContents(el);
				return document.querySelector('[data-network]').getBoundingClientRect().left - digits.getBoundingClientRect().right;
			});
			assert.ok(gap >= 0, `the price must stay clear of the network badge at ${width}px`);
		}
	} finally {
		await browser.close();
	}
});

// The X-PAYMENT-RESPONSE header is merchant-controlled. Its `transaction` field
// reaches the receipt's innerHTML, so it must be validated as a transaction id
// and escaped; a quote in it must never be able to break out of the href.
test('the receipt tx row refuses and escapes a hostile transaction string', async () => {
	const { receiptTxRowHtml, isTxId } = await import('../src/index.js');
	const evil = 'x" onmouseover="alert(1)" data-x="';
	assert.equal(isTxId(evil), false);
	const explorer = `https://solscan.io/tx/${evil}`;
	const html = receiptTxRowHtml(evil, explorer);
	assert.ok(!html.includes('onmouseover="'), 'attribute breakout must not survive');
	assert.ok(!html.includes('<a '), 'no link for an invalid transaction id');
	assert.ok(!html.includes('"alert'), html);
	const tag = receiptTxRowHtml('<img src=x onerror=alert(1)>', null);
	assert.ok(!tag.includes('<img'), 'markup in the id must be escaped');
});

test('the receipt tx row links a well-formed Solana signature and EVM hash', async () => {
	const { receiptTxRowHtml, isTxId } = await import('../src/index.js');
	const sig = '5'.repeat(88);
	const evmHash = `0x${'ab'.repeat(32)}`;
	assert.ok(isTxId(sig));
	assert.ok(isTxId(evmHash));
	assert.match(receiptTxRowHtml(sig, `https://solscan.io/tx/${sig}`), /<a href="https:\/\/solscan\.io\/tx\/5{88}"/);
	assert.match(receiptTxRowHtml(evmHash, `https://basescan.org/tx/${evmHash}`), /<a href="https:\/\/basescan\.org\/tx\/0x/);
	assert.equal(receiptTxRowHtml('', null), '');
});

// README: `method` is "GET, or POST when body is set". fetch refuses a GET with
// a body before the endpoint is contacted, so pay() must choose POST itself.
test('a body without an explicit method is sent as POST', async (t) => {
	const { requestMethod } = await import('../src/index.js');
	assert.equal(typeof requestMethod, 'function', 'requestMethod is not exported');
	assert.equal(requestMethod({ endpoint: '/api/paid', body: { text: 'hi' } }), 'POST');
	assert.equal(requestMethod({ endpoint: '/api/paid', body: '{"text":"hi"}' }), 'POST');
	assert.equal(requestMethod({ endpoint: '/api/paid' }), 'GET');
	assert.equal(requestMethod({ endpoint: '/api/paid', method: 'PUT', body: '{}' }), 'PUT');
	assert.equal(requestMethod({ endpoint: '/api/paid', method: 'POST' }), 'POST');
});

test('pay({ endpoint, body }) reaches the endpoint as a POST in a browser', async (t) => {
	const chromium = await loadChromium();
	if (!chromium) return t.skip('playwright is not installed');

	const bundle = await readFile(bundlePath(), 'utf8');
	const challenge = {
		x402Version: 2,
		error: 'Payment required',
		resource: { url: 'http://127.0.0.1/api/paid/echo', description: 'Echo.', mimeType: 'application/json' },
		accepts: [solanaAccept({ token: 'usdc', uiAmount: 0.25, payTo: ADDR, feePayer: ADDR, maxTimeoutSeconds: 60 })],
	};
	const seen = [];

	const server = createServer((req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		if (url.pathname === '/x402.js') {
			res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
			return res.end(bundle);
		}
		if (url.pathname === '/api/paid/echo') {
			const chunks = [];
			req.on('data', (c) => chunks.push(c));
			req.on('end', () => {
				seen.push({ method: req.method, body: Buffer.concat(chunks).toString('utf8') });
				res.writeHead(402, { 'content-type': 'application/json' });
				res.end(JSON.stringify(challenge));
			});
			return;
		}
		res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
		res.end('<!doctype html><html><head><meta charset="utf-8"><title>x402 method</title></head><body><script type="module" src="/x402.js"></script></body></html>');
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const base = `http://127.0.0.1:${server.address().port}`;

	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`${base}/`, { waitUntil: 'load' });
		await page.waitForFunction(() => Boolean(window.X402));
		await page.evaluate(() => {
			window.X402.pay({ endpoint: '/api/paid/echo', body: { text: 'hi' } }).catch(() => {});
		});
		await page.waitForFunction(() => document.querySelector('[data-price]')?.textContent?.includes('0.25'), null, { timeout: 10_000 });
		assert.equal(seen.length > 0, true, 'the endpoint was never contacted');
		assert.equal(seen[0].method, 'POST');
		assert.equal(seen[0].body, '{"text":"hi"}');
		await page.keyboard.press('Escape');
	} finally {
		await browser.close();
		await new Promise((resolve) => server.close(resolve));
	}
});
