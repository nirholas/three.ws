// The platform's xAI key, handed out only where the owner allows it.
//
// Owner rule, 2026-12-19: no account outside the three.ws team spends the
// platform's xAI key (GROK_API_KEY, alias XAI_API_KEY) until every Grok
// feature has been tested internally, staging included. A caller's own key
// (BYOK) is theirs and never passes through here.
//
// How it holds:
//   - The API server calls holdPlatformXaiKey() at boot. The key leaves
//     process.env, so code that reads process.env directly finds no key and
//     behaves as an install without one (closed by default).
//   - platformXaiKey() is the way to the key: env.GROK_API_KEY
//     (api/_lib/env.js) and platformSecret() both go through it.
//   - Inside an API request the server decides once whether the caller is
//     internal (xaiHostForRequest in api/_lib/xai-access.js) and records it
//     on the request context as `xaiHost`. The key is visible only when that
//     is true. A cron request is a request too: it is closed unless an admin
//     made it.
//   - Outside a request (scripts the team runs, in-process timers, tests)
//     the key reads as before.
//
// Kept free of imports beyond the request context so env.js can load it.

import { requestContext } from './request-context.js';

const KEY_VARS = ['GROK_API_KEY', 'XAI_API_KEY'];

let held = null;

/** Move the platform key out of process.env into this module. Returns whether one was set. */
export function holdPlatformXaiKey(source = process.env) {
	const key = source.GROK_API_KEY || source.XAI_API_KEY || '';
	for (const name of KEY_VARS) delete source[name];
	held = key || null;
	return Boolean(held);
}

/** Put a held key back into process.env (tests). */
export function releasePlatformXaiKey(target = process.env) {
	if (held) target.GROK_API_KEY = held;
	held = null;
}

function rawKey() {
	return held || process.env.GROK_API_KEY || process.env.XAI_API_KEY || undefined;
}

/** True when the service has a platform key at all, whoever is asking. */
export function platformXaiKeyConfigured() {
	return Boolean(rawKey());
}

/** The platform key for the code running now, or undefined where it is not allowed. */
export function platformXaiKey() {
	const key = rawKey();
	if (!key) return undefined;
	const ctx = requestContext();
	if (ctx && Object.hasOwn(ctx, 'xaiHost')) return ctx.xaiHost === true ? key : undefined;
	return key;
}

/**
 * process.env[name], except that the platform xAI key names go through the
 * gate. For code that looks a platform key up by its env var name.
 */
export function platformSecret(name) {
	if (!name) return undefined;
	if (KEY_VARS.includes(name)) return platformXaiKey();
	return process.env[name];
}
