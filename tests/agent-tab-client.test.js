// The pure pieces of the <agent-3d tab="on"> control (src/agent-tab/typed-data.js):
// what goes to the wallet for eth_signTypedData_v4, and the header each chat
// request carries. The typed data comes from the real server helper and the
// signature is checked against the real server verification.

import { describe, expect, it } from 'vitest';
import { hashTypedData, verifyTypedData } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buildPaymentInfo, receiveAuthorizationTypedData } from '../api/_lib/agent-tab/escrow.js';
import { formatUsd, parseTabAmount, tabHeaderValue, walletTypedData, withTabHeader } from '../src/agent-tab/typed-data.js';

const fresh = () => privateKeyToAccount(generatePrivateKey());
const CHAIN = 84532;

/** The typed data exactly as POST /api/tab/open returns it: bigints as decimal strings. */
function serverTypedData(payer) {
	const pi = buildPaymentInfo({ chainId: CHAIN, operator: fresh().address, payer, receiver: fresh().address, maxAmount: 1_000_000n, minFeeBps: 0, maxFeeBps: 8000 });
	const td = receiveAuthorizationTypedData(pi, CHAIN);
	return { td, json: JSON.parse(JSON.stringify(td, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))) };
}

describe('walletTypedData', () => {
	it('lists EIP712Domain for the wallet and sends every number as a decimal string', () => {
		const payer = fresh();
		const { json } = serverTypedData(payer.address);
		const out = JSON.parse(walletTypedData(json));
		expect(out.types.EIP712Domain).toEqual([
			{ name: 'name', type: 'string' },
			{ name: 'version', type: 'string' },
			{ name: 'chainId', type: 'uint256' },
			{ name: 'verifyingContract', type: 'address' },
		]);
		expect(out.primaryType).toBe('ReceiveWithAuthorization');
		expect(out.message.value).toBe('1000000');
		expect(out.message.validAfter).toBe('0');
		expect(typeof out.message.validBefore).toBe('string');
		expect(out.domain.chainId).toBe(CHAIN);
	});

	it('hashes to the same digest the server verifies, so a wallet signature over it activates the tab', async () => {
		const payer = fresh();
		const { td, json } = serverTypedData(payer.address);
		const wallet = JSON.parse(walletTypedData(json));
		const { EIP712Domain, ...types } = wallet.types;
		expect(EIP712Domain).toHaveLength(4);
		expect(hashTypedData({ ...wallet, types })).toBe(hashTypedData(td));
		const signature = await payer.signTypedData({ ...wallet, types });
		expect(await verifyTypedData({ address: payer.address, ...td, signature })).toBe(true);
	});

	it('keeps a domain type the server already sent and refuses malformed input', () => {
		const custom = [{ name: 'name', type: 'string' }];
		const out = JSON.parse(walletTypedData({ domain: { name: 'X' }, types: { EIP712Domain: custom, A: [] }, primaryType: 'A', message: {} }));
		expect(out.types.EIP712Domain).toEqual(custom);
		expect(() => walletTypedData({ domain: {} })).toThrow(TypeError);
	});
});

describe('the tab header', () => {
	const tab = { tab_id: '7a0e3c2b-1f4d-4c8e-9b6a-2d5f8e1c3a40', token: 'ab'.repeat(32) };

	it('is <tab id>.<token> while a tab is open, and absent otherwise', () => {
		expect(tabHeaderValue(tab)).toBe(`${tab.tab_id}.${tab.token}`);
		expect(withTabHeader({ 'content-type': 'application/json' }, tab).get('x-agent-tab')).toBe(`${tab.tab_id}.${tab.token}`);
		expect(withTabHeader({ 'content-type': 'application/json' }, tab).get('content-type')).toBe('application/json');
		expect(withTabHeader({ 'x-agent-tab': 'stale' }, null).has('x-agent-tab')).toBe(false);
		expect(tabHeaderValue({ tab_id: 'nope', token: tab.token })).toBeNull();
		expect(tabHeaderValue({ tab_id: tab.tab_id, token: 'short' })).toBeNull();
	});
});

describe('amounts', () => {
	it('parses a custom ceiling within the server limits and formats USDC to the unit', () => {
		expect(parseTabAmount('3', { min: 0.5, max: 50 })).toBe(3);
		expect(parseTabAmount('$2.50', { min: 0.5, max: 50 })).toBe(2.5);
		expect(parseTabAmount('0.1', { min: 0.5, max: 50 })).toBeNull();
		expect(parseTabAmount('51', { min: 0.5, max: 50 })).toBeNull();
		expect(parseTabAmount('abc')).toBeNull();
		expect(formatUsd(1)).toBe('$1.00');
		expect(formatUsd('$0.999615')).toBe('$0.999615');
		expect(formatUsd(0.0004)).toBe('$0.0004');
	});
});
