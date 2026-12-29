// What the buyer is shown and what the caps count must match what is signed.
//
// Drives the public `pay()` from the 402 challenge to the wallet prompt with a
// fake page, wallet, storage and merchant. The signature covers the raw atomic
// amount, so these tests compare it with the price text and the cap decision.

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { pay } from '../src/index.js';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const THREE = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const OTHER_ERC20 = '0x00000000000000000000000000000000000000Aa';
const OTHER_MINT = 'So11111111111111111111111111111111111111112';
const BUYER = '0x0000000000000000000000000000000000000b0b';
const PAY_TO = '0x0000000000000000000000000000000000000002';

const evm = (fields = {}) => ({ scheme: 'exact', network: 'eip155:8453', asset: BASE_USDC, payTo: PAY_TO, amount: '100000000', extra: { name: 'USD Coin', decimals: 6, version: '2' }, ...fields });
const solana = (fields = {}) => ({ scheme: 'exact', network: SOLANA, asset: SOLANA_USDC, payTo: OTHER_MINT, amount: '100000000', extra: { name: 'USDC', decimals: 6, feePayer: OTHER_MINT }, ...fields });

const text = (html) => html.replace(/<wbr>/g, '').replace(/<[^>]*>/g, ' ').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

// Just enough of an element for the modal: children are created on first lookup
// and every innerHTML written is kept, so a passing message is still visible.
function fakeElement() {
	const children = new Map();
	let html = '';
	return {
		history: [],
		style: { setProperty() {} },
		dataset: {},
		classList: { add() {}, remove() {}, toggle() {} },
		get innerHTML() { return html; },
		set innerHTML(v) { html = v; this.history.push(text(v)); },
		addEventListener() {},
		setAttribute() {},
		appendChild() {},
		remove() {},
		focus() {},
		querySelectorAll: () => [],
		querySelector(sel) {
			if (!children.has(sel)) children.set(sel, fakeElement());
			return children.get(sel);
		},
	};
}

const GLOBALS = ['document', 'window', 'localStorage', 'fetch', 'requestAnimationFrame', 'location'];
const originals = GLOBALS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
afterEach(() => {
	for (const [k, desc] of originals) {
		if (desc) Object.defineProperty(globalThis, k, desc);
		else delete globalThis[k];
	}
});

// Open the modal on `accepts` and wait until it settles: paid, stopped on an
// error, or (without autoConnect) showing the wallet picker.
async function open({ accepts, wallet = 'evm', extensions, ...opts }) {
	let overlay;
	let styles;
	const signed = [];
	const requests = [];
	const storage = new Map();
	const ethereum = {
		async request({ method, params }) {
			if (method === 'eth_requestAccounts') return [BUYER];
			if (method === 'eth_chainId') return '0x2105';
			if (method === 'eth_signTypedData_v4') { signed.push(JSON.parse(params[1])); return '0xsig'; }
			throw new Error(`unexpected wallet call ${method}`);
		},
	};
	const phantom = {
		isPhantom: true,
		connect: async () => ({ publicKey: OTHER_MINT }),
		signTransaction: async (tx) => { signed.push(tx); return tx; },
	};
	const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
	set('requestAnimationFrame', () => {});
	set('location', { origin: 'https://shop.example', href: 'https://shop.example/' });
	set('document', {
		getElementById: () => null,
		createElement: () => fakeElement(),
		addEventListener() {},
		removeEventListener() {},
		querySelector: () => null,
		querySelectorAll: () => [],
		head: { appendChild(el) { styles = el.textContent; } },
		body: { appendChild(el) { overlay = el; } },
		documentElement: fakeElement(),
	});
	set('window', {
		addEventListener() {},
		removeEventListener() {},
		dispatchEvent() {},
		...(wallet !== 'solana' && { ethereum }),
		...(wallet !== 'evm' && { solana: phantom, phantom: { solana: phantom } }),
	});
	set('localStorage', { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) });
	set('fetch', async (url, init = {}) => {
		requests.push(String(url));
		if (init.headers?.['X-PAYMENT']) return new Response('"done"', { status: 200, headers: { 'content-type': 'application/json' } });
		if (String(url).includes('action=prepare')) return new Response('{"error":"prepare reached"}', { status: 500 });
		return new Response(JSON.stringify({ x402Version: 2, accepts, extensions }), { status: 402, headers: { 'content-type': 'application/json' } });
	});

	let outcome;
	pay({ endpoint: 'https://shop.example/paid', autoConnect: true, ...opts }).then((v) => { outcome = v; }, () => {});
	const body = () => overlay.querySelector('[data-body]');
	const settled = () => outcome || /data-retry|x402-wallet-buttons|data-action="pay"/.test(body().innerHTML);
	for (let i = 0; i < 200 && !settled(); i++) await new Promise((r) => setTimeout(r, 5));
	assert.ok(settled(), `the modal never settled: ${text(body().innerHTML)}`);
	return {
		outcome, signed, requests, storage, styles,
		priceHtml: overlay.querySelector('[data-price]').innerHTML,
		price: text(overlay.querySelector('[data-price]').innerHTML),
		network: overlay.querySelector('[data-network]').textContent,
		panel: text(body().innerHTML),
		seen: [...overlay.querySelector('[data-price]').history, ...body().history].join('\n'),
	};
}

