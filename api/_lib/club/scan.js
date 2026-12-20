// /club token scans: the data a dancer hands back with a paid routine.
//
// A scan is the club's second paid good beside the dance tip. The buyer names
// a Solana mint; the dancer takes the stage and, while she dances, reads the
// token back: market (price, 24 h move, cap, liquidity, volume) from the free
// Crypto Data API's snapshot composer, and safety (mint and freeze authority,
// holder concentration, metadata mutability) from its security composer. Both
// are the same readers /api/crypto/token and /api/crypto/token-security serve,
// so a scan never disagrees with the platform's own token pages.
//
// The report is stored on the tip row (club_tips.scan) and rides the tips feed
// and SSE stream, so every visitor in the room sees what she found, and
// /api/club/scans serves the recent reports back as a data feed.
//
// Token names and symbols are on-chain metadata written by whoever launched the
// coin: untrusted text. They are trimmed, stripped of control characters and
// length-capped here, and the page renders them as text, never markup.

import { composeTokenSnapshot } from '../crypto-token-snapshot.js';
import { composeTokenSecurity } from '../crypto-token-security.js';

// Base58, 32-44 chars: the shape of a Solana address. No 0, O, I or l.
export const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const NAME_MAX = 32;
const SYMBOL_MAX = 12;
const REASONS_MAX = 3;

const RISK_LEVELS = new Set(['low', 'medium', 'high', 'unknown']);

/**
 * Validate a raw `mint` query value. Throws a 400 the paid wrapper maps to a
 * clean error before any payment is asked for.
 * @param {unknown} raw
 * @returns {string}
 */
export function pickMint(raw) {
	const mint = String(raw ?? '').trim();
	if (MINT_RE.test(mint)) return mint;
	const err = new Error('mint must be a Solana token address (base58, 32-44 characters)');
	err.status = 400;
	err.code = 'invalid_mint';
	throw err;
}

/**
 * Untrusted metadata text to a short, single-line display string, or null.
 * @param {unknown} v
 * @param {number} max
 */
export function cleanLabel(v, max) {
	if (typeof v !== 'string') return null;
	// eslint-disable-next-line no-control-regex
	const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
	if (!s) return null;
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const num = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

function usd(n) {
	if (n == null) return null;
	const a = Math.abs(n);
	if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
	if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
	if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
	if (a >= 1) return `$${n.toFixed(2)}`;
	if (a === 0) return '$0';
	// Sub-dollar prices keep four significant digits ($0.0001234).
	return `$${n.toPrecision(4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')}`;
}

/**
 * The line she says while she dances: what the numbers say, in one breath.
 * Pure and deterministic: no model writes it, so it can never invent a fact the
 * report does not hold.
 * @param {ReturnType<typeof buildScanReport>} r
 */
export function scanLine(r) {
	const who = r.symbol ? `$${r.symbol}` : r.name || `${r.mint.slice(0, 4)}…${r.mint.slice(-4)}`;
	const parts = [];
	if (r.priceUsd != null) {
		let p = `${who} is at ${usd(r.priceUsd)}`;
		if (r.change24h != null) {
			const c = Math.round(r.change24h * 10) / 10;
			p += c === 0 ? ', flat today' : `, ${c > 0 ? 'up' : 'down'} ${Math.abs(c)}% today`;
		}
		parts.push(p);
	} else {
		parts.push(`${who} has no live price yet`);
	}
	if (r.marketCapUsd != null) parts.push(`${usd(r.marketCapUsd)} cap`);
	if (r.liquidityUsd != null) parts.push(`${usd(r.liquidityUsd)} liquidity`);
	const lead = parts.join(', ');
	const risk = {
		low: 'Authorities revoked, holders spread out. Low risk.',
		medium: 'Some caution flags. Medium risk.',
		high: 'A live rug lever is open. High risk.',
		unknown: 'Not enough on-chain data to call the risk.',
	}[r.risk];
	return `${lead}. ${risk}`;
}

/**
 * Fold the two composer results into the report stored on the tip row. Pure:
 * the network reads happen in scanToken().
 *
 * @param {string} mint
 * @param {{status:string, snapshot?:Record<string, any>, sources?:string[]}|null} snap
 * @param {{status:string, checks?:Record<string, any>, riskLevel?:string, reasons?:string[], sources?:string[]}|null} sec
 * @param {Date} [now]
 */
export function buildScanReport(mint, snap, sec, now = new Date()) {
	const s = snap?.status === 'ok' ? snap.snapshot || {} : {};
	const k = sec?.status === 'ok' ? sec.checks || {} : {};
	const risk = sec?.status === 'ok' && RISK_LEVELS.has(sec.riskLevel) ? sec.riskLevel : 'unknown';
	const sources = [...new Set([...(snap?.sources || []), ...(sec?.sources || [])])];
	const report = {
		mint,
		name: cleanLabel(s.name, NAME_MAX),
		symbol: cleanLabel(s.symbol, SYMBOL_MAX)?.replace(/^\$/, '') || null,
		priceUsd: num(s.priceUsd),
		change24h: num(s.change24h),
		marketCapUsd: num(s.marketCapUsd),
		liquidityUsd: num(s.liquidityUsd ?? k.liquidityUsd),
		volume24hUsd: num(s.volume24hUsd),
		risk,
		reasons: (sec?.status === 'ok' ? sec.reasons || [] : []).slice(0, REASONS_MAX).map((x) => String(x)),
		checks: {
			mintAuthorityRevoked: k.mintAuthorityRevoked ?? null,
			freezeAuthorityRevoked: k.freezeAuthorityRevoked ?? null,
			topHolderConcentrated: k.topHolderPctFlag ?? null,
			metadataMutable: k.metadataMutable ?? null,
		},
		sources,
		scannedAt: now.toISOString(),
	};
	report.line = scanLine(report);
	return report;
}

/**
 * Read a mint live and return the scan report. Throws before settlement when
 * nothing could be read, so a buyer is never charged for an empty scan: 503
 * when an upstream was down (retry later), 404 when every source answered and
 * none knows the address.
 *
 * @param {string} mint
 * @param {{ snapshot?: typeof composeTokenSnapshot, security?: typeof composeTokenSecurity, now?: Date }} [deps]
 */
export async function scanToken(mint, { snapshot = composeTokenSnapshot, security = composeTokenSecurity, now } = {}) {
	const [snapR, secR] = await Promise.allSettled([
		snapshot({ address: mint, chain: 'solana' }),
		security({ address: mint }),
	]);
	const snap = snapR.status === 'fulfilled' ? snapR.value : null;
	const sec = secR.status === 'fulfilled' ? secR.value : null;

	if (snap?.status !== 'ok' && sec?.status !== 'ok') {
		const down = !snap || !sec || snap.status === 'upstream_down' || sec.status === 'upstream_down';
		const err = new Error(
			down
				? 'token data is temporarily unavailable, so the scan was not charged. Try again in a minute.'
				: 'no token was found at that address on Solana, so the scan was not charged.',
		);
		err.status = down ? 503 : 404;
		err.code = down ? 'data_unavailable' : 'token_not_found';
		throw err;
	}
	return buildScanReport(mint, snap, sec, now);
}
