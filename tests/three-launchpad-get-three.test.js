// @vitest-environment jsdom
// The launchpad's "Get $THREE" links: an in-page SOL to $THREE swap when a wallet is
// installed, an ordinary link to /three-token when it is not.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const openSwapModal = vi.fn();
vi.mock('../src/swap-jupiter.js', async (original) => ({ ...(await original()), openSwapModal: (...a) => openSwapModal(...a) }));

let provider = null;
const connectTradingWallet = vi.fn();
vi.mock('../src/launch/launch-wallet.js', () => ({
	injectedProvider: () => provider,
	connectTradingWallet: (...a) => connectTradingWallet(...a),
}));

// Every page also runs the site-wide transition script, which takes link clicks in the
// capture phase, before any handler on the page. Load the real one.
const startViewTransition = vi.fn(() => ({}));
document.startViewTransition = startViewTransition;
const { enableViewTransitions } = await import('../src/view-transitions.js');
enableViewTransitions();

const { getThreeLink, wireGetThree } = await import('../src/three-launchpad/get-three.js');
const { fetchTokenMatches } = await import('../src/swap-jupiter.js');
const { THREE_MINT } = await import('../src/pump/three-token-data.js');

const WALLET = { address: 'THREEsynthetic1111111111111111111111111111', name: 'Phantom' };
let page;
let root;

function click(init = {}) {
	const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
	root.querySelector('a').dispatchEvent(event);
	return event;
}

beforeEach(() => {
	vi.clearAllMocks();
	provider = {};
	connectTradingWallet.mockResolvedValue(WALLET);
	root = document.createElement('div');
	root.innerHTML = getThreeLink('Get $THREE');
	document.body.replaceChildren(root);
	page = { wallet: null, getWallet: () => page.wallet, onWallet: vi.fn(), onSwapped: vi.fn(), onError: vi.fn() };
	wireGetThree(root, page);
});

describe('launchpad Get $THREE', () => {
	it('connects the wallet, then opens a SOL to $THREE swap on the page', async () => {
		expect(click().defaultPrevented).toBe(true);
		await vi.waitFor(() => expect(openSwapModal).toHaveBeenCalledOnce());
		const opened = openSwapModal.mock.calls[0][0];
		expect(opened).toMatchObject({ wallet: WALLET.address, defaultOutputMint: THREE_MINT });
		expect(opened.defaultInputMint).toBe('So11111111111111111111111111111111111111112');
		expect(opened.getProvider()).toBe(provider);
		expect(page.onWallet).toHaveBeenCalledWith(WALLET);
		opened.onSettled();
		expect(page.onSwapped).toHaveBeenCalledOnce();
	});

	it('stays on the page while the swap opens', async () => {
		page.wallet = WALLET;
		click();
		await vi.waitFor(() => expect(openSwapModal).toHaveBeenCalledOnce());
		expect(startViewTransition).not.toHaveBeenCalled();
	});

	it('does not ask to connect again when the page already has a wallet', async () => {
		page.wallet = WALLET;
		click();
		await vi.waitFor(() => expect(openSwapModal).toHaveBeenCalledOnce());
		expect(connectTradingWallet).not.toHaveBeenCalled();
	});

	it('leaves the link alone for a visitor with no wallet, and for a new-tab click', () => {
		expect(click({ ctrlKey: true }).defaultPrevented).toBe(false);
		provider = null;
		expect(click().defaultPrevented).toBe(false);
		expect(openSwapModal).not.toHaveBeenCalled();
	});

	it('says so when the visitor declines to connect', async () => {
		connectTradingWallet.mockRejectedValue(Object.assign(new Error('x'), { code: 'USER_REJECTED' }));
		click();
		await vi.waitFor(() => expect(page.onError).toHaveBeenCalledOnce());
		expect(page.onError.mock.calls[0][0]).toMatch(/nothing was sent/i);
		expect(openSwapModal).not.toHaveBeenCalled();
	});

	it('every "Get $THREE" on the page goes through the in-page swap', () => {
		const src = readFileSync('src/three-launchpad/page.js', 'utf8');
		expect(src).not.toMatch(/href="\/three-token"/); // only getThreeLink writes that link
		expect(src.match(/\$\{getThree\(/g).length).toBeGreaterThanOrEqual(4);
	});
});

describe('swap token search', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('reads Jupiter v2 results and keeps only verified tokens', async () => {
		const fetchMock = vi.fn(async () => ({
			ok: true,
			json: async () => [
				{ id: THREE_MINT, symbol: 'THREE', name: 'three', decimals: 6, icon: 'https://x/i.png', isVerified: true },
				{ id: 'fake', symbol: 'THREE', name: 'copy', decimals: 6, isVerified: false },
			],
		}));
		vi.stubGlobal('fetch', fetchMock);
		expect(await fetchTokenMatches('th ree')).toEqual([
			{ symbol: 'THREE', name: 'three', mint: THREE_MINT, decimals: 6, logoURI: 'https://x/i.png' },
		]);
		expect(String(fetchMock.mock.calls[0][0])).toBe('https://lite-api.jup.ag/tokens/v2/search?query=th%20ree');
	});

	it('never calls the retired v1 list, which answers 404', () => {
		expect(readFileSync('src/swap-jupiter.js', 'utf8')).not.toContain('/tokens/v1/');
	});
});