test('a known token is priced from the built-in table whatever the merchant declares', async () => {
	for (const extra of [{ name: 'USD Coin', decimals: 18 }, { name: 'Pennies', decimals: 12 }, { decimals: 0 }, {}]) {
		const e = await open({ accepts: [evm({ extra })], autoConnect: false });
		assert.equal(e.price, '100.00 USDC', JSON.stringify(extra));
		const s = await open({ accepts: [solana({ extra })], wallet: 'solana', autoConnect: false });
		assert.equal(s.price, '100.00 USDC', JSON.stringify(extra));
	}
});

test('an EVM address is recognised in any letter case', async () => {
	for (const asset of [BASE_USDC.toLowerCase(), `0x${BASE_USDC.slice(2).toUpperCase()}`]) {
		const m = await open({ accepts: [evm({ asset, extra: { name: 'USD Coin', decimals: 18 } })], autoConnect: false });
		assert.equal(m.price, '100.00 USDC');
	}
});

test('a token address is only known on its own network', async () => {
	const m = await open({ accepts: [evm({ network: 'eip155:10' })], autoConnect: false });
	assert.doesNotMatch(m.price, /USDC/);
});

test('the sign-in screen offers to pay the real price', async () => {
	const extensions = { 'sign-in-with-x': { info: { domain: 'shop.example' }, supportedChains: [{ type: 'eip191', chainId: 'eip155:8453' }] } };
	const known = await open({ accepts: [evm({ extra: { name: 'USD Coin', decimals: 18 } })], extensions });
	assert.match(known.panel, /Pay 100\.00 USDC instead/);
	const unknown = await open({ accepts: [evm({ asset: OTHER_ERC20 })], extensions });
	assert.match(unknown.panel, /Pay 100,000,000 units 0x00…00Aa instead/);
});

test('declared decimals cannot bring a known token under a cap', async () => {
	const caps = { maxPerCall: 1_000_000 };
	const e = await open({ accepts: [evm({ extra: { name: 'USD Coin', decimals: 18 } })], caps });
	assert.match(e.panel, /Per-call cap exceeded \(100000000 > 1000000 µUSD\)/);
	assert.equal(e.signed.length, 0);
	const s = await open({ accepts: [solana({ extra: { name: 'USDC', decimals: 12 } })], wallet: 'solana', caps });
	assert.match(s.panel, /Per-call cap exceeded/);
	assert.ok(!s.requests.some((u) => u.includes('prepare')));
});

test('a declared name cannot take a known token out of the cap accounting', async () => {
	const m = await open({ accepts: [evm({ amount: '10000', extra: { name: 'Pennies', decimals: 2 } })], caps: { maxPerCall: 1_000_000 } });
	assert.ok(m.outcome?.ok);
	assert.equal(m.signed[0].message.value, '10000');
	assert.deepEqual([...m.storage.values()], ['10000', '10000']);
});

