// Who may spend the platform's internal xAI key (env XAI_INTERNAL_KEY, see
// api/_lib/xai-key-gate.js for why it is not GROK_API_KEY).
//
// Owner rule, 2026-12-19: no account outside the team runs on the platform
// key until every Grok feature has been tested internally, staging included.
// Internal means a platform admin as api/_lib/admin.js defines it (is_admin,
// or a primary or linked wallet on the admin list). A caller's own xAI key
// (BYOK) is theirs to spend and is not gated here.
//
// Two layers: xaiKeyFor(userId) and hostXaiAllowed(userId) for a feature that
// knows its caller, and xaiHostForRequest(req), which server/index.mjs runs
// once per API request (while the internal key is set) to open or close
// api/_lib/xai-key-gate.js for everything under that request, so a lane that
// forgets the per-feature check still cannot reach the key for an outsider.
// That request check also needs the request to be made on this machine: an
// admin reaching a server through Cloudflare, a proxy or the network does not
// open the key, so it is spent only on the team's own machine.

import { createHash } from 'node:crypto';
import { sql } from './db.js';
import { env } from './env.js';
import { isAdminUser } from './admin.js';
import { loadOwnerGrokKey } from './agent-grok-key.js';
import { getSessionUser, authenticateBearer, extractBearer } from './auth.js';

/**
 * True when this account may run a call on the platform's xAI key.
 * @param {string|null|undefined} userId
 * @returns {Promise<boolean>}
 */
export async function hostXaiAllowed(userId) {
	if (!userId) return false;
	const [user] = await sql`select id, wallet_address, is_admin from users where id = ${userId} and deleted_at is null`;
	return isAdminUser(user || null);
}

/**
 * Which xAI key may serve this caller, in order: their own saved key (BYOK,
 * theirs to spend), then the platform key for internal accounts, otherwise
 * none. A lookup that fails answers none: it never falls through to the
 * platform key.
 * @param {string|null|undefined} userId
 * @param {{ platformConfigured?: boolean }} [opts] whether the platform key is set
 * @returns {Promise<{ source: 'byok', apiKey: string } | { source: 'platform' } | null>}
 */
export async function xaiKeyFor(userId, { platformConfigured = Boolean(env.GROK_API_KEY) } = {}) {
	if (!userId) return null;
	try {
		const own = await loadOwnerGrokKey(userId);
		if (own) return { source: 'byok', apiKey: own };
		if (platformConfigured && (await hostXaiAllowed(userId))) return { source: 'platform' };
	} catch (err) {
		console.warn('[xai-access] could not decide the xAI key for a caller:', err?.message || err);
	}
	return null;
}

/** Options for the xai-image calls from a grant: the caller's key when it is theirs. */
export const xaiCallKey = (grant) => (grant?.source === 'byok' ? { apiKey: grant.apiKey } : {});

// One decision per credential for a minute, so a page's burst of API calls
// costs one lookup. Bounded: the oldest entry goes first.
const DECISION_MS = 60_000;
const DECISION_MAX = 2_000;
const decisions = new Map();

function credentialOf(req) {
	const h = req?.headers || {};
	const raw = `${h.authorization || ''}\n${h.cookie || ''}`;
	return raw.trim() ? createHash('sha256').update(raw).digest('hex') : null;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const isLoopback = (addr) => LOOPBACK.has(String(addr || '').trim());

/**
 * True when the request was made on this machine: the connection comes from
 * loopback, every forwarded hop (a local Vite proxy adds one) is loopback,
 * and Cloudflare did not carry it. PURE.
 * @param {import('http').IncomingMessage} req
 */
export function requestFromThisMachine(req) {
	const h = req?.headers || {};
	if (!isLoopback(req?.socket?.remoteAddress)) return false;
	if (h['cf-connecting-ip'] || h['cf-ray'] || h['true-client-ip']) return false;
	const hops = [h['x-forwarded-for'], h['x-real-ip']].filter(Boolean).join(',');
	return hops ? hops.split(',').every(isLoopback) : true;
}

/** Forget every cached decision (tests, and after an admin change in-process). */
export function _resetXaiHostDecisions() {
	decisions.clear();
}

/**
 * Whether the caller of this request is internal, from its session cookie or
 * its bearer (OAuth token or API key), and made the request on this machine.
 * Signed out or remote answers false without a lookup; any lookup failure
 * answers false (closed).
 * @param {import('http').IncomingMessage} req
 * @returns {Promise<boolean>}
 */
export async function xaiHostForRequest(req, { now = Date.now(), sessionUser = getSessionUser, bearerUser = authenticateBearer, allowedId = hostXaiAllowed, admin = isAdminUser } = {}) {
	if (!requestFromThisMachine(req)) return false;
	const credential = credentialOf(req);
	if (!credential) return false;
	const cached = decisions.get(credential);
	if (cached && cached.until > now) return cached.allowed;

	let allowed = false;
	try {
		const user = await sessionUser(req);
		if (user) allowed = await admin(user);
		else {
			const bearer = await bearerUser(extractBearer(req));
			allowed = bearer?.userId ? await allowedId(bearer.userId) : false;
		}
	} catch (err) {
		console.warn('[xai-access] could not decide, keeping the platform key closed:', err?.message);
		return false;
	}

	if (decisions.size >= DECISION_MAX) decisions.delete(decisions.keys().next().value);
	decisions.set(credential, { allowed, until: now + DECISION_MS });
	return allowed;
}
