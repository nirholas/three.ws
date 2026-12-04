// Property suites (fast-check) for pure normalizers and matchers:
// derivative slugs, canonical bone names, vanity base58 probability model.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
	contractSlug,
	symbolFromSlug,
	derivativePath,
	SYMBOL_RE,
	SYMBOL_SLUG_RE,
} from '../api/_lib/derivative-slug.js';
import { canonicalizeBoneName, CANONICAL_BONES } from '../src/glb-canonicalize.js';
import {
	BASE58_ALPHABET,
	prefixProbability,
	suffixProbability,
	patternProbability,
	caseVariants,
} from '../src/solana/vanity/base58-distribution.js';

const NUM_RUNS = 300;
const symbolArb = fc.stringMatching(/^[A-Za-z0-9._:/-]{1,48}$/);

describe('derivative slug properties', () => {
	it('symbol -> slug -> symbol round-trips for every accepted symbol without "~"', () => {
		fc.assert(
			fc.property(symbolArb, (sym) => {
				const slug = contractSlug(sym);
				expect(slug).not.toBeNull();
				expect(SYMBOL_SLUG_RE.test(slug)).toBe(true);
				expect(slug.includes('/')).toBe(false);
				expect(symbolFromSlug(slug)).toBe(sym);
			}),
			{ numRuns: NUM_RUNS },
		);
	});

	it('never throws on arbitrary input and only emits path-safe slugs', () => {
		fc.assert(
			fc.property(fc.jsonValue(), (v) => {
				const s = contractSlug(v);
				if (s !== null) expect(SYMBOL_SLUG_RE.test(s)).toBe(true);
				const sym = symbolFromSlug(v);
				if (sym !== null) expect(SYMBOL_RE.test(sym)).toBe(true);
				const p = derivativePath(v, v);
				if (p !== null) expect(p).toMatch(/^\/derivative\/[a-z0-9_-]+\/[A-Za-z0-9._:~-]+$/);
			}),
			{ numRuns: NUM_RUNS },
		);
	});

	it('symbolFromSlug is idempotent through contractSlug', () => {
		fc.assert(
			fc.property(fc.string({ maxLength: 60 }), (raw) => {
				const sym = symbolFromSlug(raw);
				if (sym === null) return;
				const again = contractSlug(sym);
				if (again !== null) expect(symbolFromSlug(again)).toBe(sym);
			}),
			{ numRuns: NUM_RUNS },
		);
	});
});

describe('derivative slug regression', () => {
	it('shrunk counterexample: an object whose toString is not callable yields null, not a throw', () => {
		const hostile = { toString: '' };
		expect(contractSlug(hostile)).toBeNull();
		expect(symbolFromSlug(hostile)).toBeNull();
		expect(derivativePath(hostile, 'ETH/USDT')).toBeNull();
		expect(derivativePath('binance', hostile)).toBeNull();
	});
});

describe('canonicalizeBoneName properties', () => {
	it('never throws and returns null or a canonical bone', () => {
		const set = new Set(CANONICAL_BONES);
		fc.assert(
			fc.property(fc.oneof(fc.string(), fc.anything()), (n) => {
				const r = canonicalizeBoneName(n);
				expect(r === null || set.has(r)).toBe(true);
			}),
			{ numRuns: 500 },
		);
	});

	it('is idempotent on canonical names and survives de-dup suffixes and namespaces', () => {
		fc.assert(
			fc.property(
				fc.constantFrom(...CANONICAL_BONES),
				fc.integer({ min: 0, max: 999 }),
				(bone, n) => {
					expect(canonicalizeBoneName(bone)).toBe(bone);
					expect(canonicalizeBoneName(`${bone}_${String(n).padStart(2, '0')}`)).toBe(bone);
					expect(canonicalizeBoneName(`mixamorig:${bone}`)).toBe(bone);
					expect(canonicalizeBoneName(`Character1:${bone}`)).toBe(bone);
				},
			),
			{ numRuns: NUM_RUNS },
		);
	});
});

describe('vanity base58 probability properties', () => {
	const b58 = fc.stringMatching(/^[1-9A-HJ-NP-Za-km-z]{1,4}$/);
	it('probabilities lie in [0,1] and ignoreCase never lowers them', () => {
		fc.assert(
			fc.property(b58, (p) => {
				for (const fn of [prefixProbability, suffixProbability]) {
					const exact = fn(p, false);
					const ci = fn(p, true);
					expect(exact).toBeGreaterThanOrEqual(0);
					expect(exact).toBeLessThanOrEqual(1);
					expect(ci).toBeGreaterThanOrEqual(exact - 1e-15);
					expect(ci).toBeLessThanOrEqual(1);
				}
			}),
			{ numRuns: 200 },
		);
	});

	it('extending a prefix never raises probability; caseVariants are distinct and case-equal', () => {
		fc.assert(
			fc.property(b58, fc.constantFrom(...BASE58_ALPHABET), (p, c) => {
				expect(prefixProbability(p + c)).toBeLessThanOrEqual(prefixProbability(p) + 1e-15);
				const vs = caseVariants(p);
				expect(new Set(vs).size).toBe(vs.length);
				for (const v of vs) expect(v.toLowerCase()).toBe(p.toLowerCase());
			}),
			{ numRuns: 200 },
		);
	});

	it('pattern probability is the product of prefix and suffix probability', () => {
		fc.assert(
			fc.property(b58, b58, fc.boolean(), (pre, suf, ic) => {
				const joint = patternProbability({ prefix: pre, suffix: suf, ignoreCase: ic });
				const prod = prefixProbability(pre, ic) * suffixProbability(suf, ic);
				expect(Math.abs(joint - prod)).toBeLessThanOrEqual(prod * 1e-9 + 1e-300);
			}),
			{ numRuns: 200 },
		);
	});
});