test('an unknown token is shown by address and raw amount, never as USDC', async () => {
	for (const extra of [{ name: 'USDC', decimals: 12 }, { name: 'USD Coin', decimals: 18 }, { decimals: 6 }, {}, undefined]) {
		const e = await open({ accepts: [evm({ asset: OTHER_ERC20, extra })], autoConnect: false });
		assert.equal(e.price, '100,000,000 units 0x00…00Aa');
		assert.ok(e.panel.includes(OTHER_ERC20), 'the full address is on the connect screen');
		assert.doesNotMatch(e.seen, /USDC|USD Coin/);
		const s = await open({ accepts: [solana({ asset: OTHER_MINT, extra })], wallet: 'solana', autoConnect: false });
		assert.equal(s.price, '100,000,000 units So11…1112');
		assert.ok(s.panel.includes(OTHER_MINT));
		assert.doesNotMatch(s.seen, /USDC|USD Coin/);
	}
});

test('an unknown token stays labelled by address through to the signature', async () => {
	const m = await open({ accepts: [evm({ asset: OTHER_ERC20, extra: { name: 'USDC', decimals: 12 } })] });
	assert.ok(m.outcome?.ok);
	assert.match(m.seen, /Authorize 100,000,000 units 0x00…00Aa/);
	assert.doesNotMatch(m.seen, /USDC/);
	// The contract's own signing domain still comes from the merchant.
	assert.equal(m.signed[0].domain.name, 'USDC');
});

test('an unknown EVM token without a name is not signed for as USD Coin', async () => {
	const m = await open({ accepts: [evm({ asset: OTHER_ERC20, extra: {} })] });
	assert.equal(m.signed.length, 0);
	assert.match(m.panel, /extra\.name/);
});

test('any cap refuses a token whose dollar value is unknown', async () => {
	for (const key of ['maxPerCall', 'maxPerHour', 'maxPerDay']) {
		const caps = { [key]: 1_000_000 };
		const e = await open({ accepts: [evm({ asset: OTHER_ERC20, amount: '1' })], caps });
		assert.match(e.panel, /cap cannot be checked for 0x00…00Aa/, key);
		assert.equal(e.signed.length, 0);
		assert.equal(e.storage.size, 0);
		const s = await open({ accepts: [solana({ asset: OTHER_MINT, amount: '1' })], wallet: 'solana', caps });
		assert.match(s.panel, /cap cannot be checked for So11…1112/, key);
		assert.ok(!s.requests.some((u) => u.includes('prepare')));
	}
});

test('THREE is recognised but has no fixed dollar value, so a cap refuses it', async () => {
	const accepts = [solana({ asset: THREE, extra: { name: 'USDC', decimals: 9 } })];
	const shown = await open({ accepts, wallet: 'solana', autoConnect: false });
	assert.match(shown.price, /^100\.00 .*THREE$/);
	const capped = await open({ accepts, wallet: 'solana', caps: { maxPerDay: 1_000_000_000 } });
	assert.match(capped.panel, /cap cannot be checked for THREE/);
});

test('a caps object with no limit set refuses nothing', async () => {
	const m = await open({ accepts: [evm({ asset: OTHER_ERC20 })], caps: {} });
	assert.ok(m.outcome?.ok);
});

test('an amount that is not a whole number in plain digits stops before the wallet', async () => {
	const amounts = ['0b00000001', '0o00000001', '0x10', '100000000e-12', '1e3', '-1', '+1', ' 1', '1\n', '1.5', '', ['1'], 1.5, -1, 1e21, null];
	for (const amount of amounts) {
		for (const caps of [undefined, { maxPerCall: 1_000_000, maxPerHour: 1_000_000, maxPerDay: 1_000_000 }]) {
			const e = await open({ accepts: [evm({ amount })], caps });
			assert.match(e.panel, /amount that is not a whole number in plain digits/, JSON.stringify(amount));
			assert.equal(e.signed.length, 0);
			assert.equal(e.storage.size, 0);
		}
		const s = await open({ accepts: [solana({ amount })], wallet: 'solana' });
		assert.match(s.panel, /amount that is not a whole number in plain digits/, JSON.stringify(amount));
		assert.ok(!s.requests.some((u) => u.includes('prepare')));
	}
	const alt = await open({ accepts: [evm({ amount: undefined, maxAmountRequired: '0b1' })] });
	assert.match(alt.panel, /amount that is not a whole number in plain digits/);
});

