import { describe, it, expect } from 'vitest';
import { describeAccepts } from '../src/product-shots/pay-text.js';

const SOL = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

describe('describeAccepts', () => {
	it('names each option in its own asset, never USDC for a $THREE option', () => {
		const text = describeAccepts([
			{ network: SOL, amount: '80000', extra: { name: 'USDC', decimals: 6 } },
			{ network: SOL, amount: '10000000', extra: { name: 'THREE', decimals: 6 } },
		]);
		expect(text).toBe('0.08 USDC on Solana or 10 THREE on Solana');
	});

	it('uses the v1 maxAmountRequired field and a base network', () => {
		expect(describeAccepts([{ network: 'eip155:8453', maxAmountRequired: '80000', extra: { name: 'USDC', decimals: 6 } }])).toBe('0.08 USDC on Base');
	});

	it('falls back to an empty string when nothing is offered', () => {
		expect(describeAccepts([])).toBe('');
		expect(describeAccepts(undefined)).toBe('');
	});
});
