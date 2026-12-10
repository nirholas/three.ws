// Google Cloud Marketplace SaaS product: the publisher side of an integrated
// SaaS listing.
//
// Google surfaces that meet here:
//
//   Sign-up JWT            Google POSTs a JWT (form field x-gcp-marketplace-token) to our
//                          sign-up URL. RS256, signed by cloud-commerce-partner@system.gserviceaccount.com,
//                          verified against the X.509 certs Google publishes for it.
//   Pub/Sub push           Entitlement and account events. Each push carries an OIDC bearer
//                          token Google signs for the push service account we configure on the
//                          subscription.
//   Partner Procurement    cloudcommerceprocurement.googleapis.com v1: approve accounts and
//   API                    entitlements and plan changes, and the source of truth for state.
//   Service Control        services.check / services.report for the optional usage-based
//                          dimensions (data/google-cloud-marketplace.json).
//
// A Google Cloud entitlement grants the same three.ws plan (data/plans.json) a
// direct on-chain payment does. Nothing forks for this channel: the account row
// links to a three.ws user and users.plan is recomputed from every entitlement
// that user holds (recomputeUserPlan in microsoft-marketplace.js folds every channel).
//
// Env (production values live on the Cloud Run service):
//   GCM_PROVIDER_ID            Producer Portal > Technical integration > Provider ID
//   GCM_PUBSUB_AUDIENCE        the audience set on the push subscription
//                              (--push-auth-token-audience; use the push endpoint URL)
//   GCM_PUBSUB_SERVICE_ACCOUNT the push auth service account email on the subscription
//   GCM_SIGNUP_AUDIENCE        optional; the sign-up domain Google puts in the JWT aud claim
//                              (default: the host of the app origin, three.ws)
//   GCM_SERVICE_NAME           optional; the usage reporting service domain from Producer
//                              Portal "Service domain". Turns metering on.
//   GCM_METRIC_MCP_TOOL_CALLS, GCM_METRIC_AGENT_MESSAGES
//                              optional; the exact metric name Producer Portal shows for each
//                              usage dimension
//
// There is no credential env var: the Procurement and Service Control APIs are
// called as the runtime service account (three-ws@ on Cloud Run), which the owner
// links under Billing integration in Producer Portal.

import { createHash } from 'node:crypto';
import { importJWK, importX509, jwtVerify, decodeProtectedHeader } from 'jose';
import { sql } from './db.js';
import { env } from './env.js';
import { fetchUpstream } from './upstream-fetch.js';
import { getRuntimeAccessToken, getGcpAccessToken } from './gcp-auth.js';
import { recomputeUserPlan } from './microsoft-marketplace.js';
import { GOOGLE_CONFIG, planForGooglePlan, entitlesState, grantsGooglePlan } from './google-cloud-plans.js';

export { planForGooglePlan, entitlesState, grantsGooglePlan };

export const LANDING_PATH = GOOGLE_CONFIG.landing_path;
export const SIGNUP_PATH = GOOGLE_CONFIG.signup_path;
export const PUBSUB_PATH = GOOGLE_CONFIG.pubsub_path;
export const DIMENSIONS = Object.freeze(GOOGLE_CONFIG.dimensions.map((d) => Object.freeze({ ...d })));

/** Where Google publishes the certs for the account that signs the sign-up JWT. */
export const SIGNUP_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/cloud-commerce-partner@system.gserviceaccount.com';
/** The sign-up JWT's `iss` claim: the same URL. */
export const SIGNUP_ISSUER = SIGNUP_CERTS_URL;
/** Where Google publishes the keys behind every Google-signed OIDC token, Pub/Sub push included. */
export const OIDC_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const OIDC_ISSUERS = Object.freeze(['https://accounts.google.com', 'accounts.google.com']);
export const PROCUREMENT_BASE = 'https://cloudcommerceprocurement.googleapis.com/v1';
export const SERVICE_CONTROL_BASE = 'https://servicecontrol.googleapis.com/v1';

export const SIGNUP_TOKEN_FIELD = 'x-gcp-marketplace-token';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

export class GoogleMarketplaceError extends Error {
	constructor(code, message, status = 400, extra = undefined) {
		super(message);
		this.code = code;
		this.status = status;
		this.extra = extra;
	}
}

// ── Configuration ───────────────────────────────────────────────────────────

