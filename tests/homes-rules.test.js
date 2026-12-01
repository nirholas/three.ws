// Tests for the home configurator rules module (src/homes/rules.js), the one
// file the buyer page and api/homes.js both run, against the shipped sample
// options file so the data a builder sees is the data the tests pin.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	validateOptions,
	OptionsError,
	QuoteError,
	defaultSelection,
	checkSelection,
	availability,
	applyChoice,
	priceSelection,
	verifyQuote,
	normalizeSelection,
	encodeSelection,
	decodeSelection,
	activeEffects,
	selectedIds,
} from '../src/homes/rules.js';

const raw = JSON.parse(readFileSync(new URL('../data/homes/two-bed-apartment/options.json', import.meta.url), 'utf8'));
const file = validateOptions(raw);
const PLAN = 'two-bed-apartment';

const clone = () => JSON.parse(JSON.stringify(raw));

describe('validateOptions', () => {
	it('accepts the shipped sample file and starts from a valid default selection', () => {
		expect(checkSelection(file, defaultSelection(file), { plan: PLAN })).toEqual([]);
	});

	it('rejects a rule that points at an option that does not exist', () => {
		const bad = clone();
		bad.groups[1].options[1].requires = ['nope'];
		expect(() => validateOptions(bad)).toThrow(/"nope", which is not an option/);
	});

	it('rejects an option that requires and excludes the same option', () => {
		const bad = clone();
		bad.groups[1].options[1].requires = ['pkg-smart'];
		bad.groups[1].options[1].excludes = ['pkg-smart'];
		expect(() => validateOptions(bad)).toThrow(/both requires and excludes/);
	});

	it('rejects an option that can never be selected because its requirement excludes it', () => {
		const bad = clone();
		bad.groups[1].options[1].requires = ['pkg-smart'];
		bad.groups[6].options.find((o) => o.id === 'pkg-smart').excludes = ['floor-walnut'];
		expect(() => validateOptions(bad)).toThrow(/could never be selected/);
	});

	it('rejects a default selection that breaks its own rule', () => {
		const bad = clone();
		bad.groups[0].options[0].requires = ['pkg-smart'];
		expect(() => validateOptions(bad)).toThrow(/default selection breaks a rule/);
	});

	it('rejects duplicate ids, bad prices and a missing version', () => {
		const dup = clone();
		dup.groups[1].options[1].id = 'floor-oak';
		expect(() => validateOptions(dup)).toThrow(/used twice/);
		const price = clone();
		price.groups[1].options[1].price = 'free';
		expect(() => validateOptions(price)).toThrow(OptionsError);
		const noVersion = clone();
		delete noVersion.version;
		expect(() => validateOptions(noVersion)).toThrow(/version/);
	});

	it('strips markup from labels', () => {
		const dirty = clone();
		dirty.groups[1].options[1].label = '<b>Smoked</b> walnut';
		expect(validateOptions(dirty).groups[1].options[1].label).toBe('bSmoked/b walnut');
	});
});

