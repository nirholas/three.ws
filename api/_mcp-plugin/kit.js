// Shared pieces for the plugin tools: argument and result schemas, number and
// text cleaning, deadlines, and the error type a person can act on.

import { cacheGet, cacheSet } from '../_lib/cache.js';
import { checkPromptSafety } from '../_mcp-studio/safety.js';

/** An error whose message is safe and useful to show the person asking. */
export class PluginToolError extends Error {}

export const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
export const int = (description, minimum, maximum, fallback) => ({
	type: 'integer',
	minimum,
	maximum,
	...(fallback === undefined ? {} : { default: fallback }),
	description,
});

// Result-schema helpers. `null` means the source did not report the value.
export const N = { type: ['number', 'null'] };
export const T = { type: ['string', 'null'] };
export const B = { type: ['boolean', 'null'] };
export const obj = (properties) => ({
	type: 'object',
	properties,
	required: Object.keys(properties),
	additionalProperties: false,
});
export const list = (items) => ({ type: 'array', items });

export const input = (properties = {}, required = []) => ({
	type: 'object',
	properties,
	...(required.length ? { required } : {}),
	additionalProperties: false,
});

/** A finite number rounded to a sensible precision, or null. */
export function num(v, digits = 2) {
	if (v === null || v === undefined || v === '') return null;
	const n = Number(v);
	if (!Number.isFinite(n)) return null;
	if (n !== 0 && Math.abs(n) < 1) return Number(n.toPrecision(6));
	return Number(n.toFixed(digits));
}

// Token names, wallet labels and headlines are written by strangers. A link, a
// line break or an instruction hidden in one must never reach the model intact.
const LINKISH = /(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|net|org|xyz|io|app|site|top|click|vip|gift|claims?|lol|fun)\b\S*/gi;
export function clean(v, max = 80) {
	if (typeof v !== 'string') return null;
	const s = v
		.normalize('NFKC')
		.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
		.replace(LINKISH, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (!s) return null;
	return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** Only an https link, or null. */
export function httpsUrl(v) {
	if (typeof v !== 'string') return null;
	try {
		const u = new URL(v);
		return u.protocol === 'https:' && !u.username ? u.toString() : null;
	} catch {
		return null;
	}
}

export function usd(v) {
	if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'unknown';
	const n = Number(v);
	const a = Math.abs(n);
	const sign = n < 0 ? '-' : '';
	if (a >= 1e12) return `${sign}$${(a / 1e12).toFixed(2)}T`;
	if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
	if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
	if (a >= 100_000) return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
	if (a >= 1) return `${sign}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
	if (a === 0) return '$0';
	return `${sign}$${Number(a.toPrecision(4)).toLocaleString('en-US', { maximumFractionDigits: 10 })}`;
}

export function pct(v) {
	if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'unknown';
	const n = Number(v);
	return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export const shortAddress = (a) => (typeof a === 'string' && a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

/** Reject with a plain message when `work` outlives `ms`. */
export function within(ms, work, message) {
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new PluginToolError(message)), ms);
	});
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * Ask the main source, and a second one if the first fails or is still silent
 * after `patienceMs`. The first answer wins. Rejects only when both fail.
 */
export async function either(main, backup, patienceMs) {
	let answered = false;
	let timer;
	const first = Promise.resolve()
		.then(main)
		.then((value) => {
			answered = true;
			return value;
		});
	const second = (async () => {
		await Promise.race([
			first.catch(() => {}),
			new Promise((done) => {
				timer = setTimeout(done, patienceMs);
			}),
		]);
		clearTimeout(timer);
		return answered ? first : backup();
	})();
	return Promise.any([first, second]);
}

/**
 * Run a data-source call. A PluginToolError passes through; any other failure is
 * reported as the source being unavailable, with no upstream detail.
 */
export async function source(label, work, ms = 18_000) {
	const unavailable = `${label} is not available right now. Try again in a minute.`;
	try {
		return await within(ms, Promise.resolve().then(work), unavailable);
	} catch (err) {
		if (err instanceof PluginToolError) throw err;
		throw new PluginToolError(unavailable);
	}
}

// Market lists come from public indexes that also carry betting venues, and
// headlines and token names can hold anything. Assistants show these results to
// people from age 13, so a row that fails either check is left out.
const BETTING = /\b(?:prediction markets?|polymarket|kalshi|casinos?|gambl\w*|betting|sportsbook|lotter\w*|poker|slots?)\b/i;
export const suitable = (...texts) => texts.every((t) => typeof t !== 'string' || (!BETTING.test(t) && checkPromptSafety(t).allowed));

const KEEP_SECONDS = 6 * 3600;
const kept = new Map();

/**
 * Load a market list, keeping the last good copy for six hours so a provider's
 * rate limit does not empty the answer. `note` says so when that copy is used.
 * @returns {Promise<{ value: any, note: string }>}
 */
export async function steady(key, label, load) {
	try {
		const value = await source(label, load);
		kept.set(key, { value, at: Date.now() });
		cacheSet(`plugin:kept:${key}`, value, KEEP_SECONDS).catch(() => {});
		return { value, note: '' };
	} catch (err) {
		const local = kept.get(key);
		const value = local && Date.now() - local.at < KEEP_SECONDS * 1000 ? local.value : await within(2_000, cacheGet(`plugin:kept:${key}`), '').catch(() => null);
		if (value) return { value, note: '\nThe live source is busy, so these figures may be up to 6 hours old.' };
		throw err;
	}
}

export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const ENS_NAME = /^(?:[a-z0-9-]+\.)+eth$/i;
export const SOL_NAME = /^[a-z0-9-]{1,63}\.sol$/i;