function envValue(name) {
	const v = process.env[name];
	return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function providerId() {
	return envValue('GCM_PROVIDER_ID');
}

/** Push subscription auth settings, or null when either value is missing. */
export function pubsubConfig() {
	const audience = envValue('GCM_PUBSUB_AUDIENCE');
	const serviceAccount = envValue('GCM_PUBSUB_SERVICE_ACCOUNT');
	if (!audience || !serviceAccount) return null;
	return { audience, serviceAccount: serviceAccount.toLowerCase() };
}

/** The domain Google puts in the sign-up JWT `aud` claim. */
export function signupAudience() {
	const explicit = envValue('GCM_SIGNUP_AUDIENCE');
	if (explicit) return explicit;
	try {
		return new URL(env.APP_ORIGIN).host;
	} catch {
		return 'three.ws';
	}
}

/** Names of the required env vars a deployment still needs, for an honest status. */
export function missingConfig() {
	return ['GCM_PROVIDER_ID', 'GCM_PUBSUB_AUDIENCE', 'GCM_PUBSUB_SERVICE_ACCOUNT'].filter((n) => !envValue(n));
}

/** Usage reporting: the service domain and the metric each dimension reports to. */
export function meteringConfig() {
	const service = envValue('GCM_SERVICE_NAME');
	const metrics = DIMENSIONS.map((d) => ({ ...d, metricName: envValue(d.metric_env) })).filter((d) => d.metricName);
	return { service, metrics, ready: Boolean(service) && metrics.length > 0 };
}

export function missingMeteringConfig() {
	return [
		...(envValue('GCM_SERVICE_NAME') ? [] : ['GCM_SERVICE_NAME']),
		...DIMENSIONS.filter((d) => !envValue(d.metric_env)).map((d) => d.metric_env),
	];
}

export function isAccountId(v) {
	return typeof v === 'string' && ID_RE.test(v);
}

export function isEntitlementId(v) {
	return typeof v === 'string' && ID_RE.test(v);
}

// ── Google signing keys (cached by Cache-Control max-age) ───────────────────

const KEY_TTL_MIN_MS = 60_000;
const KEY_TTL_MAX_MS = 24 * 3_600_000;
const KEY_TTL_DEFAULT_MS = 3_600_000;
/** An unknown kid forces one refetch, at most this often, so a forged kid cannot hammer Google. */
const KEY_REFETCH_MIN_MS = 30_000;

const keyCache = new Map();

export function resetKeyCache() {
	keyCache.clear();
}

/** max-age from a Cache-Control header, clamped; the default when there is none. */
export function maxAgeMs(cacheControl) {
	const m = /max-age=(\d+)/i.exec(cacheControl || '');
	if (!m) return KEY_TTL_DEFAULT_MS;
	return Math.min(KEY_TTL_MAX_MS, Math.max(KEY_TTL_MIN_MS, Number(m[1]) * 1000));
}

/** kid to key material, from either a JWK set or Google's { kid: PEM certificate } map. */
function keyMap(body) {
	if (body && Array.isArray(body.keys)) {
		return Object.fromEntries(body.keys.filter((k) => k && typeof k.kid === 'string').map((k) => [k.kid, k]));
	}
	if (body && typeof body === 'object') return body;
	return {};
}

async function loadKeys(url, { force = false } = {}) {
	const hit = keyCache.get(url);
	if (hit && !force && hit.expiresAt > Date.now()) return hit;
	const res = await fetchUpstream(url, { headers: { accept: 'application/json' } }, { name: 'google-signing-keys', timeoutMs: 8_000, attempts: 2, okWhen: () => true });
	if (!res.ok) throw new GoogleMarketplaceError('signing_keys_unavailable', `Google's signing keys answered ${res.status}`, 502);
	const entry = { keys: keyMap(await res.json()), fetchedAt: Date.now(), expiresAt: Date.now() + maxAgeMs(res.headers.get('cache-control')) };
	keyCache.set(url, entry);
	return entry;
}

async function signingKey(url, kid, toKey) {
	let entry = await loadKeys(url);
	let material = Object.hasOwn(entry.keys, kid) ? entry.keys[kid] : undefined;
	if (!material && Date.now() - entry.fetchedAt > KEY_REFETCH_MIN_MS) {
		entry = await loadKeys(url, { force: true });
		material = Object.hasOwn(entry.keys, kid) ? entry.keys[kid] : undefined;
	}
	if (!material) throw new GoogleMarketplaceError('invalid_token', 'the token was signed with a key Google does not publish', 401);
	return toKey(material);
}

function tokenHeader(token) {
	try {
		const header = decodeProtectedHeader(token);
		if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new Error('bad header');
		return header;
	} catch {
		throw new GoogleMarketplaceError('invalid_token', 'the token is malformed or not RS256 signed', 401);
	}
}

// ── Sign-up JWT ─────────────────────────────────────────────────────────────

function googleClaim(payload, name) {
	if (payload?.google && typeof payload.google === 'object' && name in payload.google) return payload.google[name];
	return payload?.[`google.${name}`];
}

/** The claims three.ws reads from a verified sign-up JWT. Unknown claims are ignored on purpose. */
export function signupClaims(payload) {
	const roles = googleClaim(payload, 'roles');
	const orders = googleClaim(payload, 'orders');
	const identity = googleClaim(payload, 'user_identity');
	return {
		accountId: payload.sub,
		userIdentity: typeof identity === 'string' && identity ? identity : null,
		roles: Array.isArray(roles) ? roles.filter((r) => typeof r === 'string') : [],
		orders: Array.isArray(orders) ? orders.filter((o) => typeof o === 'string') : [],
	};
}

/**
 * Verify the JWT Google POSTs to the sign-up URL: RS256 signature against the
 * certs published for cloud-commerce-partner@system.gserviceaccount.com, `iss`,
 * `aud` (our sign-up domain), `exp`, and a non-empty `sub` (the procurement
 * account id). Throws GoogleMarketplaceError('invalid_token' | 'token_expired').
 */
export async function verifySignupToken(token, { now = new Date() } = {}) {
	if (typeof token !== 'string' || !token.trim()) throw new GoogleMarketplaceError('invalid_token', 'the sign-up token is missing', 400);
	const jwt = token.trim();
	const { kid } = tokenHeader(jwt);
	const key = await signingKey(SIGNUP_CERTS_URL, kid, (pem) => importX509(String(pem), 'RS256'));
	let payload;
	try {
		({ payload } = await jwtVerify(jwt, key, {
			algorithms: ['RS256'],
			issuer: SIGNUP_ISSUER,
			audience: signupAudience(),
			requiredClaims: ['exp', 'sub'],
			clockTolerance: 30,
			currentDate: now,
		}));
	} catch (err) {
		if (err?.code === 'ERR_JWT_EXPIRED') throw new GoogleMarketplaceError('token_expired', 'the sign-up token has expired; start again from Google Cloud Marketplace', 401);
		throw new GoogleMarketplaceError('invalid_token', `the sign-up token failed verification (${err?.code || 'invalid'})`, 401);
	}
	if (!isAccountId(payload.sub)) throw new GoogleMarketplaceError('invalid_token', 'the sign-up token carries no usable account id', 401);
	return signupClaims(payload);
}

// ── Pub/Sub push authentication ─────────────────────────────────────────────

/**
 * Verify the Authorization bearer token Pub/Sub attaches to every push: Google
 * signed, issued for our audience, for the push service account configured on
 * the subscription, with a verified email.
 */
export async function verifyPubsubToken(authorization, { now = new Date() } = {}) {
	const cfg = pubsubConfig();
	if (!cfg) throw new GoogleMarketplaceError('not_configured', 'GCM_PUBSUB_AUDIENCE and GCM_PUBSUB_SERVICE_ACCOUNT are not set', 503);
	const m = /^Bearer\s+(\S+)$/i.exec(authorization || '');
	if (!m) throw new GoogleMarketplaceError('unauthorized', 'a Pub/Sub bearer token is required', 401);
	const { kid } = tokenHeader(m[1]);
	const key = await signingKey(OIDC_CERTS_URL, kid, (jwk) => importJWK(jwk, 'RS256'));
	let payload;
	try {
		({ payload } = await jwtVerify(m[1], key, {
			algorithms: ['RS256'],
			issuer: [...OIDC_ISSUERS],
			audience: cfg.audience,
			requiredClaims: ['exp', 'email'],
			clockTolerance: 30,
			currentDate: now,
		}));
	} catch (err) {
		throw new GoogleMarketplaceError('unauthorized', `the Pub/Sub token failed verification (${err?.code || 'invalid'})`, 401);
	}
	if (payload.email_verified !== true) throw new GoogleMarketplaceError('unauthorized', 'the Pub/Sub token email is not verified', 401);
	if (String(payload.email).toLowerCase() !== cfg.serviceAccount) {
		throw new GoogleMarketplaceError('unauthorized', 'the Pub/Sub token was issued for a different service account', 403);
	}
	return payload;
}

// ── Partner Procurement API ─────────────────────────────────────────────────

/**
 * The runtime service account's access token. A host with no metadata server
 * (a developer box) falls back to the repo's other credential sources.
 */
async function accessToken() {
	try {
		return await getRuntimeAccessToken();
	} catch {
		try {
			return await getGcpAccessToken();
		} catch (err) {
			throw new GoogleMarketplaceError('publisher_auth_failed', `no Google credentials for the Procurement API (${err?.message || err})`, 502);
		}
	}
}

function upstreamError(res, data, what) {
	const message = data?.error?.message || `${what} answered ${res.status}`;
	const extra = { upstreamStatus: res.status };
	if (res.status === 404) return new GoogleMarketplaceError('not_found', message, 404, extra);
	if (res.status === 401 || res.status === 403) {
		return new GoogleMarketplaceError('publisher_forbidden', `${message}. Link the runtime service account under Billing integration in Producer Portal.`, 502, extra);
	}
	if (res.status === 400 || res.status === 409 || res.status === 412) return new GoogleMarketplaceError('procurement_rejected', message, 502, extra);
	return new GoogleMarketplaceError('marketplace_error', message, 502, extra);
}

async function googleCall(url, { method = 'GET', body = null, what, name }) {
	const token = await accessToken();
	const res = await fetchUpstream(
		url,
		{
			method,
			headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
			body: body == null ? undefined : JSON.stringify(body),
		},
		{ name, timeoutMs: 15_000, attempts: method === 'GET' ? 2 : 1, okWhen: () => true },
	);
	const text = await res.text();
	let data = null;
	if (text) {
		try {
			data = JSON.parse(text);
		} catch {
			data = { raw: text.slice(0, 500) };
		}
	}
	if (!res.ok) throw upstreamError(res, data, what);
	return data;
}

function requireProvider() {
	const id = providerId();
	if (!id) throw new GoogleMarketplaceError('not_configured', 'GCM_PROVIDER_ID is not set', 501);
	return id;
}

function procurement(path, opts = {}) {
	return googleCall(`${PROCUREMENT_BASE}/providers/${encodeURIComponent(requireProvider())}/${path}`, { what: 'Partner Procurement API', name: 'gcm-procurement', ...opts });
}

function truncateBytes(text, max) {
	const buf = Buffer.from(String(text || ''), 'utf8');
	return buf.length <= max ? buf.toString('utf8') : buf.subarray(0, max).toString('utf8').replace(/�+$/, '');
}

export const getAccount = (accountId) => procurement(`accounts/${encodeURIComponent(accountId)}`);
export const approveAccount = (accountId) => procurement(`accounts/${encodeURIComponent(accountId)}:approve`, { method: 'POST', body: { approvalName: 'signup' } });
export const getEntitlement = (id) => procurement(`entitlements/${encodeURIComponent(id)}`);
export const approveEntitlement = (id) => procurement(`entitlements/${encodeURIComponent(id)}:approve`, { method: 'POST', body: {} });
export const rejectEntitlement = (id, reason) => procurement(`entitlements/${encodeURIComponent(id)}:reject`, { method: 'POST', body: { reason: truncateBytes(reason, 256) } });
export const approvePlanChange = (id, pendingPlanName) => procurement(`entitlements/${encodeURIComponent(id)}:approvePlanChange`, { method: 'POST', body: { pendingPlanName } });
export const rejectPlanChange = (id, pendingPlanName, reason) => procurement(`entitlements/${encodeURIComponent(id)}:rejectPlanChange`, { method: 'POST', body: { pendingPlanName, reason: truncateBytes(reason, 256) } });

/** Every entitlement on an account, following nextPageToken. */
export async function listAccountEntitlements(accountId) {
	const out = [];
	let pageToken = null;
	do {
		const q = new URLSearchParams({ filter: `account=${accountId}`, pageSize: '200' });
		if (pageToken) q.set('pageToken', pageToken);
		const page = await procurement(`entitlements?${q.toString()}`);
		out.push(...(page?.entitlements || []));
		pageToken = page?.nextPageToken || null;
	} while (pageToken);
	return out;
}

const lastSegment = (name) => (typeof name === 'string' ? name.split('/').filter(Boolean).pop() || null : null);
const isoTime = (v) => {
	const d = v ? new Date(v) : null;
	return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
};

/** An Entitlement resource as the columns three.ws keeps. */
export function normalizeEntitlement(raw) {
	const id = lastSegment(raw?.name);
	if (!id) throw new GoogleMarketplaceError('marketplace_error', 'the Procurement API returned an entitlement with no name', 502);
	return {
		id,
		accountId: lastSegment(raw.account),
		planId: raw.plan || null,
		newPendingPlan: raw.newPendingPlan || null,
		state: raw.state || 'ENTITLEMENT_STATE_UNSPECIFIED',
		product: raw.productExternalName || raw.product || null,
		usageReportingId: raw.usageReportingId || null,
		orderId: raw.orderId || null,
		cancellationReason: raw.cancellationReason || null,
		subscriptionEndTime: isoTime(raw.subscriptionEndTime),
		offerEndTime: isoTime(raw.offerEndTime),
		raw,
	};
}

// ── Storage ─────────────────────────────────────────────────────────────────

export async function findAccount(accountId) {
	const [row] = await sql`select * from google_cloud_accounts where id = ${accountId} limit 1`;
	return row || null;
}

async function ensureAccount(accountId) {
	await sql`insert into google_cloud_accounts (id) values (${accountId}) on conflict (id) do nothing`;
	return findAccount(accountId);
}

/** Record a verified sign-up: the account row, the obfuscated user identity and the roles Google sent. */
export async function recordSignup(claims) {
	const [row] = await sql`
		insert into google_cloud_accounts (id, google_user_identity, signup_roles, signup_orders, signup_at)
		values (${claims.accountId}, ${claims.userIdentity}, ${claims.roles}::text[], ${claims.orders}::text[], now())
		on conflict (id) do update set
			google_user_identity = coalesce(excluded.google_user_identity, google_cloud_accounts.google_user_identity),
			signup_roles = excluded.signup_roles,
			signup_orders = excluded.signup_orders,
			signup_at = now(),
			updated_at = now()
		returning *
	`;
	return row;
}

async function upsertEntitlement(ent) {
	await ensureAccount(ent.accountId);
	const [row] = await sql`
		insert into google_cloud_entitlements
			(id, account_id, plan_id, new_pending_plan, state, product, usage_reporting_id, order_id,
			 cancellation_reason, subscription_end_time, offer_end_time, activated_at, raw)
		values (${ent.id}, ${ent.accountId}, ${ent.planId}, ${ent.newPendingPlan}, ${ent.state}, ${ent.product},
		        ${ent.usageReportingId}, ${ent.orderId}, ${ent.cancellationReason}, ${ent.subscriptionEndTime},
		        ${ent.offerEndTime}, ${entitlesState(ent.state) ? new Date().toISOString() : null}, ${JSON.stringify(ent.raw)}::jsonb)
		on conflict (id) do update set
			account_id = excluded.account_id,
			plan_id = excluded.plan_id,
			new_pending_plan = excluded.new_pending_plan,
			state = excluded.state,
			product = excluded.product,
			usage_reporting_id = excluded.usage_reporting_id,
			order_id = excluded.order_id,
			cancellation_reason = excluded.cancellation_reason,
			subscription_end_time = excluded.subscription_end_time,
			offer_end_time = excluded.offer_end_time,
			activated_at = coalesce(google_cloud_entitlements.activated_at, excluded.activated_at),
			raw = excluded.raw,
			updated_at = now()
		returning *
	`;
	return row;
}

const replan = (userId) => (userId ? recomputeUserPlan(userId) : null);

// ── Entitlement state machine ───────────────────────────────────────────────

/**
 * An approve or reject can lose a race with an earlier delivery of the same
 * event (Google answers 400 or 409 once the entitlement left the state). When
 * the entitlement is no longer in the state the call needed, the work is done;
 * when it still is, the failure is real and is retried.
 */
async function tolerateRace(call, entitlementId, neededState) {
	try {
		await call();
	} catch (err) {
		if (!(err instanceof GoogleMarketplaceError) || err.code !== 'procurement_rejected') throw err;
		const current = normalizeEntitlement(await getEntitlement(entitlementId));
		if (current.state === neededState) throw err;
	}
}

async function decideActivation(ent) {
	if (!planForGooglePlan(ent.planId)) {
		await tolerateRace(() => rejectEntitlement(ent.id, `three.ws does not sell the plan "${ent.planId || 'unknown'}"`), ent.id, 'ENTITLEMENT_ACTIVATION_REQUESTED');
		return 'rejected_unknown_plan';
	}
	const account = await findAccount(ent.accountId);
	if (!account?.user_id || !account.approved_at || account.deleted_at) return 'awaiting_account';
	await tolerateRace(() => approveEntitlement(ent.id), ent.id, 'ENTITLEMENT_ACTIVATION_REQUESTED');
	return 'approved';
}

async function decidePlanChange(ent) {
	if (!planForGooglePlan(ent.newPendingPlan)) {
		await tolerateRace(
			() => rejectPlanChange(ent.id, ent.newPendingPlan || '', `three.ws does not sell the plan "${ent.newPendingPlan || 'unknown'}"`),
			ent.id,
			'ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL',
		);
		return 'plan_change_rejected';
	}
	await tolerateRace(() => approvePlanChange(ent.id, ent.newPendingPlan), ent.id, 'ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL');
	return 'plan_change_approved';
}

/** The Procurement API no longer knows the entitlement: whatever we hold stops granting. */
async function markGone(entitlementId) {
	const [row] = await sql`
		update google_cloud_entitlements
		set state = 'ENTITLEMENT_CANCELLED', cancellation_reason = coalesce(cancellation_reason, 'not_found'), updated_at = now()
		where id = ${entitlementId}
		returning account_id
	`;
	if (!row) return { action: 'unknown_entitlement', state: null, plan_id: null, user_id: null, plan: null };
	const account = await findAccount(row.account_id);
	return { action: 'gone', state: 'ENTITLEMENT_CANCELLED', plan_id: null, user_id: account?.user_id || null, plan: await replan(account?.user_id) };
}

/**
 * Bring one entitlement up to date. Google recommends trusting the Procurement
 * API over the Pub/Sub body, so this reads the entitlement (unless the caller
 * already holds a fresh copy from a list call), stores it, and acts on its STATE
 * rather than on the event type that announced it:
 *
 *   ENTITLEMENT_ACTIVATION_REQUESTED         approve when the plan is one we sell and the
 *                                            account is linked and approved; reject an
 *                                            unknown plan; otherwise wait for the link
 *   ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL approvePlanChange when the new plan is one we
 *                                            sell, else rejectPlanChange
 *   anything else                            stored as is; the plan grant follows the state
 *
 * Acting on state makes every step idempotent and order-proof: a redelivered or
 * reordered event reads the same current state and does the same thing.
 */
export async function reconcileEntitlement(entitlementId, { fresh = null } = {}) {
	let ent;
	try {
		ent = normalizeEntitlement(fresh || (await getEntitlement(entitlementId)));
	} catch (err) {
		if (err instanceof GoogleMarketplaceError && err.extra?.upstreamStatus === 404) return markGone(entitlementId);
		throw err;
	}
	let row = await upsertEntitlement(ent);
	let action = 'stored';
	if (ent.state === 'ENTITLEMENT_ACTIVATION_REQUESTED') action = await decideActivation(ent);
	else if (ent.state === 'ENTITLEMENT_PENDING_PLAN_CHANGE_APPROVAL') action = await decidePlanChange(ent);
	if (action !== 'stored' && action !== 'awaiting_account') {
		row = await upsertEntitlement(normalizeEntitlement(await getEntitlement(ent.id)));
	}
	const account = await findAccount(row.account_id);
	const plan = await replan(account?.user_id);
	return { action, state: row.state, plan_id: row.plan_id, user_id: account?.user_id || null, plan };
}

/** ENTITLEMENT_DELETED: Google removed the record, so we remove ours and what it granted. */
export async function deleteEntitlementData(entitlementId) {
	const [row] = await sql`delete from google_cloud_entitlements where id = ${entitlementId} returning account_id`;
	if (!row) return { action: 'unknown_entitlement', user_id: null, plan: null };
	const account = await findAccount(row.account_id);
	return { action: 'deleted', user_id: account?.user_id || null, plan: await replan(account?.user_id) };
}

/**
 * ACCOUNT_DELETED: Google deleted the account, so the link to the three.ws user,
 * the obfuscated Google identity and every entitlement go. The id stays as a
 * tombstone so a late sign-up for it is refused. The three.ws account itself is
 * the user's own and is not touched; only the plan this channel granted ends.
 */
export async function deleteAccountData(accountId) {
	const existing = await findAccount(accountId);
	if (!existing) return { action: 'unknown_account', user_id: null, plan: null };
	await sql`delete from google_cloud_entitlements where account_id = ${accountId}`;
	await sql`
		update google_cloud_accounts
		set user_id = null, google_user_identity = null, signup_roles = '{}', signup_orders = '{}',
		    deleted_at = coalesce(deleted_at, now()), updated_at = now()
		where id = ${accountId}
	`;
	return { action: 'account_deleted', user_id: existing.user_id || null, plan: await replan(existing.user_id) };
}

/** Reconcile every entitlement an account holds, from the Procurement API's own list. */
export async function reconcileAccount(accountId) {
	const list = await listAccountEntitlements(accountId);
	const results = [];
	for (const raw of list) results.push(await reconcileEntitlement(lastSegment(raw.name), { fresh: raw }));
	return results;
}

// ── Account linking ─────────────────────────────────────────────────────────

/**
 * Link a verified sign-up to the signed-in three.ws user, approve the account
 * with Google (approvalName "signup"), then settle every entitlement waiting on
 * the link. Safe to repeat: a claimed account is never moved to another user,
 * and an account Google already approved is not approved twice.
 */
export async function linkAccount({ accountId, userId }) {
	const [claimed] = await sql`
		update google_cloud_accounts
		set user_id = ${userId}, linked_at = coalesce(linked_at, now()), updated_at = now()
		where id = ${accountId} and deleted_at is null and (user_id is null or user_id = ${userId})
		returning *
	`;
	if (!claimed) {
		const existing = await findAccount(accountId);
		if (existing?.deleted_at) throw new GoogleMarketplaceError('account_deleted', 'Google deleted this account', 410);
		throw new GoogleMarketplaceError('already_linked', 'this Google Cloud account is linked to another three.ws account', 409);
	}
	if (!claimed.approved_at) {
		let account;
		try {
			account = await getAccount(accountId);
		} catch (err) {
			if (err instanceof GoogleMarketplaceError && err.extra?.upstreamStatus === 404) {
				throw new GoogleMarketplaceError('account_not_found', 'Google does not know this account', 404);
			}
			throw err;
		}
		const signup = (account?.approvals || []).find((a) => a?.name === 'signup');
		if (signup?.state !== 'APPROVED') await approveAccount(accountId);
		await sql`update google_cloud_accounts set approved_at = now(), updated_at = now() where id = ${accountId} and approved_at is null`;
	}
	const entitlements = await reconcileAccount(accountId);
	const plan = await replan(userId);
	return { plan, entitlements };
}

// ── Pub/Sub events ──────────────────────────────────────────────────────────

/** The event inside a Pub/Sub push envelope; event is null when the data is not a JSON object. */
export function decodePubsubEnvelope(body) {
	const message = body?.message;
	if (!message || typeof message !== 'object') throw new GoogleMarketplaceError('invalid_envelope', 'not a Pub/Sub push request', 400);
	let event = null;
	try {
		const parsed = JSON.parse(Buffer.from(String(message.data || ''), 'base64').toString('utf8'));
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) event = parsed;
	} catch {
		event = null;
	}
	return { messageId: typeof message.messageId === 'string' ? message.messageId : null, event };
}

