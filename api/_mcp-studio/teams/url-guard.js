// The SSRF guard every URL a tool receives goes through before anything
// fetches it: photo and sketch URLs, model URLs, reference video URLs.
//
// A tool argument is written by whoever talks to the bot, so it is hostile by
// default. This layer refuses, before any network call of ours:
//   - anything but https (no http, file:, data:, gopher:, ftp:);
//   - credentials in the URL (user:pass@host), which would also leak into logs;
//   - addresses written as a bare IP, and hostnames that are not public names
//     (localhost, single-label names, .local/.internal/.lan and friends);
//   - hosts whose DNS answers point into a private, loopback, link-local,
//     CGNAT, metadata or multicast range (../../_lib/ssrf-guard.js);
//   - URLs longer than MAX_URL_LENGTH.
// The fetches downstream (render-cpu's fetchModel, the forge's image import,
// /api/print/prepare) pin the socket to the address checked here and re-check
// every redirect, so a DNS answer that changes after this check cannot reach an
// internal host either.

import { assertSafePublicUrl, SsrfBlockedError } from '../../_lib/ssrf-guard.js';
import { MAX_URL_LENGTH } from './config.js';

const NON_PUBLIC_SUFFIX = /\.(local|localhost|internal|intranet|lan|home|corp|private|test|invalid|example)$/i;
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

export class UrlRejected extends Error {
	constructor(field, why) {
		super(`${field} was refused: ${why}`);
		this.name = 'UrlRejected';
		this.field = field;
		this.why = why;
	}
}

/** The synchronous half: shape checks with no network. Returns the parsed URL. */
export function checkUrlShape(raw, field = 'url') {
	const text = typeof raw === 'string' ? raw.trim() : '';
	if (!text) throw new UrlRejected(field, 'it is empty');
	if (text.length > MAX_URL_LENGTH) throw new UrlRejected(field, `it is longer than ${MAX_URL_LENGTH} characters`);
	let url;
	try {
		url = new URL(text);
	} catch {
		throw new UrlRejected(field, 'it is not a valid URL');
	}
	if (url.protocol !== 'https:') throw new UrlRejected(field, 'only https:// links are accepted');
	if (url.username || url.password) throw new UrlRejected(field, 'links with a user name or password in them are not accepted');
	const host = url.hostname.toLowerCase();
	if (!host || host === 'localhost' || !host.includes('.') || NON_PUBLIC_SUFFIX.test(host)) {
		throw new UrlRejected(field, 'the host is not a public internet address');
	}
	if (IP_LITERAL.test(host)) throw new UrlRejected(field, 'links to a bare IP address are not accepted; use a public host name');
	if (url.port && url.port !== '443') throw new UrlRejected(field, 'only the standard https port is accepted');
	return url;
}

/** Shape checks, then DNS: every answer must be a public address. */
export async function guardUrl(raw, field = 'url') {
	const url = checkUrlShape(raw, field);
	try {
		await assertSafePublicUrl(url.toString());
	} catch (err) {
		if (err instanceof SsrfBlockedError) throw new UrlRejected(field, 'the host does not resolve to a public internet address');
		throw err;
	}
	return url.toString();
}

/** Guard a list, returning the normalized URLs in order. */
export async function guardUrls(list, field) {
	const out = [];
	for (let i = 0; i < list.length; i += 1) out.push(await guardUrl(list[i], `${field}[${i}]`));
	return out;
}
