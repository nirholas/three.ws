import { describe, it, expect } from 'vitest';
import { resolveRealismOptions, realismIsOff, REALISM_KEYS } from '../src/shared/realism/options.js';

const ALL_ON = { sss: true, skinDetail: true, eyes: true, hair: true };
const ALL_OFF = { sss: false, skinDetail: false, eyes: false, hair: false };

describe('resolveRealismOptions', () => {
	it('defaults every feature on', () => {
		for (const v of [undefined, null, true, '', 'on', 'true', {}]) {
			expect(resolveRealismOptions(v)).toEqual(ALL_ON);
		}
	});

	it('turns everything off for false and the off words', () => {
		for (const v of [false, 'off', 'OFF', ' none ', 'false', '0']) {
			expect(resolveRealismOptions(v)).toEqual(ALL_OFF);
		}
		expect(realismIsOff(resolveRealismOptions('off'))).toBe(true);
		expect(realismIsOff(resolveRealismOptions(undefined))).toBe(false);
	});

	it('turns on only the features named in a comma list', () => {
		expect(resolveRealismOptions('sss,eyes')).toEqual({ ...ALL_OFF, sss: true, eyes: true });
		expect(resolveRealismOptions(' Hair , skin-detail ')).toEqual({ ...ALL_OFF, hair: true, skinDetail: true });
		expect(resolveRealismOptions(['skin_detail'])).toEqual({ ...ALL_OFF, skinDetail: true });
	});

	it('keeps the default for a list that names nothing recognisable', () => {
		expect(resolveRealismOptions('sparkles')).toEqual(ALL_ON);
	});

	it('treats an object key as on unless it is explicitly false', () => {
		expect(resolveRealismOptions({ sss: false })).toEqual({ ...ALL_ON, sss: false });
		expect(resolveRealismOptions({ eyes: false, hair: false })).toEqual({ ...ALL_ON, eyes: false, hair: false });
	});

	it('returns only booleans for exactly the four keys', () => {
		const r = resolveRealismOptions('sss');
		expect(Object.keys(r).sort()).toEqual([...REALISM_KEYS].sort());
		for (const k of REALISM_KEYS) expect(typeof r[k]).toBe('boolean');
	});

	describe('low-power rule', () => {
		it('turns the expensive features off by default', () => {
			expect(resolveRealismOptions(undefined, { lowPower: true })).toEqual({ ...ALL_ON, sss: false });
			expect(resolveRealismOptions({}, { lowPower: true }).sss).toBe(false);
		});

		it('keeps a feature the caller named explicitly', () => {
			expect(resolveRealismOptions('sss,eyes', { lowPower: true })).toEqual({ ...ALL_OFF, sss: true, eyes: true });
			expect(resolveRealismOptions({ sss: true }, { lowPower: true }).sss).toBe(true);
		});

		it('lets a feature module widen the low-power set', () => {
			const r = resolveRealismOptions(undefined, { lowPower: true, lowPowerOff: ['sss', 'hair'] });
			expect(r).toEqual({ ...ALL_ON, sss: false, hair: false });
		});

		it('does nothing when not low power', () => {
			expect(resolveRealismOptions(undefined, { lowPower: false })).toEqual(ALL_ON);
		});
	});
});