/** Apply one decoded event. Returns { outcome, ...detail }. */
export async function applyEvent(event) {
	const type = typeof event.eventType === 'string' ? event.eventType : '';
	const provider = providerId();
	if (event.providerId && provider && event.providerId !== provider) return { outcome: 'ignored', reason: 'other_provider' };
	const entitlementId = event.entitlement?.id;
	const accountId = event.account?.id;

	if (type === 'ACCOUNT_DELETED') {
		if (!isAccountId(accountId)) return { outcome: 'ignored', reason: 'no_account_id' };
		return { outcome: 'applied', ...(await deleteAccountData(accountId)) };
	}
	if (type === 'ENTITLEMENT_DELETED') {
		if (!isEntitlementId(entitlementId)) return { outcome: 'ignored', reason: 'no_entitlement_id' };
		return { outcome: 'applied', ...(await deleteEntitlementData(entitlementId)) };
	}
	if (isEntitlementId(entitlementId)) return { outcome: 'applied', ...(await reconcileEntitlement(entitlementId)) };
	if (isAccountId(accountId)) {
		await ensureAccount(accountId);
		return { outcome: 'applied', action: 'account_recorded' };
	}
	return { outcome: 'ignored', reason: 'unrecognised_event' };
}

/**
 * Handle one verified Pub/Sub push. Each eventId is applied once: a redelivery
 * of a finished event is acknowledged without re-applying it, and one that failed
 * part way is applied again. Returns { status, body } for the handler to send;
 * a non-2xx makes Pub/Sub redeliver, which is what a transient failure needs.
 */
