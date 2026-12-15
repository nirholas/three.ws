// The example body "Pay cheapest" sends to a POST listing on /arbitrage
// (listingExampleBody in api/_lib/x402/bazaar-arbitrage.js). POST gaps could
// only be opened in the catalog; nearly every live POST listing publishes an
// example body, so the tape now carries a vetted copy of it. These pin what
// qualifies and that a gap's cheapest listing and ladder both carry it.

import { describe, it, expect } from 'vitest';
import { findOpportunities, listingExampleBody, MAX_EXAMPLE_BODY_BYTES } from '../../api/_lib/x402/bazaar-arbitrage.js';

const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';

function listing({ method = 'POST', body, bodyType = 'json', type = 'http', host = 'a.example', price = 1_000 } = {}) {
	return {
		type,
		resource: `https://${host}/api/dns-lookup`,
		serviceName: 'DNS Lookup',
		method,
		input: { type, method, ...(body !== undefined ? { body } : {}), ...(bodyType ? { bodyType } : {}) },
		accepts: [{ network: 'eip155:8453', asset: USDC, amountAtomic: String(price), assetInfo: { symbol: 'USDC', decimals: 6 } }],
		facilitator: 'https://fac.example',
		networks: ['eip155:8453'],
	};
}

describe('listingExampleBody', () => {
	it('returns a copy of a small JSON example for a POST listing', () => {
		const body = { domain: 'example.com', types: ['A', 'MX'] };
		const it_ = listing({ body });
		const out = listingExampleBody(it_);
		expect(out).toEqual(body);
		expect(out).not.toBe(body);
	});

	it('is null for GET listings, MCP tools and listings without an example', () => {
		expect(listingExampleBody(listing({ method: 'GET', body: { q: 1 } }))).toBeNull();
		expect(listingExampleBody(listing({ type: 'mcp', body: { q: 1 } }))).toBeNull();
		expect(listingExampleBody(listing({ body: undefined }))).toBeNull();
		expect(listingExampleBody(listing({ body: {} }))).toBeNull();
	});

	it('refuses form bodies, arrays, schemas and oversized examples', () => {
		expect(listingExampleBody(listing({ body: { q: 'x' }, bodyType: 'form-data' }))).toBeNull();
		expect(listingExampleBody(listing({ body: [1, 2] }))).toBeNull();
		expect(listingExampleBody(listing({ body: { type: 'object', properties: { q: { type: 'string' } } } }))).toBeNull();
		expect(listingExampleBody(listing({ body: { domain: { type: 'string', description: 'A domain' } } }))).toBeNull();
		expect(listingExampleBody(listing({ body: { text: 'x'.repeat(MAX_EXAMPLE_BODY_BYTES) } }))).toBeNull();
	});

	it('treats a missing bodyType as JSON', () => {
		expect(listingExampleBody(listing({ body: { q: 'x' }, bodyType: null }))).toEqual({ q: 'x' });
	});
});

describe('findOpportunities carries the example body', () => {
	it('on the cheapest listing and on every rung of the ladder', () => {
		const [o] = findOpportunities([
			listing({ host: 'cheap.example', price: 1_000, body: { domain: 'example.com' } }),
			listing({ host: 'dear.example', price: 9_000, body: { domain: 'example.org' } }),
		]);
		expect(o.cheapest.exampleBody).toEqual({ domain: 'example.com' });
		expect(o.providers.map((p) => p.exampleBody)).toEqual([{ domain: 'example.com' }, { domain: 'example.org' }]);
	});
});
