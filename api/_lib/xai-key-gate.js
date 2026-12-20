// The platform's xAI key, handed out only where the owner allows it.
//
// Owner rule, 2026-12-19: no account outside the three.ws team spends the
// platform's xAI key until every Grok feature has been tested internally,
// staging included, and an agent that adds an xAI env var by accident, on any
// server, must not turn anything on. A caller's own key (BYOK) is theirs and
// never passes through here.
//
// Two variables, never the same one for both jobs:
//   - XAI_INTERNAL_KEY: the team's internal test key. The only one the API
//     server reads.
//   - GROK_API_KEY (alias XAI_API_KEY): reserved for a key users may one day
//     spend. Grok is not open to users, so the API server ignores both names:
//     it strips them at boot and says so, and nothing turns on.
//
// How it holds:
//   - The API server calls holdPlatformXaiKey() at boot. Every xAI key name
//     leaves process.env, so code that reads process.env directly finds no
//     key and behaves as an install without one (closed by default).
//   - platformXaiKey() is the way to the key: env.GROK_API_KEY
//     (api/_lib/env.js) and platformSecret() both go through it.
//   - Inside an API request the server decides once whether the caller is an
//     admin making the request on this machine (xaiHostForRequest in
//     api/_lib/xai-access.js) and records it on the request context as
//     `xaiHost`. The key is visible only when that is true. Through
//     Cloudflare, a proxy or the network it never is, so a server users can
//     reach never spends it.
//   - Outside a request on the API server (timers, background work) it is
//     closed.
//   - Scripts the team runs on their own machine (no API server, no hold)
//     read XAI_INTERNAL_KEY, then the older names, as before.
//
// Kept free of imports beyond the request context so env.js can load it.

import { requestContext } from './request-context.js';

const INTERNAL_VAR = 'XAI_INTERNAL_KEY';
const PUBLIC_VARS = ['GROK_API_KEY', 'XAI_API_KEY'];
const KEY_VARS = [INTERNAL_VAR, ...PUBLIC_VARS];
const ANATOMY_VAR = 'ANATOMY_XAI_KEY';

let held = null;
let serverHeld = false;
let anatomyHeld = null;

/**
 * API server boot: move the internal key out of process.env into this
 * module, and drop the names reserved for a user-facing key unread. Returns
 * whether an internal key is held.
 */
export function holdPlatformXaiKey(source = process.env) {
	const key = source[INTERNAL_VAR] || '';
	const ignored = PUBLIC_VARS.filter((name) => source[name]);
	for (const name of KEY_VARS) delete source[name];
	anatomyHeld = source[ANATOMY_VAR] || null;
	delete source[ANATOMY_VAR];
	held = key || null;
	serverHeld = true;
	if (ignored.length) {
		console.warn(`[xai] ${ignored.join(' and ')} ${ignored.length > 1 ? 'are' : 'is'} set, and this server ignores ${ignored.length > 1 ? 'them' : 'it'}: the name is reserved for a key users may spend, and Grok is not open to users (owner rule 2026-12-19). Internal testing uses XAI_INTERNAL_KEY on the team's own machine.`);
	}
	return Boolean(held);
}

/** Put a held key back into process.env and leave server mode (tests). */
export function releasePlatformXaiKey(target = process.env) {
	if (held) target[INTERNAL_VAR] = held;
	if (anatomyHeld) target[ANATOMY_VAR] = anatomyHeld;
	held = null;
	anatomyHeld = null;
	serverHeld = false;
}

/**
 * The /anatomy tour's own xAI key (see the header), for any visitor, or
 * undefined when it is not set. Only api/_lib/anatomy/ may call this.
 */
export function anatomyXaiKey() {
	return (serverHeld ? anatomyHeld : process.env[ANATOMY_VAR]) || undefined;
}

function rawKey() {
	if (serverHeld) return held || undefined;
	return process.env[INTERNAL_VAR] || process.env.GROK_API_KEY || process.env.XAI_API_KEY || undefined;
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
	return serverHeld ? undefined : key;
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