test('a plain amount is signed as given, from either field name', async () => {
	for (const [fields, value] of [[{ amount: '10000' }, '10000'], [{ amount: 10000 }, 10000], [{ amount: undefined, maxAmountRequired: '10000' }, '10000']]) {
		const m = await open({ accepts: [evm(fields)], caps: { maxPerCall: 10_000 } });
		assert.ok(m.outcome?.ok, m.panel);
		assert.equal(m.price, '0.01 USDC');
		assert.equal(m.signed[0].message.value, value);
	}
});

test('an amount the modal would not pay does not block the offer it can pay', async () => {
	const permit2 = evm({ amount: '1.5', extra: { assetTransferMethod: 'permit2' } });
	const m = await open({ accepts: [permit2, { network: 'xrpl:0', amount: '1.5' }, evm()] });
	assert.ok(m.outcome?.ok, m.panel);
});

test('offers that cost different things are each priced on the connect screen', async () => {
	const cheap = solana({ amount: '10000' });
	for (const wallet of ['evm', 'both']) {
		const dear = await open({ accepts: [cheap, evm()], wallet, autoConnect: false });
		assert.match(dear.panel, /Solana · 0\.01 USDC/);
		assert.match(dear.panel, /Base · 100\.00 USDC/);
		assert.match(dear.panel, /Solana: You authorize exactly 0\.01 USDC .* Base: You authorize exactly 100\.00 USDC/);
		const unknown = await open({ accepts: [cheap, evm({ asset: OTHER_ERC20, amount: '5000000000000' })], wallet, autoConnect: false });
		assert.match(unknown.panel, /Base · 5,000,000,000,000 units 0x00…00Aa/);
		assert.match(unknown.panel, new RegExp(`Base: You authorize 5,000,000,000,000 units .* of ${OTHER_ERC20}`));
	}
});

test('the headline is the price of the offer the detected wallet can pay', async () => {
	const accepts = [solana({ amount: '10000' }), evm()];
	const e = await open({ accepts, wallet: 'evm', autoConnect: false });
	assert.deepEqual([e.price, e.network], ['100.00 USDC', 'Base']);
	const s = await open({ accepts, wallet: 'solana', autoConnect: false });
	assert.deepEqual([s.price, s.network], ['0.01 USDC', 'Solana']);
});

test('offers at the same price keep the short labels', async () => {
	const m = await open({ accepts: [solana(), evm()], wallet: 'both', autoConnect: false });
	assert.equal(m.price, '100.00 USDC');
	assert.doesNotMatch(m.panel, /·|Base:/);
});

test('the sign-in screen names both prices when they differ', async () => {
	const extensions = { 'sign-in-with-x': { info: { domain: 'shop.example' }, supportedChains: [{ type: 'eip191', chainId: 'eip155:8453' }] } };
	const m = await open({ accepts: [solana({ amount: '10000' }), evm()], wallet: 'both', extensions });
	assert.match(m.panel, /Pay 0\.01 USDC on Solana or 100\.00 USDC on Base instead/);
});

test('an unrecognised network is labelled by its id, not by the token name', async () => {
	const m = await open({ accepts: [evm({ network: 'eip155:137', asset: OTHER_ERC20, extra: { name: 'USDC', decimals: 12 } })], autoConnect: false });
	assert.equal(m.network, 'eip155:137');
	assert.match(m.panel, /eip155:137/);
	assert.doesNotMatch(`${m.seen} ${m.network}`, /USDC/);
});

test('a long raw amount can wrap instead of running under the network badge', async () => {
	const amount = '25000000000000000000';
	const m = await open({ accepts: [solana({ asset: OTHER_MINT, amount })], wallet: 'solana', autoConnect: false });
	assert.equal(m.price, '25,000,000,000,000,000,000 units So11…1112');
	assert.match(m.priceHtml, /^25,<wbr>000,<wbr>000,<wbr>000,<wbr>000,<wbr>000,<wbr>000 units</);
	const rule = (selector) => m.styles.split(`\n${selector} {`)[1].split('}')[0];
	for (const selector of ['.x402-price', '.x402-wallet-meta', '.x402-pay-secondary']) {
		assert.match(rule(selector), /overflow-wrap: anywhere/, selector);
	}
	assert.match(rule('.x402-network'), /flex: 0 0 auto/);
});
