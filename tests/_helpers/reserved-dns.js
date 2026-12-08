// A DNS boundary for handler tests whose fixtures use reserved hostnames
// (cdn.example, cdn.test, hf.example, cdn.example.com).
//
// The SSRF guards in api/_lib/ssrf-guard.js and api/_lib/ssrf.js resolve every
// caller-supplied host. Without this stub those lookups went to the machine's
// real resolver, and the result decided the test: findUnsafeUrl lets a name
// through only on NXDOMAIN, so on a machine without DNS (getaddrinfo EAI_AGAIN)
// 140 Forge handler tests failed for a reason that had nothing to do with Forge.
//
// The answers follow the RFCs a real resolver follows:
//   - names under .test, .example and .invalid (RFC 2606, RFC 6761) and the
//     documentation domains example.com, example.net and example.org are
//     answered NXDOMAIN (ENOTFOUND), so they point at nothing;
//   - names under .localhost and "localhost" itself resolve to loopback;
//   - an IP literal answers with itself, as getaddrinfo does without a query.
// Any other name throws, so a fixture that names a real host fails loudly
// instead of quietly resolving it.
//
// Use it by mocking both module ids in the test file: 'node:dns' with a factory
// that returns dnsModule(the original module), and 'node:dns/promises' with one
// that returns dnsPromisesModule(the original). tests/api/forge-fallback.test.js
// shows the two lines.

import net from 'node:net';

const NXDOMAIN_SUFFIXES = ['.test', '.example', '.invalid', '.example.com', '.example.net', '.example.org'];
const NXDOMAIN_NAMES = new Set(['test', 'example', 'invalid', 'example.com', 'example.net', 'example.org']);

function dnsError(code, host) {
	return Object.assign(new Error(`getaddrinfo ${code} ${host}`), { code, errno: code, syscall: 'getaddrinfo', hostname: host });
}

/**
 * Resolve `host` the way a resolver answers reserved names. Returns the address
 * records, or throws a getaddrinfo-shaped error.
 * @param {string} host
 * @returns {{ address: string, family: number }[]}
 */
export function answerFor(host) {
	const name = String(host || '').toLowerCase().replace(/\.$/, '');
	const family = net.isIP(name);
	if (family) return [{ address: name, family }];
	if (name === 'localhost' || name.endsWith('.localhost')) {
		return [
			{ address: '127.0.0.1', family: 4 },
			{ address: '::1', family: 6 },
		];
	}
	if (NXDOMAIN_NAMES.has(name) || NXDOMAIN_SUFFIXES.some((s) => name.endsWith(s))) throw dnsError('ENOTFOUND', name);
	throw new Error(
		`reserved-dns: a test tried to resolve the real host "${host}". Use a reserved name (*.example, *.test) or stub the lookup.`,
	);
}

/** node:dns/promises `lookup`, honoring `all` and `family`. */
export async function lookup(host, options) {
	const opts = typeof options === 'number' ? { family: options } : options || {};
	let records = answerFor(host);
	if (opts.family === 4 || opts.family === 6) records = records.filter((r) => r.family === opts.family);
	if (!records.length) throw dnsError('ENOTFOUND', host);
	return opts.all ? records : records[0];
}

/** Callback-style node:dns `lookup`. */
export function lookupCallback(host, options, callback) {
	const cb = typeof options === 'function' ? options : callback;
	const opts = typeof options === 'function' ? {} : options;
	lookup(host, opts).then(
		(res) => (Array.isArray(res) ? cb(null, res) : cb(null, res.address, res.family)),
		(err) => cb(err),
	);
}

/** The mocked `node:dns/promises` module. */
export function dnsPromisesModule(actual) {
	const promises = { ...(actual.default || actual), lookup };
	return { ...actual, lookup, default: promises };
}

/** The mocked `node:dns` module, with its `promises` namespace stubbed too. */
export function dnsModule(actual) {
	const real = actual.default || actual;
	const promises = dnsPromisesModule(real.promises || actual.promises).default;
	const mod = { ...real, lookup: lookupCallback, promises };
	return { ...actual, ...mod, default: mod };
}