describe('rules', () => {
	const base = defaultSelection(file);

	it('requires: an option is unavailable until what it requires is selected, with a sentence that names it', () => {
		const a = availability(file, base, { plan: PLAN });
		expect(a['ceil-10ft'].available).toBe(false);
		expect(a['ceil-10ft'].reasons).toEqual(['Requires reinforced upper framing.']);
		const withFraming = applyChoice(file, base, 'extras', 'ceil-9ft-ready', { plan: PLAN });
		expect(availability(file, withFraming.selection, { plan: PLAN })['ceil-10ft'].available).toBe(true);
	});

	it('requires: refuses a choice that breaks its own rule and leaves the selection untouched', () => {
		const r = applyChoice(file, base, 'ceiling', 'ceil-10ft', { plan: PLAN });
		expect(r.ok).toBe(false);
		expect(r.selection).toBe(base);
		expect(r.reasons[0]).toMatch(/Requires reinforced upper framing/);
	});

	it('excludes is mutual: an option is refused, with the reason, while one that excludes it (or that it excludes) is selected', () => {
		const concrete = applyChoice(file, base, 'flooring', 'floor-concrete', { plan: PLAN });
		expect(concrete.ok).toBe(true);
		const radiantOff = applyChoice(file, concrete.selection, 'extras', 'pkg-radiant-off', { plan: PLAN });
		expect(radiantOff.ok).toBe(false);
		expect(radiantOff.reasons[0]).toMatch(/Not available with polished concrete/);
		expect(availability(file, concrete.selection, { plan: PLAN })['pkg-radiant-off'].available).toBe(false);
	});

	it('cascades: removing a required option drops what depended on it and falls back to the group default', () => {
		let s = applyChoice(file, base, 'extras', 'ceil-9ft-ready', { plan: PLAN }).selection;
		s = applyChoice(file, s, 'ceiling', 'ceil-10ft', { plan: PLAN }).selection;
		expect(s.ceiling).toBe('ceil-10ft');
		const r = applyChoice(file, s, 'extras', 'ceil-9ft-ready', { plan: PLAN, on: false });
		expect(r.ok).toBe(true);
		expect(r.selection.ceiling).toBe('ceil-8ft');
		expect(r.dropped).toEqual([{ option: 'ceil-10ft', label: '10 ft vaulted ceiling package', reason: 'Requires reinforced upper framing.' }]);
	});

	it('only_with: solar is offered only with a pitched roof', () => {
		expect(availability(file, base, { plan: PLAN })['pkg-solar'].reasons[0]).toBe('Only available with traditional, hip roof or craftsman, gable roof and entry canopy.');
		const pitched = applyChoice(file, base, 'elevation', 'elev-craftsman', { plan: PLAN }).selection;
		const solar = applyChoice(file, pitched, 'extras', 'pkg-solar', { plan: PLAN });
		expect(solar.ok).toBe(true);
		const flat = applyChoice(file, solar.selection, 'elevation', 'elev-modern', { plan: PLAN });
		expect(flat.selection.extras).not.toContain('pkg-solar');
		expect(flat.dropped.map((d) => d.option)).toEqual(['pkg-solar']);
	});

	it('plan applicability: an option offered on other plans only is unavailable here', () => {
		const shared = clone();
		shared.plans = null;
		shared.groups[1].options[1].plans = ['larkspur'];
		const f = validateOptions(shared);
		const a = availability(f, defaultSelection(f), { plan: PLAN });
		expect(a['floor-walnut'].available).toBe(false);
		expect(a['floor-walnut'].reasons).toEqual(['Smoked walnut plank is not offered on this plan.']);
		expect(availability(f, defaultSelection(f), { plan: 'larkspur' })['floor-walnut'].available).toBe(true);
		const sel = { ...defaultSelection(f), flooring: 'floor-walnut' };
		expect(() => verifyQuote(f, sel, { plan: PLAN })).toThrow(QuoteError);
	});
});

describe('pricing', () => {
	it('totals the base price plus every selected option, in cents', () => {
		const sel = { ...defaultSelection(file), flooring: 'floor-walnut', cabinets: 'cab-navy', extras: ['pkg-radiant-off', 'pkg-smart'] };
		const q = priceSelection(file, sel);
		expect(q.total).toBe(318000 + 4200 + 3100 - 2600 + 2900);
		expect(q.lines.map((l) => l.option)).toEqual(['floor-walnut', 'cab-navy', 'ceil-8ft', 'ctr-laminate', 'fix-chrome', 'elev-modern', 'pkg-radiant-off', 'pkg-smart'].sort((a, b) => order(a) - order(b)));
	});

	function order(id) {
		const gi = file.groups.findIndex((g) => g.options.some((o) => o.id === id));
		return gi;
	}

	it('does not drift on fractional prices', () => {
		const f = validateOptions({
			v: 1,
			version: 'x',
			base_price: 0.1,
			groups: [{ id: 'g', label: 'G', select: 'many', options: [{ id: 'a', label: 'A', price: 0.2 }, { id: 'b', label: 'B', price: 0.3 }] }],
		});
		expect(priceSelection(f, { g: ['a', 'b'] }).total).toBe(0.6);
	});
});

describe('verifyQuote (the server gate)', () => {
	const sel = { ...defaultSelection(file), cabinets: 'cab-oak', extras: ['pkg-smart'] };

	it('returns the authoritative itemised quote for an honest configuration', () => {
		const q = verifyQuote(file, sel, { plan: PLAN, claimedTotal: 318000 + 5200 + 2900, claimedVersion: '2026-12-01' });
		expect(q.total).toBe(326100);
		expect(q.version).toBe('2026-12-01');
	});

	it('rejects a tampered total with the real one', () => {
		let err;
		try {
			verifyQuote(file, sel, { plan: PLAN, claimedTotal: 300000 });
		} catch (e) {
			err = e;
		}
		expect(err).toBeInstanceOf(QuoteError);
		expect(err.code).toBe('price_mismatch');
		expect(err.status).toBe(409);
		expect(err.details.total).toBe(326100);
	});

	it('rejects a tampered selection that breaks a rule', () => {
		const forged = { ...defaultSelection(file), ceiling: 'ceil-10ft' };
		expect(() => verifyQuote(file, forged, { plan: PLAN, claimedTotal: 329800 })).toThrow(/Requires reinforced upper framing/);
		try {
			verifyQuote(file, forged, { plan: PLAN });
		} catch (e) {
			expect(e.code).toBe('invalid_selection');
			expect(e.status).toBe(422);
		}
	});

	it('rejects unknown options, a duplicated option, and an empty required group', () => {
		expect(() => verifyQuote(file, { ...sel, flooring: 'floor-gold' }, { plan: PLAN })).toThrow(/not a flooring option/);
		expect(() => verifyQuote(file, { ...sel, extras: ['pkg-smart', 'pkg-smart'] }, { plan: PLAN })).toThrow(/twice/);
		expect(() => verifyQuote(file, { ...sel, flooring: null }, { plan: PLAN })).toThrow(/Choose a flooring option/);
	});

	it('rejects options priced against an older version', () => {
		try {
			verifyQuote(file, sel, { plan: PLAN, claimedVersion: '2026-01-01' });
			throw new Error('should have thrown');
		} catch (e) {
			expect(e.code).toBe('stale_options');
		}
	});
});

