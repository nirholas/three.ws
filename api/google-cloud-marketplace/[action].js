// Google Cloud Marketplace SaaS product: sign-up, landing page API and the
// Pub/Sub event endpoint. Dispatches on ?action= (routes in vercel.json):
//
//   POST /api/google-cloud-marketplace/signup       Google's sign-up redirect. The buyer clicks
//        Register in Cloud Marketplace and Google POSTs a JWT in the form field
//        x-gcp-marketplace-token. It is verified (RS256 against Google's published
//        certs, iss, aud, exp), the procurement account is recorded and pinned to
//        this browser in a signed cookie, and the browser is sent (303) to the
//        landing page. Reachable without a three.ws login, as Google requires.
//   GET  /api/google-cloud-marketplace/session      What the landing page needs: whether a sign-up
//        is pinned to this browser, the signed-in user and the account's entitlements.
//   POST /api/google-cloud-marketplace/link         Signed in + CSRF + the pinned sign-up: links the
//        procurement account to this three.ws user, approves it with Google, and settles
//        the entitlements waiting on it.
//   GET  /api/google-cloud-marketplace/entitlements The signed-in user's Google Cloud accounts and entitlements.
//   GET  /api/google-cloud-marketplace/status       Whether this deployment can take purchases.
//   POST /api/google-cloud-marketplace/pubsub       Pub/Sub push of entitlement and account events.
//        Verifies the Google-signed OIDC bearer token, applies each eventId once,
//        and answers non-2xx on a transient failure so Pub/Sub redelivers.
//
// Every browser-facing failure lands on /google-cloud/activate?error=<code>, which
// the page explains; the API never leaves raw JSON in the address bar.

import { getSessionUser } from '../_lib/auth.js';
import { cors, method, wrap, error, json, redirect, readJson, readForm, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { logAudit } from '../_lib/audit.js';
import { requireCsrf } from '../_lib/csrf.js';
import { signIdentityPayload, unsignIdentityPayload, readCookie, cookie, clearCookie } from '../_lib/identities.js';
import {
	GoogleMarketplaceError, LANDING_PATH, SIGNUP_PATH, PUBSUB_PATH, SIGNUP_TOKEN_FIELD,
	missingConfig, missingMeteringConfig, meteringConfig, verifySignupToken, verifyPubsubToken,
	recordSignup, findAccount, linkAccount, handlePubsubPush, userAccounts, accountEntitlements, publicEntitlement,
	isAccountId, signupAudience,
} from '../_lib/google-cloud-marketplace.js';

const ACCOUNT_COOKIE = '__Host-gcmaccount';
const ACCOUNT_TTL_SEC = 3600;

function landing(params) {
	const q = new URLSearchParams(params);
	return `${LANDING_PATH}?${q.toString()}`;
}

/** The account pinned to this browser by a verified sign-up, or null. */
async function pinnedAccount(req) {
	const payload = await unsignIdentityPayload(readCookie(req, ACCOUNT_COOKIE));
	return payload && isAccountId(payload.a) ? payload.a : null;
}

// ── status ──────────────────────────────────────────────────────────────────

async function handleStatus(req, res) {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;
	const missing = missingConfig();
	const metering = meteringConfig();
	return json(res, 200, {
		ready: missing.length === 0,
		missing,
		metering: { ready: metering.ready, missing: metering.ready ? [] : missingMeteringConfig() },
		signup_url: SIGNUP_PATH,
		pubsub_url: PUBSUB_PATH,
		landing_url: LANDING_PATH,
		signup_audience: signupAudience(),
	});
}

// ── signup ──────────────────────────────────────────────────────────────────

async function handleSignup(req, res) {
	if (!method(req, res, ['POST'])) return;
	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return redirect(res, landing({ error: 'rate_limited' }), 303);
	if (missingConfig().length) return redirect(res, landing({ error: 'not_configured' }), 303);
	const form = await readForm(req);
	let claims;
	try {
		claims = await verifySignupToken(form[SIGNUP_TOKEN_FIELD]);
	} catch (err) {
		if (err instanceof GoogleMarketplaceError) return redirect(res, landing({ error: err.code }), 303);
		throw err;
	}
	const existing = await findAccount(claims.accountId);
	if (existing?.deleted_at) return redirect(res, landing({ error: 'account_deleted' }), 303);
	await recordSignup(claims);
	const pinned = await signIdentityPayload({ a: claims.accountId, e: Math.floor(Date.now() / 1000) + ACCOUNT_TTL_SEC });
	res.setHeader('set-cookie', cookie(ACCOUNT_COOKIE, pinned, ACCOUNT_TTL_SEC));
	return redirect(res, landing({ signup: '1' }), 303);
}

// ── session ─────────────────────────────────────────────────────────────────

async function handleSession(req, res) {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;
	const missing = missingConfig();
	const user = await getSessionUser(req, res);
	const signedIn = user ? { display_name: user.display_name, email: user.email } : null;
	const accountId = await pinnedAccount(req);
	const row = accountId ? await findAccount(accountId) : null;
	if (!row || row.deleted_at) {
		return json(res, 200, { ready: missing.length === 0, missing, signed_in: signedIn, account: null, accounts: user ? await userAccounts(user.id) : [] });
	}
	const entitlements = (await accountEntitlements(row.id)).map(publicEntitlement);
	return json(res, 200, {
		ready: missing.length === 0,
		missing,
		signed_in: signedIn,
		account: {
			id: row.id,
			linked: Boolean(row.user_id),
			linked_to_you: Boolean(user && row.user_id === user.id),
			linked_to_other: Boolean(row.user_id && (!user || row.user_id !== user.id)),
			approved: Boolean(row.approved_at),
			entitlements,
		},
		accounts: user ? await userAccounts(user.id) : [],
	});
}

// ── link ────────────────────────────────────────────────────────────────────

async function handleLink(req, res) {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['POST'])) return;
	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	if (missingConfig().length) return error(res, 501, 'not_configured', 'Google Cloud Marketplace purchases are not enabled on this deployment yet');
	const user = await getSessionUser(req, res);
	if (!user) return error(res, 401, 'unauthorized', 'sign in to three.ws to link your Google Cloud account');
	if (!(await requireCsrf(req, res, user.id))) return;
	const accountId = await pinnedAccount(req);
	if (!accountId) return error(res, 410, 'signup_expired', 'this sign-up session expired; start again from Google Cloud Marketplace');
	await readJson(req).catch(() => ({}));

	const result = await linkAccount({ accountId, userId: user.id });
	logAudit({ userId: user.id, action: 'google_cloud_marketplace:link', resourceId: accountId, meta: { plan: result.plan, entitlements: result.entitlements.length }, req });
	res.setHeader('set-cookie', clearCookie(ACCOUNT_COOKIE));
	const accounts = await userAccounts(user.id);
	return json(res, 200, { linked: true, plan: result.plan, accounts });
}

