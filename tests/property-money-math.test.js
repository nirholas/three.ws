// Property suites (fast-check) for USDC 6-decimal and lamport conversions.
// Oracle: an integer count of atomic units k, rendered as the decimal k/1e6,
// must convert back to exactly k.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { usdcToAtomics as vaultUsdcToAtomics } from '../api/_lib/vault-accounting.js';
import { usdcToAtomics as paidUsdcToAtomics } from '../api/_lib/agent-paid-services.js';
import { usdcToAtomicString } from '../api/_lib/pump-pricing.js';
import { formatUnits, sumUnits } from '../api/_lib/recurring.js';
import { solToLamports } from '../api/_lib/sniper-control.js';

const RUNS = 500;
// Up to $1,000,000 in atomic units: well inside double precision for k/1e6.
const atomicArb = fc.integer({ min: 1, max: 1_000_000_000_000 });

describe('USDC conversion properties', () => {
	it('agent-paid-services: k/1e6 USDC converts to exactly k atomics', () => {
		fc.assert(
			fc.property(atomicArb, (k) => {
				expect(paidUsdcToAtomics(k / 1e6)).toBe(String(k));
			}),
			{ numRuns: RUNS },
		);
	});

	it('pump-pricing: k/1e6 USDC converts to exactly k atomics', () => {
		fc.assert(
			fc.property(atomicArb, (k) => {
				expect(usdcToAtomicString(k / 1e6)).toBe(String(k));
			}),
			{ numRuns: RUNS },
		);
	});

	it('vault-accounting: k/1e6 USDC converts to exactly k atomics (never under-credits)', () => {
		fc.assert(
			fc.property(atomicArb, (k) => {
				expect(vaultUsdcToAtomics(k / 1e6)).toBe(BigInt(k));
			}),
			{ numRuns: RUNS },
		);
	});

	it('vault-accounting: non-positive and non-finite input is 0n and never throws', () => {
		fc.assert(
			fc.property(fc.oneof(fc.double({ max: 0 }), fc.constantFrom(NaN, Infinity, -Infinity, null, undefined, 'x')), (v) => {
				expect(vaultUsdcToAtomics(v)).toBe(0n);
			}),
			{ numRuns: 100 },
		);
	});
});

describe('formatUnits / sumUnits properties', () => {
	const bigArb = fc.bigInt({ min: 0n, max: 10n ** 24n });
	it('formatUnits is the exact inverse of decimal parsing', () => {
		fc.assert(
			fc.property(bigArb, fc.integer({ min: 0, max: 18 }), (n, d) => {
				const s = formatUnits(n.toString(), d);
				expect(s).toMatch(/^\d+(\.\d*[1-9])?$/);
				const [w, f = ''] = s.split('.');
				expect(BigInt(w + f.padEnd(d, '0'))).toBe(n);
			}),
			{ numRuns: RUNS },
		);
	});

	it('sumUnits is exact, order-independent, and ignores junk entries', () => {
		fc.assert(
			fc.property(fc.array(bigArb, { maxLength: 12 }), (xs) => {
				const strs = xs.map(String);
				const expected = xs.reduce((a, b) => a + b, 0n).toString();
				expect(sumUnits(strs)).toBe(expected);
				expect(sumUnits([...strs].reverse())).toBe(expected);
				expect(sumUnits([...strs, 'abc', '-5', null, '1.5'])).toBe(expected);
			}),
			{ numRuns: RUNS },
		);
	});
});

describe('solToLamports properties', () => {
	it('k lamports expressed as k/1e9 SOL round-trips exactly', () => {
		fc.assert(
			fc.property(fc.integer({ min: 1, max: 1_000_000_000_000_000 }), (k) => {
				// restrict to values a double represents to 9 places: k/1e9 up to ~9e6 SOL
				fc.pre(k <= 9_000_000_000_000_000 / 1000);
				expect(solToLamports(k / 1e9)).toBe(String(k));
			}),
			{ numRuns: RUNS },
		);
	});

	it('is null for non-positive/non-finite and never throws', () => {
		fc.assert(
			fc.property(fc.oneof(fc.double({ max: 0 }), fc.constantFrom(NaN, Infinity, null, undefined, 'x')), (v) => {
				expect(solToLamports(v)).toBeNull();
			}),
			{ numRuns: 100 },
		);
	});
});
