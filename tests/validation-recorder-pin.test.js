// recordValidation only pinned the report when a client-side Pinata token was
// passed (VITE_IPFS_API_TOKEN, which would ship the token to every browser and
// is unset), so validation records went on-chain with an empty proof URI. When
// it did pin it wrote `ipfs://` in front of the URI pinFile already returns.
// It now pins through pinFile, which falls back to the platform pinning route,
// and records the URI as returned.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls = vi.hoisted(() => ({ pins: [], request: [], response: [] }));

vi.mock('../src/erc8004/agent-registry.js', () => ({
	pinFile: vi.fn(async (blob, token) => {
		calls.pins.push({ type: blob.type, token });
		return 'ipfs://bafkreivalidationreport';
	}),
}));
vi.mock('ethers', async (importOriginal) => ({
	...(await importOriginal()),
	Contract: class {
		async getValidationStatus() {
			throw new Error('unknown request');
		}
		async validationRequest(...args) {
			calls.request.push(args);
			return { hash: '0xreq', wait: async () => ({}) };
		}
		async validationResponse(...args) {
			calls.response.push(args);
			return { hash: '0xresp', wait: async () => ({}) };
		}
	},
}));

const { recordValidation } = await import('../src/erc8004/validation-recorder.js');
const { REGISTRY_DEPLOYMENTS } = await import('../src/erc8004/abi.js');

const chainId = Number(Object.entries(REGISTRY_DEPLOYMENTS).find(([, d]) => d.validationRegistry)?.[0]);
const signer = { getAddress: async () => '0x52908400098527886E0F7030069857D2E4169EE7' };
const report = { ok: true, checks: [] };

beforeEach(() => {
	calls.pins.length = 0;
	calls.request.length = 0;
	calls.response.length = 0;
});

describe('recordValidation pinning', () => {
	it('pins the report without any client token and records the URI pinFile returned', async () => {
		const out = await recordValidation({ agentId: 7n, report, signer, chainId });
		expect(calls.pins).toEqual([{ type: 'application/json', token: undefined }]);
		expect(out.proofURI).toBe('ipfs://bafkreivalidationreport');
		expect(calls.request[0][2]).toBe('ipfs://bafkreivalidationreport');
		expect(calls.response[0][2]).toBe('ipfs://bafkreivalidationreport');
	});

	it('skips pinning only when asked to', async () => {
		const out = await recordValidation({ agentId: 7n, report, signer, chainId, pin: false });
		expect(calls.pins).toEqual([]);
		expect(out.proofURI).toBe('');
	});
});

describe('the validation UI ships no pinning secret', () => {
	it('does not read VITE_IPFS_API_TOKEN', async () => {
		const { readFileSync } = await import('node:fs');
		expect(readFileSync(new URL('../src/validation-ui.js', import.meta.url), 'utf8')).not.toContain('VITE_IPFS_API_TOKEN');
	});
});
