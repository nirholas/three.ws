// Hire Blink offers carry an input_schema written by the agent owner, and each
// string property may name a `pattern`. That pattern was compiled and run on
// the unauthenticated buyer input with no time bound, so an owner could set
// `^(a+)+$` and stall the API process with one ~40-character request.

import { describe, it, expect } from 'vitest';
import { testPatternBounded, MAX_PATTERN_LENGTH } from '../api/_lib/bounded-regex.js';
import { coerceOfferInput } from '../api/_lib/hire-blink.js';

const EVIL = '^(a+)+$';
const EVIL_INPUT = `${'a'.repeat(40)}!`;

describe('testPatternBounded', () => {
	it('answers true/false for ordinary patterns', () => {
		expect(testPatternBounded('^[a-z]{3}$', 'abc')).toBe(true);
		expect(testPatternBounded('^[a-z]{3}$', 'abcd')).toBe(false);
	});

	it('stops a catastrophic pattern quickly and reports it as unusable', () => {
		const t = performance.now();
		expect(testPatternBounded(EVIL, EVIL_INPUT)).toBe(null);
		expect(performance.now() - t).toBeLessThan(2000);
	});

	it('treats an invalid or oversized pattern as unusable', () => {
		expect(testPatternBounded('(', 'x')).toBe(null);
		expect(testPatternBounded('a'.repeat(MAX_PATTERN_LENGTH + 1), 'a')).toBe(null);
	});

	it('cannot be steered into the host realm through the pattern', () => {
		expect(testPatternBounded('^x$', 'x')).toBe(true);
		expect(globalThis.__re).toBeUndefined();
	});
});

describe('coerceOfferInput with an owner-supplied pattern', () => {
	const schema = (pattern) => ({ type: 'object', properties: { q: { type: 'string', pattern } } });

	it('refuses the input instead of hanging on a catastrophic pattern', () => {
		const t = performance.now();
		const out = coerceOfferInput(schema(EVIL), { in_q: EVIL_INPUT });
		expect(out.ok).toBe(false);
		expect(out.message).toMatch(/cannot be checked/);
		expect(performance.now() - t).toBeLessThan(2000);
	});

	it('still enforces an ordinary pattern', () => {
		expect(coerceOfferInput(schema('^[0-9]{4}$'), { in_q: '2026' }).ok).toBe(true);
		expect(coerceOfferInput(schema('^[0-9]{4}$'), { in_q: 'abcd' }).ok).toBe(false);
	});
});
