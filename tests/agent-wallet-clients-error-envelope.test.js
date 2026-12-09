// The platform answers failures as { error: '<code>', error_description: '<sentence>' }
// (api/_lib/http.js error()). These wallet clients read json.error.message from that
// string code, which is always undefined, so the person saw "holdings fetch failed (409)"
// or a bare code instead of the sentence the server wrote. Each client must surface
// error_description. Endpoints: /api/agents/:id/solana/{holdings,trade-history,custody}
// (api/agents/solana-wallet.js) and /api/bazaar/search (api/bazaar/search.js).
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/api.js', () => ({ consumeCsrfToken: async () => 'csrf' }));

import { fetchAgentHoldings, fetchAgentTradeHistory } from '../src/agent-solana-wallet.js';
import { fetchAgentUsdc, fetchX402Activity, searchBazaarServices } from '../src/agent-x402-pay.js';
import { fetchWalletState } from '../src/shared/wallet-networth.js';

const SENTENCE = 'The wallet is being rotated. Try again in a minute.';

function stubFlat(status, code = 'wallet_busy') {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			new Response(JSON.stringify({ error: code, error_description: SENTENCE }), {
				status,
				headers: { 'content-type': 'application/json' },
			}),
		),
	);
}

afterEach(() => vi.unstubAllGlobals());

describe('wallet clients surface the server sentence from the flat error envelope', () => {
	it('fetchAgentHoldings', async () => {
		stubFlat(409);
		await expect(fetchAgentHoldings('a1')).rejects.toThrow(SENTENCE);
	});

	it('fetchAgentTradeHistory', async () => {
		stubFlat(409);
		await expect(fetchAgentTradeHistory('a1')).rejects.toThrow(SENTENCE);
	});

	it('fetchAgentUsdc', async () => {
		stubFlat(409);
		await expect(fetchAgentUsdc('a1')).rejects.toThrow(SENTENCE);
	});

	it('fetchX402Activity', async () => {
		stubFlat(409);
		await expect(fetchX402Activity('a1')).rejects.toThrow(SENTENCE);
	});

	it('searchBazaarServices', async () => {
		stubFlat(502, 'facilitator_error');
		await expect(searchBazaarServices('weather')).rejects.toThrow(SENTENCE);
	});

	it('fetchWalletState reports the string error code, not a generic fallback', async () => {
		stubFlat(503, 'rpc_unavailable');
		const state = await fetchWalletState('a1');
		expect(state.balanceError).toBe('rpc_unavailable');
	});

	it('still reads the nested { error: { message } } shape', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(JSON.stringify({ error: { code: 'x', message: SENTENCE } }), { status: 409 })),
		);
		await expect(fetchAgentHoldings('a1')).rejects.toThrow(SENTENCE);
		await expect(fetchAgentUsdc('a1')).rejects.toThrow(SENTENCE);
	});
});
