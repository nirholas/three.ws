// @vitest-environment jsdom
//
// Accounts opened on or after 2 December 2026 get no platform-held wallet: the
// provision POST answers 451 { error: 'product_closed', error_description, ... }.
// The agent page wallet card read `json.error.message` from that string code,
// so the owner saw "provision failed (451)", and the Generate wallet button
// stayed armed as a retry for a refusal that can never succeed. The card must
// show the closed notice, say what to do instead, and offer no retry.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/api.js', () => ({ consumeCsrfToken: async () => 'csrf' }));

const CLOSED = {
	error: 'product_closed',
	error_description: 'Accounts opened on or after 2 December 2026 do not get a wallet held by three.ws.',
	product: 'platform_custody',
	title: 'Platform-held wallets for new accounts',
	still_open: 'Withdrawals are never blocked.',
	info_path: '/legal/closed-products',
};

function stubFetch() {
	vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
		if ((init.method || 'GET') === 'GET') return new Response(null, { status: 204 });
		return new Response(JSON.stringify(CLOSED), { status: 451, headers: { 'content-type': 'application/json' } });
	}));
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});

describe('agent wallet card after the custody cutoff', () => {
	it('throws the server sentence and the closed code from a refused provision', async () => {
		stubFetch();
		const { provisionAgentSolanaWallet } = await import('../src/agent-solana-wallet.js');
		const err = await provisionAgentSolanaWallet({ agentId: 'agent-1' }).catch((e) => e);
		expect(err.message).toBe(CLOSED.error_description);
		expect(err.code).toBe('product_closed');
		expect(err.status).toBe(451);
	});

	it('replaces Generate wallet with the closed notice and a way forward', async () => {
		stubFetch();
		const { mountAgentSolanaWalletCard } = await import('../src/agent-solana-wallet.js');
		const panel = document.createElement('div');
		document.body.appendChild(panel);
		mountAgentSolanaWalletCard({ panel, identity: { id: 'agent-1' } });
		await flush();
		panel.querySelector('[data-act="random"]').click();
		await flush();
		await flush();
		expect(panel.querySelector('[data-act="random"]')).toBeNull();
		expect(panel.textContent).not.toContain('provision failed');
		expect(panel.querySelector('.closed-product-notice')).not.toBeNull();
		expect(panel.textContent).toContain(CLOSED.error_description.slice(0, 40));
		expect(panel.querySelector('a[href="/dashboard/account#wallets"]')).not.toBeNull();
	});
});
