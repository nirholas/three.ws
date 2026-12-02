// Elysium (chain 99901): the verified chain facts, the shared RPC failover
// order, and the ERC-8004 wiring agents deploy against. Elysium is a chain
// three.ws agents deploy to; the platform never custodies funds there (see
// tests/evm-leg-wallet.test.js).

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ELYSIUM_MAINNET } from '../api/_lib/elysium.js';
import { evmRpcEndpoints } from '../api/_lib/evm/rpc.js';
import { CHAIN_BY_ID, IDENTITY_REGISTRY_ELYSIUM, tokenExplorerUrl } from '../api/_lib/erc8004-chains.js';
import { REGISTRY_DEPLOYMENTS } from '../src/erc8004/abi.js';
import { CHAIN_META } from '../src/erc8004/chain-meta-data.js';

const PUBLIC_RPC = 'https://rpc.elysium.kinetiq.xyz';
const DRPC = 'https://elysium.drpc.org';
const IDENTITY = '0x0e500E8185b590aAF27883ED02a1B72Dd6128A77';
const REPUTATION = '0x4E6b3A3e4832fb2678F6A1d23E9a80Af8C6C958A';

afterEach(() => vi.unstubAllEnvs());

function clearRpcEnv() {
	vi.stubEnv('RPC_URL_99901', '');
	vi.stubEnv('ELYSIUM_ALCHEMY_KEY', '');
	vi.stubEnv('ALCHEMY_API_KEY', '');
}

describe('Elysium chain definition', () => {
	it('carries the verified chain facts', () => {
		expect(ELYSIUM_MAINNET.id).toBe(99901);
		expect(ELYSIUM_MAINNET.nativeCurrency).toEqual({ name: 'HYPE', symbol: 'HYPE', decimals: 18 });
		expect(ELYSIUM_MAINNET.blockExplorers.default.url).toBe('https://elysium.kinetiq.xyz');
	});

	it('is not viem\'s bundled Vulcan Forged "elysium" (chain 1339)', () => {
		expect(ELYSIUM_MAINNET.id).not.toBe(1339);
	});
});

describe('Elysium RPC failover', () => {
	it('falls back to the two keyless RPCs when nothing is configured', () => {
		clearRpcEnv();
		expect(evmRpcEndpoints(99901)).toEqual([PUBLIC_RPC, DRPC]);
	});

	it('puts Alchemy ahead of the public RPC when a key is set', () => {
		clearRpcEnv();
		vi.stubEnv('ALCHEMY_API_KEY', 'k1');
		expect(evmRpcEndpoints(99901)).toEqual(['https://elysium-mainnet.g.alchemy.com/v2/k1', PUBLIC_RPC, DRPC]);
	});

	it('orders the explicit override first and prefers the per-chain Alchemy key', () => {
		clearRpcEnv();
		vi.stubEnv('RPC_URL_99901', 'https://mine.example');
		vi.stubEnv('ELYSIUM_ALCHEMY_KEY', 'k2');
		vi.stubEnv('ALCHEMY_API_KEY', 'k1');
		expect(evmRpcEndpoints(99901)).toEqual([
			'https://mine.example',
			'https://elysium-mainnet.g.alchemy.com/v2/k2',
			PUBLIC_RPC,
			DRPC,
		]);
	});

	it('does not repeat the public RPC when the override is the same host', () => {
		clearRpcEnv();
		vi.stubEnv('RPC_URL_99901', PUBLIC_RPC);
		expect(evmRpcEndpoints(99901)).toEqual([PUBLIC_RPC, DRPC]);
	});
});

describe('Elysium ERC-8004 wiring', () => {
	it('points the browser and the server at the same immutable registries', () => {
		expect(REGISTRY_DEPLOYMENTS[99901].identityRegistry).toBe(IDENTITY);
		expect(REGISTRY_DEPLOYMENTS[99901].reputationRegistry).toBe(REPUTATION);
		expect(IDENTITY_REGISTRY_ELYSIUM).toBe(IDENTITY);
		expect(CHAIN_BY_ID[99901].registry).toBe(IDENTITY);
		expect(CHAIN_BY_ID[99901].validationRegistry).toBe('');
		expect(CHAIN_META[99901].currency.symbol).toBe('HYPE');
	});

	it('links tokens to the registry page, since the explorer has no per-token page', () => {
		expect(tokenExplorerUrl(99901, 7)).toBe(`https://elysium.kinetiq.xyz/address/${IDENTITY}`);
	});
});
