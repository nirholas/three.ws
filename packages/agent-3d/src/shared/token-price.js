// What a price in atomic units of a mint reads as: the token's own name, and the
// amount scaled by the token's own decimals.
//
// A seller picks the mint a skill is priced in, so neither can be assumed. The
// common mints are listed here; any other mint is named by its shortened address
// and its decimals are read from the chain.

import { formatUsdcEq, formatSolEq } from './usd-price.js';
import { resolveMintInfo } from './spl-token-program.js';

const KNOWN_TOKENS = {
	EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: 'USDC', decimals: 6 },
	'4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU': { symbol: 'USDC', decimals: 6 }, // devnet
	So11111111111111111111111111111111111111112: { symbol: 'SOL', decimals: 9 },
	FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump: { symbol: 'THREE', decimals: 6 },
};

/** Exact to the atomic unit, with at least two decimals: "0.0015", "25000.00". */
export function formatTokenAmount(atomics, decimals) {
	const digits = BigInt(atomics).toString().padStart(decimals + 1, '0');
	const whole = digits.slice(0, digits.length - decimals);
	const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '');
	return `${whole}.${fraction.padEnd(2, '0')}`;
}

function quote(price, { symbol, decimals }) {
	const amount = String(price.amount);
	return {
		amount,
		currency_mint: price.currency_mint,
		symbol,
		decimals,
		text: `${formatTokenAmount(amount, decimals)} ${symbol}`,
	};
}

/**
 * Describe a price in one of the listed tokens.
 * @param {{ amount: string|number, currency_mint: string }} [price]
 * @returns {{ amount: string, currency_mint: string, symbol: string, decimals: number, text: string }|null}
 *   null when the price is incomplete or its token is not listed
 */
export function knownPriceQuote(price) {
	if (!/^\d+$/.test(String(price?.amount ?? ''))) return null;
	if (!Object.hasOwn(KNOWN_TOKENS, price.currency_mint || '')) return null;
	return quote(price, KNOWN_TOKENS[price.currency_mint]);
}

/**
 * Describe a price in any token, reading an unlisted mint's decimals on chain.
 * @param {{ amount: string|number, currency_mint: string }} [price]
 * @param {() => Promise<{ connection: object, web3: object, spl: object }>} openChain
 * @returns {Promise<ReturnType<typeof knownPriceQuote>>} null when the price is
 *   incomplete or its mint cannot be read
 */
export async function priceQuote(price, openChain) {
	const known = knownPriceQuote(price);
	if (known) return known;
	if (!/^\d+$/.test(String(price?.amount ?? '')) || !price.currency_mint) return null;
	const mint = String(price.currency_mint);
	try {
		const { connection, web3, spl } = await openChain();
		const { decimals } = await resolveMintInfo(connection, new web3.PublicKey(mint), spl);
		return quote(price, { symbol: `${mint.slice(0, 4)}…${mint.slice(-4)}`, decimals });
	} catch {
		return null;
	}
}

/** "≈ $X" for a quote in a token with a known dollar rate, otherwise ''. */
export async function quoteUsdEq({ amount, symbol, decimals }) {
	const human = Number(amount) / 10 ** decimals;
	if (symbol === 'USDC') return formatUsdcEq(human);
	if (symbol === 'SOL') return formatSolEq(human);
	return '';
}
