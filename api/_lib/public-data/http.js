// Shared plumbing for the keyless public-data tools (api/_lib/public-data).
//
// Every source in this family is a free public API that needs no key, which
// means the only budget it has is the rate limit attached to our egress
// address. So every call goes through one place that:
//   - identifies us honestly (several of these APIs ask for a contact in the
//     User-Agent and throttle anonymous clients that omit it),
//   - bounds, retries and circuit-breaks through fetchUpstream,
//   - caches the parsed answer for a few minutes, with a last-good copy served
//     when the upstream is failing,
//   - tells "the upstream said no such thing" apart from "the upstream is
//     down", because the first is an answer and the second is an outage.

import { fetchUpstream } from '../upstream-fetch.js';
import { createCache, cached } from '../mem-cache.js';

export const CONTACT = (process.env.PUBLIC_DATA_CONTACT_EMAIL || 'support@three.ws').trim();
export const USER_AGENT = `three.ws agent tools (https://three.ws; ${CONTACT})`;

const TTL_MS = 5 * 60_000;
const newCache = () => createCache({ max: 1_000, ttlMs: TTL_MS });
let cache = newCache();

// Statuses that mean "your question has no answer here", not "try again".
const MISS_STATUSES = new Set([400, 404, 410, 422]);

/** Bad arguments from the caller. The message is written for the model to read. */
export class PublicDataInputError extends Error {
	constructor(message) {
		super(message);
		this.name = 'PublicDataInputError';
	}
}

/** Trimmed string argument, capped. Empty string when the value is not a string. */
export function text(value, max = 200) {
	return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Integer argument clamped to [min, max], or `fallback` when absent or not a number. */
export function int(value, fallback, min, max) {
	const n = Number.parseInt(value, 10);
	if (!Number.isFinite(n)) return fallback;
	return Math.min(max, Math.max(min, n));
}

/** Collapse whitespace and cap length, for long upstream prose. */
export function clip(value, max = 400) {
	const s = String(value ?? '').replace(/\s+/g, ' ').trim();
	return s.length > max ? `${s.slice(0, max - 3).trimEnd()}...` : s;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Decode the handful of HTML entities these APIs put in titles, and drop tags. */
export function plain(value) {
	return String(value ?? '')
		.replace(/<[^>]+>/g, '')
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)))
		.replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/**
 * GET (or POST, when `body` is given) a JSON endpoint.
 *
 * Resolves `{ status, data }`. A miss status (400, 404, 410, 422) resolves with
 * whatever JSON body came back, so the caller can report "not found" as a
 * result. Rate limits, 5xx and network failures reject, after retries.
 *
 * @param {string} url
 * @param {{ name: string, headers?: Record<string, string>, body?: unknown, timeoutMs?: number, attempts?: number }} opts
 * @returns {Promise<{ status: number, data: any }>}
 */
export function getJson(url, opts) {
	const { name, headers = {}, body, timeoutMs = 8_000, attempts = 2 } = opts;
	const payload = body === undefined ? undefined : JSON.stringify(body);
	const key = `${payload ? 'POST' : 'GET'} ${url} ${payload || ''}`;
	return cached(cache, key, async () => {
		const res = await fetchUpstream(
			url,
			{
				method: payload ? 'POST' : 'GET',
				headers: {
					accept: 'application/json',
					'user-agent': USER_AGENT,
					...(payload ? { 'content-type': 'application/json' } : {}),
					...headers,
				},
				...(payload ? { body: payload } : {}),
			},
			{ name, timeoutMs, attempts, okWhen: (r) => r.ok || MISS_STATUSES.has(r.status) },
		);
		let data = null;
		try {
			data = await res.json();
		} catch {
			// A miss with an HTML or empty body is still a miss. A 2xx that is not
			// JSON is an upstream fault and must not be cached as an answer.
			if (res.ok) throw new Error(`${name}: response was not JSON`);
		}
		return { status: res.status, data };
	});
}

/**
 * Test hook: forget every cached answer. The cache is replaced, not emptied,
 * because the last-good tier belongs to the cache object and would otherwise
 * keep answering for a source the test has just taken down.
 */
export function clearPublicDataCache() {
	cache = newCache();
}
