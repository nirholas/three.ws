// getLiveIdentityRegistry() (src/erc8004/agent-registry.js) is the gate every
// browser write path (register, setAgentURI, batch mint) goes through. A
// transaction to an address with no bytecode succeeds and does nothing, so a
// chain whose registry is configured but not deployed would take the user's
// gas for a mint that never happened. These tests pin that the gate refuses an
// empty address before anything is sent, allows a live one, and only asks the
// chain once per session.

import { describe, it, expect, vi } from 'vitest';

const { getLiveIdentityRegistry } = await import('../src/erc8004/agent-registry.js');
const { REGISTRY_DEPLOYMENTS } = await import('../src/erc8004/abi.js');

function signerWithCode(code) {
	const getCode = vi.fn(async () => code);
	return { getCode, signer: { provider: { getCode } } };
}

describe('getLiveIdentityRegistry', () => {
	it('refuses a chain whose registry address has no bytecode, naming the chain', async () => {
		const { getCode, signer } = signerWithCode('0x');
		await expect(getLiveIdentityRegistry(10, signer)).rejects.toThrow(/not deployed on Optimism yet.*no gas was spent/);
		expect(getCode).toHaveBeenCalledWith(REGISTRY_DEPLOYMENTS[10].identityRegistry);
	});

	it('keeps refusing on the next try, never caching a miss', async () => {
		const { getCode, signer } = signerWithCode('0x');
		await expect(getLiveIdentityRegistry(10, signer)).rejects.toThrow(/not deployed/);
		expect(getCode).toHaveBeenCalledTimes(1);
	});

	it('returns the registry contract once bytecode is present, and checks a chain only once', async () => {
		const { getCode, signer } = signerWithCode('0x6080604052');
		const first = await getLiveIdentityRegistry(8453, signer);
		expect(first.target).toBe(REGISTRY_DEPLOYMENTS[8453].identityRegistry);
		await getLiveIdentityRegistry(8453, signer);
		expect(getCode).toHaveBeenCalledTimes(1);
	});

	it('refuses a wallet with no network before reading anything', async () => {
		await expect(getLiveIdentityRegistry(56, {})).rejects.toThrow(/not connected to a network/);
	});

	it('refuses a chain with no configured registry', async () => {
		const { getCode, signer } = signerWithCode('0x6080');
		await expect(getLiveIdentityRegistry(424242, signer)).rejects.toThrow(/No Identity Registry deployment/);
		expect(getCode).not.toHaveBeenCalled();
	});
});