export async function handlePubsubPush(body) {
	const { messageId, event } = decodePubsubEnvelope(body);
	const eventId = (event && typeof event.eventId === 'string' && event.eventId) || (messageId ? `pubsub:${messageId}` : null);
	if (!eventId) return { status: 400, body: { error: 'invalid_envelope', error_description: 'the message has neither an eventId nor a messageId' } };
	const eventType = (event && typeof event.eventType === 'string' && event.eventType) || 'UNKNOWN';

	const [fresh] = await sql`
		insert into google_cloud_events (event_id, event_type, entitlement_id, account_id, raw)
		values (${eventId}, ${eventType}, ${event?.entitlement?.id ?? null}, ${event?.account?.id ?? null}, ${JSON.stringify(event || {})}::jsonb)
		on conflict (event_id) do nothing
		returning event_id
	`;
	if (!fresh) {
		const [prior] = await sql`select outcome from google_cloud_events where event_id = ${eventId} limit 1`;
		if (prior && prior.outcome !== 'received' && prior.outcome !== 'failed') return { status: 200, body: { ok: true, duplicate: true } };
	}
	if (!event) {
		await sql`update google_cloud_events set outcome = 'ignored', error = 'message data is not a JSON object', processed_at = now() where event_id = ${eventId}`;
		return { status: 200, body: { ok: true, outcome: 'ignored' } };
	}
	try {
		const result = await applyEvent(event);
		await sql`update google_cloud_events set outcome = ${result.outcome}, error = null, processed_at = now() where event_id = ${eventId}`;
		return { status: 200, body: { ok: true, outcome: result.outcome, action: result.action ?? result.reason ?? null } };
	} catch (err) {
		await sql`update google_cloud_events set outcome = 'failed', error = ${String(err?.message || err).slice(0, 500)}, processed_at = now() where event_id = ${eventId}`;
		if (err instanceof GoogleMarketplaceError) return { status: 502, body: { error: err.code, error_description: err.message } };
		throw err;
	}
}

