// The caps are counted in USDC units, so any other token must be refused.
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSpendingCapHook } from '../src/x402-axios-client.js';

const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const USDC_SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const OTHER = `0x${'d'.repeat(40)}`;
const pay = (hook, asset) =>
	hook({ selectedRequirements: { amount: '1', network: 'eip155:8453', asset, payTo: `0x${'b'.repeat(40)}` } });

test('accepts USDC, with EVM addresses in any case', async () => {
	delete process.env.MCP_BRIDGE_ALLOWED_ASSETS;
	const hook = buildSpendingCapHook();
	for (const asset of [USDC_BASE, USDC_BASE.toLowerCase(), USDC_SOLANA]) assert.equal(await pay(hook, asset), undefined);
});

test('refuses other tokens, a missing token and a wrong-case Solana mint', async () => {
	delete process.env.MCP_BRIDGE_ALLOWED_ASSETS;
	const hook = buildSpendingCapHook();
	for (const asset of [OTHER, undefined, USDC_SOLANA.toLowerCase()]) {
		const verdict = await pay(hook, asset);
		assert.equal(verdict.abort, true);
		assert.match(verdict.reason, /MCP_BRIDGE_ALLOWED_ASSETS/);
	}
});

test('MCP_BRIDGE_ALLOWED_ASSETS adds a token', async () => {
	process.env.MCP_BRIDGE_ALLOWED_ASSETS = OTHER.toUpperCase().replace('0X', '0x');
	try {
		assert.equal(await pay(buildSpendingCapHook(), OTHER), undefined);
	} finally {
		delete process.env.MCP_BRIDGE_ALLOWED_ASSETS;
	}
});
