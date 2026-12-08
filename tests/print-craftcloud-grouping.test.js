// How a Craftcloud price result becomes the rows on the Get it printed panel.
//
// Craftcloud prices every color of every material separately: a live quote on
// 2026-12-08 for a 2 in mug returned 9781 quotes across 3879 material configs.
// The endpoint took the 60 cheapest raw quotes, so the whole table was one
// shop's PLA in sixty colors ("PLA Standard (Light Blue)", "(Gray)", ...) and
// the summary counted shops and options inside that cut ("4 shops quoted 60
// material options"). A buyer could not compare materials or shops at all.
// The rows must be one per shop and material finish, priced at its cheapest
// color, with the colors it comes in, ranked by delivered price, and the
// summary must count the whole result, not the visible slice.

import { describe, expect, it } from 'vitest';
import { groupQuoteOptions } from '../api/_lib/print/adapters/craftcloud.js';

// The same shape as GET {CUSTOMER_API}/material-catalog.
const CATALOG = {
	materialStructure: [
		{
			id: 'g-plastics',
			name: 'Plastics',
			materials: [
				{
					id: 'mat-pla',
					name: 'PLA',
					finishGroups: [
						{
							id: 'fg-pla-std',
							name: 'Standard',
							materialConfigs: [
								{ id: 'pla-blue', name: 'PLA Standard (Light Blue)', finishGroupId: 'fg-pla-std', color: 'Light Blue', colorCode: '#9fc5e8' },
								{ id: 'pla-red', name: 'PLA Standard (Red)', finishGroupId: 'fg-pla-std', color: 'Red', colorCode: '#cc0000' },
								{ id: 'pla-white', name: 'PLA Standard (White)', finishGroupId: 'fg-pla-std', color: 'White', colorCode: '#ffffff' },
							],
						},
					],
				},
			],
		},
		{
			id: 'g-nylons',
			name: 'Nylons',
			materials: [
				{
					id: 'mat-pa12',
					name: 'SLS Nylon PA12',
					finishGroups: [
						{
							id: 'fg-pa12-std',
							name: 'Standard',
							materialConfigs: [
								{ id: 'pa12-white', name: 'SLS Nylon PA12 Standard (Solid White)', finishGroupId: 'fg-pa12-std', color: 'Solid White', colorCode: '#fcf9f9' },
							],
						},
					],
				},
			],
		},
	],
};

const quote = (vendorId, materialConfigId, price) => ({ vendorId, materialConfigId, price, priceInclVat: price, currency: 'USD', productionTimeFast: 2 });
const ship = (vendorId, price, deliveryTime = '3-5') => ({ vendorId, price, priceInclVat: price, currency: 'USD', deliveryTime });

const PRICE = {
	allComplete: true,
	quotes: [
		quote('kyrozz', 'pla-blue', 10.97),
		quote('kyrozz', 'pla-red', 10.97),
		quote('kyrozz', 'pla-white', 11.5),
		quote('shop2', 'pla-white', 9),
		quote('shop2', 'pa12-white', 25),
		quote('noship', 'pa12-white', 5),
		quote('shop2', 'unknown-config', 40),
	],
	shippings: [ship('kyrozz', 0, '1-2'), ship('shop2', 4), ship('shop2', 9)],
};

describe('groupQuoteOptions', () => {
	it('collapses the colors of one material at one shop into a single row priced at its cheapest color', () => {
		const { rows } = groupQuoteOptions(PRICE, CATALOG);
		const kyrozz = rows.filter((r) => r.vendorId === 'kyrozz');
		expect(kyrozz).toHaveLength(1);
		expect(kyrozz[0]).toMatchObject({ materialLabel: 'PLA Standard', price: 10.97, colorCount: 3 });
		expect(kyrozz[0].colors.map((c) => c.name)).toEqual(['Light Blue', 'Red', 'White']);
		expect(kyrozz[0].colors[0].code).toBe('#9fc5e8');
	});

	it('keeps different materials and different shops as separate rows', () => {
		const { rows } = groupQuoteOptions(PRICE, CATALOG);
		const keys = rows.map((r) => `${r.vendorId}:${r.materialLabel}`);
		expect(keys).toEqual(expect.arrayContaining(['kyrozz:PLA Standard', 'shop2:PLA Standard', 'shop2:SLS Nylon PA12 Standard', 'noship:SLS Nylon PA12 Standard']));
		expect(new Set(keys).size).toBe(keys.length);
	});

	it('ranks by delivered price and puts shops that cannot ship last', () => {
		const { rows } = groupQuoteOptions(PRICE, CATALOG);
		expect(rows.map((r) => `${r.vendorId}:${r.materialConfigId}`)).toEqual([
			'kyrozz:pla-blue', // 10.97 + 0
			'shop2:pla-white', // 9 + 4
			'shop2:pa12-white', // 25 + 4
			'shop2:unknown-config', // 40 + 4
			'noship:pa12-white', // 5, but no shipping to this country
		]);
		expect(rows[1].shipping).toMatchObject({ price: 4, deliveryTime: '3-5' });
		expect(rows.at(-1).shipping).toBeNull();
	});

	it('labels a config the catalog does not know by its id, as its own row', () => {
		const { rows } = groupQuoteOptions(PRICE, CATALOG);
		const unknown = rows.find((r) => r.materialConfigId === 'unknown-config');
		expect(unknown).toMatchObject({ materialLabel: 'unknown-config', colorCount: 1, colors: [] });
	});

	it('counts shops and options across the whole result, not the rows it returns', () => {
		const out = groupQuoteOptions(PRICE, CATALOG, { limit: 2 });
		expect(out.rows).toHaveLength(2);
		expect(out.vendorCount).toBe(3);
		expect(out.optionCount).toBe(5);
	});

	it('skips quotes with no usable price and survives an empty or missing catalog', () => {
		const out = groupQuoteOptions(
			{ quotes: [quote('a', 'pla-red', Number.NaN), quote('a', 'pla-red', 7)], shippings: [ship('a', 1)] },
			null,
		);
		expect(out.rows).toHaveLength(1);
		expect(out.rows[0]).toMatchObject({ materialLabel: 'pla-red', price: 7 });
		expect(groupQuoteOptions(null, CATALOG)).toEqual({ rows: [], vendorCount: 0, optionCount: 0 });
	});
});
