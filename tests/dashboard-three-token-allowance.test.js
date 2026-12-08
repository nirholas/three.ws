// @vitest-environment jsdom
// The $THREE dashboard's spend-allowance panel, for a signed-in holder with a
// linked wallet, must render the cap chips, expiry chips and the "what this
// covers" estimate. It used to fall into "Couldn't load your allowance"
// because the constants it reads were deleted from the page.
import { describe, expect, it, vi } from 'vitest';

const main = document.createElement('main');
document.body.appendChild(main);

vi.mock('../src/dashboard-next/shell.js', () => ({ mountShell: vi.fn(async () => main) }));
vi.mock('../src/dashboard-next/api.js', async (importOriginal) => ({
	...(await importOriginal()),
	requireUser: vi.fn(async () => ({ id: 'u1' })),
}));
vi.mock('../src/token-pay.js', () => ({
	fetchTokenConfig: vi.fn(async () => ({ mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump' })),
	fetchTokenPrice: vi.fn(async () => ({ price_usd: 0.002 })),
}));
vi.mock('../src/three-allowance.js', () => ({
	fetchAllowanceStatus: vi.fn(async () => ({ enabled: true, wallet: 'THREEsynthetic1111111111111111111111111111', remaining_tokens: 2000, delegations: [] })),
	grantAllowance: vi.fn(),
	revokeAllowance: vi.fn(),
}));
vi.mock('../src/pump/verified-badge.js', () => ({ paintVerifiedBadge: vi.fn() }));
vi.mock('../src/pump/three-token-data.js', () => ({
	createThreeTokenData: () => ({
		refresh: async () => {},
		refreshPosition: async () => {},
		subscribe: () => () => {},
		getState: () => ({
			protocol: { status: 'ok', token: { mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump', symbol: 'THREE' }, protocol: {} },
			activity: { status: 'ok', events: [] },
			position: { status: 'idle' },
		}),
	}),
}));

describe('$THREE dashboard spend allowance', () => {
	it('renders cap and expiry choices for a holder with a linked wallet', async () => {
		await import('../src/dashboard-next/pages/three-token.js');
		const panel = await vi.waitFor(() => {
			const el = main.querySelector('[aria-label="Your $THREE spend allowance"]');
			if (!el || el.querySelector('.dn-skeleton')) throw new Error('allowance panel still loading');
			return el;
		});
		expect(panel.textContent).not.toContain('Couldn’t load your allowance');
		expect([...panel.querySelectorAll('[data-cap]')].map((b) => b.dataset.cap)).toEqual(['100', '1000', '10000']);
		expect([...panel.querySelectorAll('[data-exp]')].map((b) => b.textContent.trim())).toEqual(['30 days', '90 days', 'No expiry']);
		expect(panel.textContent).toMatch(/forge generations or .* skill calls/);
	});
});
