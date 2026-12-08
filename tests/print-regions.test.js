// The "Ship to" list on the Get it printed panel, and the codes the quote
// endpoint accepts (src/print-regions.js).
//
// On 2026-12-08 the panel offered 274 countries with fifteen names twice:
// "Germany" was both DE and DD (East Germany), "France" both FR and FX,
// "Serbia" three times (RS, CS, YU), and so on, because the list was every
// two-letter code the runtime's Intl data could name. That includes codes ISO
// withdrew decades ago, "exceptionally reserved" codes such as AC and IC, and
// the pseudo-locales XA and XB. A buyer picking the wrong "Germany" sent DD to
// Craftcloud. The list must be the assigned ISO 3166-1 alpha-2 countries (plus
// Kosovo, XK, which every carrier and Craftcloud use), the same in Node and in
// every browser.

import { describe, expect, it } from 'vitest';
import { countryName, resolveCountry, shipCountries } from '../src/print-regions.js';

// ISO 3166-3 withdrawn codes and codes ISO keeps only as transitional
// reservations: none is a place a parcel can be addressed to today.
const WITHDRAWN = ['AN', 'BU', 'CS', 'DD', 'DY', 'FX', 'HV', 'NH', 'RH', 'SU', 'TP', 'VD', 'YD', 'YU', 'ZR'];
// Exceptionally reserved (not assigned) codes, and Unicode's pseudo-locales.
const RESERVED = ['AC', 'CP', 'CQ', 'DG', 'EA', 'IC', 'TA', 'XA', 'XB'];

describe('shipCountries', () => {
	const list = shipCountries();
	const codes = list.map((c) => c.code);
	const names = list.map((c) => c.name);

	it('names every country once, so a buyer cannot pick a dead twin of their own', () => {
		const twice = names.filter((n, i) => names.indexOf(n) !== i);
		expect(twice).toEqual([]);
	});

	it('is the 249 assigned ISO 3166-1 countries plus Kosovo', () => {
		expect(list).toHaveLength(250);
		expect(codes).toEqual(expect.arrayContaining(['US', 'DE', 'FR', 'GB', 'RS', 'CW', 'VN', 'XK', 'SS', 'BQ', 'SX']));
	});

	it('offers no withdrawn, reserved or pseudo code', () => {
		for (const code of [...WITHDRAWN, ...RESERVED]) expect(codes).not.toContain(code);
	});

	it('is sorted by English name', () => {
		const sorted = [...names].sort((a, b) => a.localeCompare(b, 'en'));
		expect(names).toEqual(sorted);
	});
});

describe('resolveCountry', () => {
	it('refuses a withdrawn code instead of pricing shipping to it', () => {
		for (const code of [...WITHDRAWN, ...RESERVED]) {
			expect(countryName(code)).toBeNull();
			expect(resolveCountry(code)).toHaveProperty('error');
		}
	});

	it('still accepts every assigned code and defaults an empty value to the US', () => {
		expect(resolveCountry('DE')).toEqual({ code: 'DE', name: 'Germany' });
		expect(resolveCountry('XK')).toEqual({ code: 'XK', name: 'Kosovo' });
		expect(resolveCountry('')).toEqual({ code: 'US', name: 'United States' });
		expect(resolveCountry('UK').error).toMatch(/GB/);
	});
});
