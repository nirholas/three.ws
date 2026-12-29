// Keeps the operator's own settings out of what tools send back.
//
// RPC addresses often carry an API key in the path or the query, and libraries
// such as ethers put the full request address in their error messages. Every
// tool result and every thrown error passes through here before it reaches the
// client.

const RPC_NAME = /RPC/;
const SECRET_NAME = /(KEY|SECRET|TOKEN|PASSWORD)$/;
const MIN_SECRET_LENGTH = 12;
const HIDDEN = '[hidden]';

/** `[text, replacement]` pairs for everything the environment says to hide, longest first. */
function replacements(env) {
	const found = new Map();
	const secret = (text) => {
		if (text && text.length >= MIN_SECRET_LENGTH && !found.has(text)) found.set(text, HIDDEN);
	};
	for (const [name, value] of Object.entries(env)) {
		if (!value) continue;
		if (RPC_NAME.test(name)) {
			for (const part of value.split(',').map((s) => s.trim())) {
				if (!URL.canParse(part)) continue;
				const url = new URL(part);
				const bare = url.pathname === '/' && !url.search && !url.username && !url.password;
				if (bare) continue;
				found.set(part, url.origin);
				found.set(url.href, url.origin);
				for (const piece of [url.username, url.password, ...url.pathname.split('/'), ...url.searchParams.values()]) {
					secret(piece);
				}
			}
		} else if (SECRET_NAME.test(name)) {
			secret(value.trim());
		}
	}
	return [...found].sort((a, b) => b[0].length - a[0].length);
}

function walk(value, pairs) {
	if (typeof value === 'string') {
		return pairs.reduce((text, [from, to]) => text.replaceAll(from, to), value);
	}
	if (Array.isArray(value)) return value.map((v) => walk(v, pairs));
	if (value && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, pairs)]));
	}
	return value;
}

/** A copy of a JSON-like value with RPC addresses cut to their origin and secrets replaced. */
export function hideSecrets(value, env = process.env) {
	const pairs = replacements(env);
	return pairs.length ? walk(value, pairs) : value;
}

/** Wrap a tool handler so neither its result nor its error can carry a secret. */
export function withHiddenSecrets(handler) {
	return async (...args) => {
		try {
			return hideSecrets(await handler(...args));
		} catch (err) {
			const message = String(err?.message || err);
			const safe = hideSecrets(message);
			throw safe === message ? err : new Error(safe);
		}
	};
}
