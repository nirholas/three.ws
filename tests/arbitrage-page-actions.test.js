// @vitest-environment jsdom
//
// /arbitrage renders one card per price gap with a primary action for the
// cheapest listing. Two defects the 2026-12-14 audit fixed on that card:
//   - "Pay cheapest" sent GET to every listing. 28 of the 89 live cheapest
//     listings were POST endpoints, which need a request body only their schema
//     describes, so a one-click GET would be charged and then rejected. A POST
//     listing (and an MCP tool) now opens in the catalog instead.
//   - Publisher icons loaded straight from the listing's host, handing every
//     visitor's IP to whoever published it. They now go through /api/img, as on
//     /bazaar.
//
// The stub is the network boundary only: the /api/bazaar/arbitrage shape.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const html = readFileSync(join(ROOT, 'public/arbitrage.html'), 'utf8');
const body = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');

const ICON = 'https://publisher.example.com/icon.png';

function opp({ key, type = 'http', method = 'GET', iconUrl = null }) {
	const cheapest = { host: 'cheap.example.com', facilitator: 'fac.example.com', resource: `https://cheap.example.com/api/${key}`, toolName: null, method: type === 'mcp' ? null : method, priceLabel: '0.01 USDC' };
	const mostExpensive = { ...cheapest, host: 'pricey.example.com', resource: `https://pricey.example.com/api/${key}`, method: type === 'mcp' ? null : 'GET', priceLabel: '0.05 USDC' };
	return {
		key: `${type}:${key}`,
		type,
		capability: key,
		serviceName: key,
		description: '',
		iconUrl,
		tags: [],
		providerCount: 2,
		facilitatorCount: 1,
		listingCount: 2,
		minPriceAtomic: 10_000,
		maxPriceAtomic: 50_000,
		minPriceLabel: '0.01 USDC',
		maxPriceLabel: '0.05 USDC',
		spreadAtomic: 40_000,
		spreadPct: 400,
		cheapest,
		mostExpensive,
		providers: [
			{ ...cheapest, serviceName: key, type, priceAtomic: 10_000, networks: [], iconUrl },
			{ ...mostExpensive, serviceName: key, type, priceAtomic: 50_000, networks: [], iconUrl: null },
		],
	};
}

describe('/arbitrage card actions', () => {
	beforeEach(() => {
		document.body.innerHTML = body.replace(/^<body[^>]*>/, '');
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				new Response(
					JSON.stringify({
						count: 3,
						totalGroups: 3,
						opportunities: [
							opp({ key: 'weather-now', method: 'GET', iconUrl: ICON }),
							opp({ key: 'generate-image', method: 'POST' }),
							opp({ key: 'summarize', type: 'mcp' }),
						],
						updatedAt: new Date().toISOString(),
						sources: [{ facilitator: 'https://fac.example.com', count: 6, ok: true, type: 'http' }],
						errors: [],
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } },
				),
			),
		);
		vi.resetModules();
	});
	afterEach(() => vi.unstubAllGlobals());

	it('offers one-click pay only for a GET listing; POST and MCP open the catalog', async () => {
		await import('../public/arbitrage.js');
		await vi.waitFor(() => expect(document.querySelectorAll('.arb').length).toBe(3));
		const labels = [...document.querySelectorAll('.arb .btn-best')].map((b) => b.textContent);
		expect(labels).toEqual(['Pay cheapest · 0.01 USDC', 'Open cheapest · 0.01 USDC', 'Open cheapest · 0.01 USDC']);

		// Clicking the POST card navigates to its catalog entry and never loads
		// the payment modal.
		const assigned = [];
		const realLocation = window.location;
		vi.stubGlobal('location', { ...realLocation, pathname: realLocation.pathname, search: '', set href(v) { assigned.push(v); } });
		document.querySelectorAll('.arb .btn-best')[1].click();
		expect(assigned).toEqual(['/bazaar?q=generate-image']);
		expect(document.querySelector('script[src="/x402.js"]')).toBeNull();
	});

	it('loads publisher icons through the same-origin proxy', async () => {
		await import('../public/arbitrage.js');
		await vi.waitFor(() => expect(document.querySelectorAll('.arb').length).toBe(3));
		const img = document.querySelector('.arb .icon img');
		const src = new URL(img.getAttribute('src'), 'https://three.ws');
		expect(src.origin + src.pathname).toBe('https://three.ws/api/img');
		expect(src.searchParams.get('url')).toBe(ICON);
		expect(src.searchParams.get('fallback')).toBe('none');
		expect(document.querySelectorAll('.arb .icon img')).toHaveLength(1);
	});
});