// ── Landing page shapes ─────────────────────────────────────────────────────

/** An entitlement as the landing page shows it. Never exposes the raw Google payload. */
export function publicEntitlement(row) {
	const plan = planForGooglePlan(row.plan_id);
	return {
		id: row.id,
		plan_id: row.plan_id,
		plan,
		new_pending_plan: row.new_pending_plan,
		state: row.state,
		entitled: entitlesState(row.state) && Boolean(plan),
		pending_cancellation: row.state === 'ENTITLEMENT_PENDING_CANCELLATION',
		term_end: row.subscription_end_time,
		activated_at: row.activated_at,
	};
}

export function accountEntitlements(accountId) {
	return sql`select * from google_cloud_entitlements where account_id = ${accountId} order by created_at desc`;
}

export async function userAccounts(userId) {
	const accounts = await sql`select * from google_cloud_accounts where user_id = ${userId} and deleted_at is null order by linked_at desc nulls last`;
	const out = [];
	for (const a of accounts) {
		const rows = await accountEntitlements(a.id);
		out.push({ id: a.id, approved: Boolean(a.approved_at), linked_at: a.linked_at, entitlements: rows.map(publicEntitlement) });
	}
	return out;
}

// ── Usage reporting (Service Control; pure helpers, the cron does the IO) ───

