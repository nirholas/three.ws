// Boundary helpers for the two self-hosted TRELLIS NIM demo endpoints,
// api/forge-nim.js (behind /forge-nim) and api/nim-forge.js. Nothing in the
// production Forge pipeline imports this, and this imports nothing from it:
// tests/api/nim-demo-isolation.test.js holds both directions.
//
// What lives here is the part of each response that a browser sees:
//   - whether the bytes a NIM returned are really a GLB,
//   - how long to wait when the NIM (or the network) says "not now",
//   - upstream text with the NIM's address and bearer scrubbed out,
//   - a plain-words reason for a connection failure that never echoes the raw
//     error, because Node's network errors carry the host, port and full URL.

import { parseRetryAfter } from './resilience.js';

// A glTF 2.0 binary starts with the ASCII magic "glTF" followed by a version
// and a total length (12 bytes in all). Anything shorter or different is not a
// model, whatever content type it arrived under.
export function isGlb(buf) {
	return Buffer.isBuffer(buf) && buf.length >= 12 && buf.toString('latin1', 0, 4) === 'glTF';
}

// Upstream statuses that mean "busy, come back later" rather than "broken".
export const NIM_BUSY_STATUSES = new Set([429, 503]);

export const DEFAULT_WAIT_SECONDS = 20;
const MIN_WAIT_SECONDS = 5;
const MAX_WAIT_SECONDS = 300;

// Seconds a visitor should wait before trying again, from an upstream
// Retry-After (delta-seconds or HTTP-date). Bounded so a NIM asking for an hour,
// or for zero, cannot freeze the page or invite a hammering loop.
export function retryAfterSeconds(header) {
	const ms = parseRetryAfter(header);
	if (ms == null) return DEFAULT_WAIT_SECONDS;
	return Math.min(MAX_WAIT_SECONDS, Math.max(MIN_WAIT_SECONDS, Math.ceil(ms / 1000)));
}

// "45 seconds", "3 minutes": the wait in words for a message.
export function formatWait(seconds) {
	const s = Math.max(1, Math.round(seconds));
	if (s < 90) return `${s} second${s === 1 ? '' : 's'}`;
	return `${Math.ceil(s / 60)} minutes`;
}

const MAX_DETAIL_CHARS = 300;

// Build a scrubber for one NIM. It removes the configured address in every form
// a message might carry it (full URL, origin, host with port, bare hostname and
// its first label) and the bearer, then any remaining URL, IPv4 literal or
// bearer-looking token, strips HTML, and bounds the length. The result is safe
// to hand to a browser as an upstream detail.
export function makeNimRedactor({ url = '', key = '' } = {}) {
	const needles = new Set();
	if (key) needles.add(key);
	if (url) needles.add(String(url).replace(/\/+$/, ''));
	try {
		const u = new URL(url);
		needles.add(u.origin);
		needles.add(u.host);
		needles.add(u.hostname);
		const label = u.hostname.split('.')[0];
		if (label.length >= 6 && label !== u.hostname) needles.add(label);
	} catch {
		// Not a URL: only the literal value above is scrubbed.
	}
	const ordered = [...needles].filter((n) => n.length >= 4).sort((a, b) => b.length - a.length);
	return function redact(text) {
		let out = String(text ?? '');
		for (const n of ordered) out = out.split(n).join('[redacted]');
		return out
			.replace(/<[^>]*>/g, ' ')
			.replace(/\bhttps?:\/\/[^\s"'<>]+/gi, '[url]')
			.replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '[address]')
			.replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
			.replace(/\bnvapi-[\w-]+/g, '[redacted]')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, MAX_DETAIL_CHARS);
	};
}

// Pull a short human detail out of an upstream error body: a JSON
// {detail|message|error} when there is one, else the text itself. Read once.
export async function upstreamDetail(res, redact) {
	const raw = await res.text().catch(() => '');
	if (!raw) return '';
	let detail = raw;
	try {
		const d = JSON.parse(raw);
		const picked = d?.detail ?? d?.message ?? d?.error ?? d;
		detail = typeof picked === 'string' ? picked : JSON.stringify(picked);
	} catch {
		// Plain text or HTML: used as is, then scrubbed.
	}
	return redact(detail);
}

export function isTimeout(err) {
	return err?.name === 'TimeoutError' || err?.name === 'AbortError';
}

// Network error codes worth naming, each mapped to a fixed phrase. The code is
// read from the error or its cause, or found in the message, but only the
// phrase below ever reaches a response.
const NETWORK_REASONS = {
	ECONNREFUSED: 'it refused the connection',
	ENOTFOUND: 'its host name did not resolve',
	EAI_AGAIN: 'its host name could not be looked up',
	ECONNRESET: 'it dropped the connection',
	ETIMEDOUT: 'the connection timed out',
	EHOSTUNREACH: 'its network is unreachable',
	ENETUNREACH: 'its network is unreachable',
	UND_ERR_CONNECT_TIMEOUT: 'the connection timed out',
	UND_ERR_SOCKET: 'it dropped the connection',
	CERT_HAS_EXPIRED: 'its TLS certificate has expired',
	DEPTH_ZERO_SELF_SIGNED_CERT: 'its TLS certificate is self-signed',
	SELF_SIGNED_CERT_IN_CHAIN: 'its TLS certificate is self-signed',
	UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'its TLS certificate could not be verified',
	ERR_TLS_CERT_ALTNAME_INVALID: 'its TLS certificate does not match its name',
};

export function unreachableReason(err) {
	const codes = [err?.cause?.code, err?.code, ...(String(err?.message || '').match(/\b[A-Z][A-Z_]{4,}\b/g) || [])];
	for (const c of codes) if (c && NETWORK_REASONS[c]) return NETWORK_REASONS[c];
	return 'the connection failed';
}

// The bare MIME type of a response, for a message. A NIM controls this header,
// so anything that is not a plain type/subtype is not echoed.
export function safeContentType(res) {
	const ct = (res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
	return /^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,60}$/.test(ct) ? ct : 'no content type';
}
