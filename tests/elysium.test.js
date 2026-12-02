// Elysium's chain definition (api/_lib/elysium.js): the verified chain facts
// and the RPC priority order. Elysium is a chain three.ws agents deploy to; the
// platform never custodies funds there (see tests/evm-leg-wallet.test.js).

import { describe, it, expect } from 'vitest';
import { ELYSIUM_MAINNET, elysiumRpcUrls } from '../api/_lib/elysium.js';

describe('Elysium chain definition', () => {
	it('carries the verified chain facts', () => {
		expect(ELYSIUM_MAINNET.id).toBe(99901);
		expect(ELYSIUM_MAINNET.nativeCurrency).toEqual({ name: 'HYPE', symbol: 'HYPE', decimals: 18 });
		expect(ELYSIUM_MAINNET.blockExplorers.default.url).toBe('https://elysium.kinetiq.xyz');
	});

	it('is not viem\'s bundled Vulcan Forged "elysium" (chain 1339)', () => {
		expect(ELYSIUM_MAINNET.id).not.toBe(1339);
	});

	it('orders RPCs override first, then Alchemy, then the public RPC, without duplicates', () => {
		expect(elysiumRpcUrls({})).toEqual(['https://rpc.elysium.kinetiq.xyz']);
		expect(elysiumRpcUrls({ ALCHEMY_API_KEY: 'k1' })).toEqual([
			'https://elysium-mainnet.g.alchemy.com/v2/k1',
			'https://rpc.elysium.kinetiq.xyz',
		]);
		expect(elysiumRpcUrls({ RPC_URL_99901: 'https://mine.example', ELYSIUM_ALCHEMY_KEY: 'k2', ALCHEMY_API_KEY: 'k1' })).toEqual([
			'https://mine.example',
			'https://elysium-mainnet.g.alchemy.com/v2/k2',
			'https://rpc.elysium.kinetiq.xyz',
		]);
		expect(elysiumRpcUrls({ RPC_URL_99901: 'https://rpc.elysium.kinetiq.xyz' })).toEqual(['https://rpc.elysium.kinetiq.xyz']);
	});
});
