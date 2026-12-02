// @vitest-environment jsdom
//
// The Agent Wallet hub's EVM chains tab (src/agent-wallet-hub/tabs/chains.js).
//
// Pins the form-state rules: the tab re-renders its whole panel when a quiet
// background refresh lands (a re-click of the tab), and that must never wipe
// what the owner is typing into the transfer form. Max must survive the
// re-render it triggers, switching chain must reset the asset to the new
// chain's gas coin, and a visitor must never see the send form. The balances
// payload is the exact shape GET /api/agents/:id/evm-wallet/balances returns.

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/api.js', () => ({ consumeCsrfToken: async () => 'csrf-test-token' }));
vi.mock('../src/shared/risk-ack.js', () => ({ ensureRiskAck: async () => true }));

const { getRegisteredTabs } = await import('../src/agent-wallet-hub/registry.js');
await import('../src/agent-wallet-hub/tabs/chains.js');
const { escapeHtml, shortAddress } = await import('../src/agent-wallet-hub/util.js');

const ADDRESS = '0x61d807f4F250Fe01aE2903bF9d3a6a3BFe33549D';
const RECIPIENT = '0x000000000000000000000000000000000000dEaD';

function chain(slug, name, chainId, symbol, tokens) {
	return {
		chain: slug,
		chain_id: chainId,
		caip2: `eip155:${chainId}`,
		name,
		address: ADDRESS,
		explorer: `https://example.invalid/address/${ADDRESS}`,
		usdc_configured: true,
		native: { symbol, name: symbol, decimals: 18, raw: '0', amount: 0, usd_price: 10, usd: 0 },
		tokens: tokens.map((t) => ({ symbol: t, name: t, address: RECIPIENT, decimals: 6, raw: '0', amount: 0, usd_price: 1, usd: 0 })),
		usd_total: 0,
		error: null,
	};
}

const BALANCES = {
	data: {
		agent_id: 'agent-1',
		address: ADDRESS,
		chains: [chain('base', 'Base', 8453, 'ETH', ['USDC']), chain('elysium', 'Elysium', 99901, 'HYPE', ['USDC', 'WHYPE'])],
	},
};

function mountTab({ isOwner }) {
	const def = getRegisteredTabs().find((t) => t.id === 'chains');
	const panel = document.createElement('div');
	document.body.appendChild(panel);
	const ctx = {
		agentId: 'agent-1',
		isOwner,
		escapeHtml,
		shortAddress,
		copyToClipboard: async () => true,
		toast: () => {},
	};
	const inst = def.mount({ panel, ctx });
	return { panel, inst };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const $ = (panel, sel) => panel.querySelector(sel);

beforeEach(() => {
	document.body.innerHTML = '';
	globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => structuredClone(BALANCES) }));
});

describe('EVM chains tab', () => {
	it('registers as a public tab after the Allowlist', () => {
		const def = getRegisteredTabs().find((t) => t.id === 'chains');
		expect(def).toMatchObject({ label: 'EVM chains', ownerOnly: false });
		expect(def.order).toBeGreaterThan(62);
	});

	it('shows a visitor the balances but never the send form', async () => {
		const { panel } = mountTab({ isOwner: false });
		await flush();
		expect(panel.querySelectorAll('.awh-ch-card')).toHaveLength(2);
		expect(panel.textContent).toContain(ADDRESS);
		expect($(panel, '[data-form="quote"]')).toBeNull();
	});

	it('keeps what the owner typed when a background refresh re-renders', async () => {
		const { panel, inst } = mountTab({ isOwner: true });
		await flush();
		$(panel, '#awh-ch-to').value = RECIPIENT;
		$(panel, '#awh-ch-amount').value = '0.25';
		inst.onShow();
		await flush();
		expect(fetch).toHaveBeenCalledTimes(2);
		expect($(panel, '#awh-ch-to').value).toBe(RECIPIENT);
		expect($(panel, '#awh-ch-amount').value).toBe('0.25');
	});

	it('sets the amount to max and keeps it through the re-render', async () => {
		const { panel } = mountTab({ isOwner: true });
		await flush();
		$(panel, '#awh-ch-amount').value = '1';
		$(panel, '[data-act="max"]').click();
		expect($(panel, '#awh-ch-amount').value).toBe('max');
	});

	it('resets the asset to the new chain gas coin when the chain changes', async () => {
		const { panel } = mountTab({ isOwner: true });
		await flush();
		const asset = $(panel, '#awh-ch-asset');
		asset.value = 'USDC';
		const sel = $(panel, '#awh-ch-chain');
		sel.value = 'elysium';
		sel.dispatchEvent(new Event('change', { bubbles: true }));
		expect($(panel, '#awh-ch-chain').value).toBe('elysium');
		expect($(panel, '#awh-ch-asset').value).toBe('native');
		expect([...$(panel, '#awh-ch-asset').options].map((o) => o.value)).toEqual(['native', 'USDC', 'WHYPE']);
	});
});
