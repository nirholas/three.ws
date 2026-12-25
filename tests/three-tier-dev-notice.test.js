// @vitest-environment jsdom
//
// /three must always tell a reader that the $THREE tiers are a work in progress,
// before it offers them a way to connect a wallet or buy. This renders the real
// page controller in each of its states and checks the notice is there.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const wallet = vi.hoisted(() => ({ address: null }));
vi.mock('../src/wallet.js', () => ({
	getConnectedWalletAddress: () => wallet.address,
	getConnectedWallet: () => null,
	connectWallet: vi.fn(),
}));
vi.mock('../src/swap-jupiter.js', () => ({ openSwapModal: vi.fn() }));
vi.mock('../src/analytics.js', () => ({ trackFunnelStep: vi.fn(), ANALYTICS_EVENTS: {} }));

const MEMBER = { level: 0, id: 'member', label: 'Member', min_usd: 0, perks: ['Everything free'], planned: [] };
const BRONZE = {
	level: 1,
	id: 'bronze',
	label: 'Bronze',
	min_usd: 25,
	discount_bps: 500,
	rate_multiplier: 2,
	perks: ['Bronze profile badge'],
	planned: ['Keep the original file of a Forge generation'],
};
const TIER = {
	signed_in: false,
	wallet_linked: false,
	tier: MEMBER,
	held_usd: 0,
	next: { id: 'bronze', label: 'Bronze', min_usd: 25, usd_to_go: 25 },
	ladder: [MEMBER, BRONZE],
};

const json = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
const root = () => document.getElementById('tier-root');

async function load(fetchImpl) {
	vi.stubGlobal('fetch', vi.fn(fetchImpl));
	vi.resetModules();
	await import('../src/three-tier-page.js');
}

function expectNotice() {
	const notices = root().querySelectorAll('.tt-wip');
	expect(notices).toHaveLength(1);
	expect(notices[0].textContent).toContain('Work in progress');
	expect(notices[0].textContent).toContain('building $THREE tiers in public');
	const links = [...notices[0].querySelectorAll('a')].map((a) => a.getAttribute('href'));
	expect(links).toEqual(['/changelog', 'https://github.com/nirholas/three.ws']);
	return notices[0];
}

describe('/three work-in-progress notice', () => {
	beforeEach(() => {
		wallet.address = null;
		document.body.innerHTML = '<main id="tier-root"></main>';
	});
	afterEach(() => vi.unstubAllGlobals());

	it('shows while the tiers are loading', async () => {
		await load(() => new Promise(() => {}));
		expect(root().querySelector('[aria-busy="true"]')).toBeTruthy();
		expectNotice();
	});

	it('shows when the tiers cannot be loaded', async () => {
		await load(() => Promise.reject(new Error('offline')));
		await vi.waitFor(() => expect(root().querySelector('[data-sk-retry]')).toBeTruthy());
		expectNotice();
	});

	it('shows above the connect button for a visitor', async () => {
		await load((url) => json(url.includes('/tier') ? TIER : { features: [] }));
		await vi.waitFor(() => expect(root().querySelector('[data-tt-connect]')).toBeTruthy());
		const cta = root().querySelector('[data-tt-connect]');
		expect(expectNotice().compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('shows above the buy button for a connected holder', async () => {
		wallet.address = 'THREEsynthetic1111111111111111111111111111';
		const held = { ...TIER, wallet_linked: true, tier: BRONZE, held_usd: 30, next: null };
		await load((url) => json(url.includes('/tier') ? held : { features: [] }));
		await vi.waitFor(() => expect(root().querySelector('[data-tt-buy]')).toBeTruthy());
		const cta = root().querySelector('[data-tt-buy]');
		expect(expectNotice().compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('names the flag that marks unbuilt perks on the ladder', async () => {
		await load((url) => json(url.includes('/tier') ? TIER : { features: [] }));
		await vi.waitFor(() => expect(root().querySelector('.tt-perk--soon')).toBeTruthy());
		expect(root().querySelector('.tt-perk--soon .tt-flag').textContent).toBe('Planned');
		expect(expectNotice().textContent).toContain('Perks marked Planned are still in development');
	});
});