// ── entitlements ────────────────────────────────────────────────────────────

async function handleEntitlements(req, res) {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;
	const user = await getSessionUser(req, res);
	if (!user) return error(res, 401, 'unauthorized', 'sign in required');
	return json(res, 200, { accounts: await userAccounts(user.id) });
}

// ── pubsub ──────────────────────────────────────────────────────────────────

async function handlePubsub(req, res) {
	if (!method(req, res, ['POST'])) return;
	try {
		await verifyPubsubToken(req.headers.authorization);
	} catch (err) {
		if (err instanceof GoogleMarketplaceError) return error(res, err.status, err.code, err.message);
		throw err;
	}
	const body = await readJson(req);
	let result;
	try {
		result = await handlePubsubPush(body);
	} catch (err) {
		if (err instanceof GoogleMarketplaceError) return error(res, err.status, err.code, err.message);
		throw err;
	}
	if (result.status === 200) return json(res, 200, result.body);
	return error(res, result.status, result.body.error, result.body.error_description);
}

// ── dispatch ────────────────────────────────────────────────────────────────

const ACTIONS = {
	status: handleStatus,
	signup: handleSignup,
	session: handleSession,
	link: handleLink,
	entitlements: handleEntitlements,
	pubsub: handlePubsub,
};

export default wrap(async (req, res) => {
	const action = new URL(req.url, 'http://x').searchParams.get('action');
	const handler = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
	if (!handler) return error(res, 404, 'not_found', 'unknown Google Cloud Marketplace action');
	try {
		return await handler(req, res);
	} catch (err) {
		if (err instanceof GoogleMarketplaceError) return error(res, err.status, err.code, err.message);
		throw err;
	}
});
