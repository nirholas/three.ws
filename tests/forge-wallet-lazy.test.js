// @vitest-environment jsdom
// src/forge-wallet-lazy.js keeps src/wallet.js (and the Solana SDK it carries)
// off the Forge's first load. The behaviour that matters to a visitor: a
// Connect press before the module arrives still opens the wallet, a failed
// download says so and lets the next press retry, and the page reads "no
// wallet" until the module is in.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const wallet = {
	initWalletButton: vi.fn(),
	connectWallet: vi.fn(() => Promise.resolve()),
	getConnectedWalletAddress: vi.fn(() => 'THREEsynthetic1111111111111111111111111111'),
};

vi.mock('../src/wallet.js', () => wallet);

async function freshModule() {
	vi.resetModules();
	return import('../src/forge-wallet-lazy.js');
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	document.body.innerHTML = '<button id="connect-wallet-btn">Connect</button>';
	vi.doMock('../src/wallet.js', () => wallet);
	for (const fn of Object.values(wallet)) fn.mockClear();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('forge lazy wallet', () => {
	it('reports no wallet before the module has loaded', async () => {
		const mod = await freshModule();
		expect(mod.getConnectedWalletAddress()).toBeNull();
	});

	it('loads in the background once the page is idle and wires the button', async () => {
		const mod = await freshModule();
		const idle = vi.fn((cb) => cb());
		window.requestIdleCallback = idle;
		await mod.startForgeWallet({ win: window });
		expect(idle).toHaveBeenCalled();
		expect(wallet.initWalletButton).toHaveBeenCalledTimes(1);
		expect(mod.getConnectedWalletAddress()).toBe('THREEsynthetic1111111111111111111111111111');
		delete window.requestIdleCallback;
	});

	it('a Connect press before the module arrives loads it and opens the wallet', async () => {
		const mod = await freshModule();
		// Idle never comes: only the press can start the load.
		window.requestIdleCallback = vi.fn();
		mod.startForgeWallet({ win: window });
		document.getElementById('connect-wallet-btn').click();
		await vi.waitFor(() => expect(wallet.connectWallet).toHaveBeenCalledTimes(1));
		expect(wallet.initWalletButton).toHaveBeenCalledTimes(1);
		delete window.requestIdleCallback;
	});

	it('a failed download is announced and the next press retries', async () => {
		vi.doMock('../src/wallet.js', () => {
			throw new Error('Failed to fetch dynamically imported module');
		});
		const mod = await freshModule();
		window.requestIdleCallback = vi.fn();
		mod.startForgeWallet({ win: window });
		const btn = document.getElementById('connect-wallet-btn');
		btn.click();
		await flush();
		await vi.waitFor(() => expect(btn.hasAttribute('aria-busy')).toBe(false));
		expect(wallet.connectWallet).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(document.body.textContent).toContain("Couldn't load the wallet connector"));

		vi.doMock('../src/wallet.js', () => wallet);
		btn.click();
		await vi.waitFor(() => expect(wallet.connectWallet).toHaveBeenCalledTimes(1));
		delete window.requestIdleCallback;
	});
});