describe('selection codec and effects', () => {
	it('round-trips a selection through its URL code', () => {
		const sel = { ...defaultSelection(file), flooring: 'floor-walnut', extras: ['pkg-smart', 'pkg-solar'], elevation: 'elev-traditional' };
		const code = encodeSelection(file, sel);
		expect(code).toMatch(/^[A-Za-z0-9~._-]+$/);
		expect(decodeSelection(file, code)).toEqual(sel);
	});

	it('ignores unknown groups and options in a link and fills defaults', () => {
		const sel = decodeSelection(file, 'flooring~floor-gold.bogus~x.cabinets~cab-navy');
		expect(sel.flooring).toBe('floor-oak');
		expect(sel.cabinets).toBe('cab-navy');
		expect(normalizeSelection(file, null)).toEqual(defaultSelection(file));
	});

	it('lists the effects of the selected options in group order', () => {
		const sel = { ...defaultSelection(file), ceiling: 'ceil-9ft', elevation: 'elev-craftsman' };
		const types = activeEffects(file, sel).map((e) => `${e.option}:${e.effect.type}`);
		expect(types).toContain('ceil-9ft:ceiling_height');
		expect(types).toContain('elev-craftsman:facade');
		expect(selectedIds(file, sel).has('ceil-9ft')).toBe(true);
	});
});

describe('ERP CSV import', () => {
	it('parses quoted cells, commas inside quotes, escaped quotes and CRLF', async () => {
		const { parseCsv } = await import('../src/homes/options-csv.js');
		expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
	});

	it('builds a validated options file with rules, effects and file-level lines', async () => {
		const { csvToOptions } = await import('../src/homes/options-csv.js');
		const csv = [
			'#version=2026-12-02',
			'#base_price=250000',
			'group,group_label,kind,select,option,label,price,default,requires,only_with,effect_type,effect_target,effect_color',
			'floor,Flooring,material,one,oak,Oak,0,1,,,material,floors:living,#b98a5e',
			'floor,,,,"stone","Slate, honed","$4,500",,pkg,,material,floors:living,#555555',
			'extras,Extras,package,many,pkg,Framing,1200,,,,,,',
			'extras,,,,solar,Solar,3000,,,pkg,,,',
		].join('\n');
		const f = csvToOptions(csv);
		expect(f.version).toBe('2026-12-02');
		expect(f.base_price).toBe(250000);
		expect(f.groups[0].default).toBe('oak');
		expect(f.groups[0].options[1]).toMatchObject({ id: 'stone', label: 'Slate, honed', price: 4500, requires: ['pkg'] });
		expect(f.groups[1].select).toBe('many');
		expect(checkSelection(f, { floor: 'stone', extras: [] })[0].message).toBe('Requires framing.');
		expect(verifyQuote(f, { floor: 'stone', extras: ['pkg'] }).total).toBe(250000 + 4500 + 1200);
	});

	it('reports the row of a bad price and a missing column', async () => {
		const { csvToOptions } = await import('../src/homes/options-csv.js');
		expect(() => csvToOptions('group,option,price\nf,a,cheap\n', { base: { version: 'v', base_price: 1 } })).toThrow(/row 2 \(a\) has no valid price/);
		expect(() => csvToOptions('group,option\nf,a\n')).toThrow(/"price" column/);
	});

	it('keeps the base file version and price for a price-only export', async () => {
		const { csvToOptions } = await import('../src/homes/options-csv.js');
		const f = csvToOptions('group,option,price,default\nf,a,10,1\n', { base: file });
		expect(f.version).toBe(file.version);
		expect(f.base_price).toBe(file.base_price);
	});
});