const HOUR_MS = 3_600_000;
/** How far back a never-metered or lagging entitlement catches up in one run. */
export const METERING_BACKLOG_HOURS = 72;
export const REPORT_BATCH_MAX = 25;

export function floorHour(date) {
	return new Date(Math.floor(new Date(date).getTime() / HOUR_MS) * HOUR_MS);
}

/**
 * The completed hours still to meter for one entitlement: from the hour after
 * metered_through (or the activation hour) up to the last fully elapsed hour,
 * never further back than the backlog cap.
 */
export function hoursToMeter({ meteredThrough, activatedAt, now = new Date() }) {
	const current = floorHour(now).getTime();
	const earliest = current - METERING_BACKLOG_HOURS * HOUR_MS;
	let start = meteredThrough ? floorHour(meteredThrough).getTime() + HOUR_MS : activatedAt ? floorHour(activatedAt).getTime() : current;
	if (start < earliest) start = earliest;
	const hours = [];
	for (let t = start; t < current; t += HOUR_MS) hours.push(new Date(t));
	return hours;
}

/** A stable operation id per entitlement, dimension and hour, formatted as a UUID. */
export function operationIdFor(entitlementId, dimension, hour) {
	const h = createHash('sha256').update(`${entitlementId}\n${dimension}\n${new Date(hour).toISOString()}`).digest('hex');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Service Control error codes after which the customer's service is switched off. */
export const SERVICE_OFF_CODES = Object.freeze(['SERVICE_NOT_ACTIVATED', 'BILLING_DISABLED', 'PROJECT_DELETED']);

const serviceUrl = (service, op) => `${SERVICE_CONTROL_BASE}/services/${encodeURIComponent(service)}:${op}`;

/** services.check for a consumer; returns the checkErrors codes (empty when usage may be reported). */
export async function checkUsage(service, { operationId, consumerId, now = new Date() }) {
	const res = await googleCall(serviceUrl(service, 'check'), {
		method: 'POST',
		what: 'Service Control',
		name: 'gcm-service-control',
		body: { operation: { operationId, operationName: 'three.ws hourly usage', consumerId, startTime: new Date(now).toISOString() } },
	});
	return (res?.checkErrors || []).map((e) => e?.code).filter(Boolean);
}

/** services.report for a batch of operations; reportErrors in the response lists the failures. */
export function reportUsage(service, operations) {
	return googleCall(serviceUrl(service, 'report'), { method: 'POST', what: 'Service Control', name: 'gcm-service-control', body: { operations } });
}

/**
 * Settle one operation from a services.report response. An operation absent from
 * reportErrors was accepted. Transient gRPC codes (DEADLINE_EXCEEDED 4,
 * RESOURCE_EXHAUSTED 8, ABORTED 10, INTERNAL 13, UNAVAILABLE 14) stay pending
 * to retry; anything else is final.
 */
export function settleReportOutcome(operationId, response) {
	const failure = (response?.reportErrors || []).find((e) => e?.operationId === operationId);
	if (!failure) return { status: 'accepted', message: null };
	const code = Number(failure.status?.code);
	const message = failure.status?.message || `Service Control rejected the operation (code ${failure.status?.code ?? 'unknown'})`;
	return { status: [4, 8, 10, 13, 14].includes(code) ? 'pending' : 'rejected', message };
}

export function chunk(list, size) {
	const out = [];
	for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
	return out;
}
