// Prices are quoted in the atomic units of whichever mint the seller picked, so
// the wording has to follow the mint: its name, its decimals, every digit.

import { describe, it, expect } from 'vitest';
import { formatTokenAmount, knownPriceQuote } from '../src/shared/token-price.js';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('formatTokenAmount', () => {
	it.each([
		['0', 6, '0.00'],
		['1', 6, '0.000001'],
		['2500000', 6, '2.50'],
		['1', 9, '0.000000001'],
		['7', 0, '7.00'],
		['12345678901234567890123', 9, '12345678901234.567890123'],
	])('%s at %i decimals reads %s', (atomics, decimals, text) => {
		expect(formatTokenAmount(atomics, decimals)).toBe(text);
	});
});

describe('knownPriceQuote', () => {
	it('describes a listed token', () => {
		expect(knownPriceQuote({ amount: 10000, currency_mint: USDC }).text).toBe('0.01 USDC');
	});

	it.each([
		['no price', undefined],
		['no mint', { amount: '10000' }],
		['no amount', { currency_mint: USDC }],
		['an amount that is not a whole number', { amount: '1.5', currency_mint: USDC }],
		['an unlisted mint', { amount: '1', currency_mint: 'constructor' }],
	])('returns null for %s', (_label, price) => {
		expect(knownPriceQuote(price)).toBeNull();
	});
});
