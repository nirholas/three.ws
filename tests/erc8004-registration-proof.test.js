// The EVM leg of /api/agents/onchain/confirm links the caller's account to a
// wallet on the strength of a transaction receipt. It used to accept any
// successful transaction the wallet had ever sent to the registry (or any
// contract deployment, where receipt.to is null), so anyone could name a
// public transaction of someone else's wallet and link that wallet, including
// an admin wallet, to their own account. The receipt must now carry the
// registry's Registered event for exactly this prep's metadata URI, owned by
// the wallet being linked.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Interface } from 'ethers';
import { verifyRegistrationReceipt, normalizeEvmAddress } from '../api/_lib/erc8004-registration-proof.js';

const REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
const OWNER = '0x52908400098527886E0F7030069857D2E4169EE7';
const OTHER = '0x8617E340B3D01FA5F11F306F4090FD50E238070D';
const URI = 'ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';
const iface = new Interface(['event Registered(uint256 indexed agentId, string agentURI, address indexed owner)', 'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)']);

function registeredLog({ address = REGISTRY, agentId = 42n, uri = URI, owner = OWNER } = {}) {
	const { topics, data } = iface.encodeEventLog('Registered', [agentId, uri, owner]);
	return { address, topics, data };
}

function receipt(over = {}) {
	return { status: 1, from: OWNER, to: REGISTRY, logs: [registeredLog()], ...over };
}

const want = { registry: REGISTRY, owner: OWNER, agentURI: URI };

describe('verifyRegistrationReceipt', () => {
	it('accepts the registration of this prep by this wallet and returns the agent id', () => {
		expect(verifyRegistrationReceipt(receipt(), want)).toEqual({ agentId: '42' });
	});

	it('matches addresses regardless of letter case', () => {
		const r = receipt({ from: OWNER.toLowerCase(), to: REGISTRY.toLowerCase() });
		expect(verifyRegistrationReceipt(r, { registry: REGISTRY.toLowerCase(), owner: OWNER.toLowerCase(), agentURI: URI }).agentId).toBe('42');
	});

	it('rejects an unrelated registry call by the same wallet (another URI)', () => {
		const r = receipt({ logs: [registeredLog({ uri: 'ipfs://bafkreisomeoneelsesagentmanifest' })] });
		expect(() => verifyRegistrationReceipt(r, want)).toThrow(expect.objectContaining({ code: 'tx_not_this_registration' }));
	});

	it('rejects a contract deployment (receipt.to is null)', () => {
		expect(() => verifyRegistrationReceipt(receipt({ to: null }), want)).toThrow(expect.objectContaining({ code: 'tx_wrong_target' }));
	});

	it('rejects a transaction to another contract even if it emits a look-alike event', () => {
		const fake = '0x000000000000000000000000000000000000dEaD';
		const r = receipt({ to: fake, logs: [registeredLog({ address: fake })] });
		expect(() => verifyRegistrationReceipt(r, want)).toThrow(expect.objectContaining({ code: 'tx_wrong_target' }));
	});

	it('ignores a Registered event emitted by a different contract inside a registry call', () => {
		const r = receipt({ logs: [registeredLog({ address: OTHER })] });
		expect(() => verifyRegistrationReceipt(r, want)).toThrow(expect.objectContaining({ code: 'tx_not_this_registration' }));
	});

	it('rejects a sender that is not the wallet being linked', () => {
		expect(() => verifyRegistrationReceipt(receipt({ from: OTHER }), want)).toThrow(expect.objectContaining({ code: 'tx_wrong_sender' }));
	});

	it('rejects a registration owned by another address', () => {
		const r = receipt({ logs: [registeredLog({ owner: OTHER })] });
		expect(() => verifyRegistrationReceipt(r, want)).toThrow(expect.objectContaining({ code: 'tx_not_this_registration' }));
	});

	it('refuses when no registry is configured for the chain', () => {
		expect(() => verifyRegistrationReceipt(receipt(), { ...want, registry: null })).toThrow(expect.objectContaining({ code: 'registry_unconfigured' }));
	});

	it('rejects a failed transaction', () => {
		expect(() => verifyRegistrationReceipt(receipt({ status: 0 }), want)).toThrow(expect.objectContaining({ code: 'tx_failed' }));
	});

	it('skips logs it cannot decode', () => {
		const r = receipt({ logs: [{ address: REGISTRY, topics: ['0x01'], data: '0x' }, registeredLog()] });
		expect(verifyRegistrationReceipt(r, want).agentId).toBe('42');
	});
});

describe('normalizeEvmAddress', () => {
	it('lowercases a valid address so case variants cannot dodge the unique index', () => {
		expect(normalizeEvmAddress(OWNER)).toBe(OWNER.toLowerCase());
		expect(normalizeEvmAddress(OWNER.toLowerCase())).toBe(OWNER.toLowerCase());
	});

	it('rejects something that is not an address', () => {
		expect(normalizeEvmAddress('0x123')).toBeNull();
		expect(normalizeEvmAddress('So11111111111111111111111111111111111111112')).toBeNull();
	});
});

describe('/api/agents/onchain confirm uses the proof', () => {
	const src = readFileSync(new URL('../api/agents/onchain/[action].js', import.meta.url), 'utf8');

	it('verifies EVM receipts against the prep metadata URI', () => {
		expect(src).toMatch(/verifyRegistrationReceipt\(/);
		expect(src).toMatch(/agentURI:\s*prep\.metadata_uri/);
	});

	it('no longer skips the registry check when receipt.to is null', () => {
		expect(src).not.toMatch(/expectedContract\s*&&\s*receipt\.to\s*&&/);
	});
});
