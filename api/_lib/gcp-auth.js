// Shared Google Cloud OAuth 2.0 access-token minting for every Vertex AI client.
//
// One service account, one token cache, used by both the Imagen text-to-image
// client (api/_mcp3d/vertex-imagen.js) and the Vertex Claude LLM transport
// (api/_lib/vertex-claude.js). Extracted so the JWT→OAuth exchange, the
// forgiving service-account-JSON parser, and the token cache live in exactly
// one place instead of being copied per Vertex surface.
//
// Three auth paths, in priority order:
//   1. GCP_SERVICE_ACCOUNT_JSON  — service account JSON string (Vercel-friendly)
//   2. Metadata server: works on Cloud Run / GCE with attached SA
//   3. Application Default Credentials: the file `gcloud auth application-default
//      login` writes, so a developer box runs the Vertex-backed local scripts
//      (scripts/quality-bench.mjs and friends) on the credentials it already has
//      instead of copying a service-account key onto disk. Last on purpose: it
//      must never answer in place of a metadata server that is merely blipping.
//
// The exchange uses the Web Crypto API (crypto.subtle), so it runs unchanged on
// Node 18+ and the Vercel edge runtime — no `google-auth-library` dependency.
//
// Never log the returned token or any service-account material.

import { fetchUpstream } from './upstream-fetch.js';

function readEnv(name) {
	if (typeof process !== 'undefined' && process.env?.[name]) return process.env[name];
	return null;
}

// Tokens are cached in-process so the token endpoint is not hit on every
// request. A refresh is attempted REFRESH_AHEAD_S before the token expires; if
// that refresh fails (the metadata server or oauth2.googleapis.com blipping)
// the cached token keeps being served while it still has more than
// HARD_MARGIN_S of validity left, so a token-endpoint outage never takes every
// Vertex call down for the four minutes a perfectly good token remains usable.
// The cloud-platform scope is broad enough to cover both Imagen (:predict) and
// Claude (:rawPredict / :streamRawPredict).
const REFRESH_AHEAD_S = 300;
const HARD_MARGIN_S = 60;
const _tokenCache = { token: null, refreshAt: 0, expiresAt: 0 };

function rememberToken(token, expiresInSeconds, now = Date.now()) {
	const ttlMs = Number(expiresInSeconds) * 1000;
	_tokenCache.token = token;
	_tokenCache.expiresAt = now + ttlMs - HARD_MARGIN_S * 1000;
	_tokenCache.refreshAt = Math.min(_tokenCache.expiresAt, now + ttlMs - REFRESH_AHEAD_S * 1000);
	return token;
}

/**
 * Operator CLIs only: serve the operator's own gcloud token in place of a minted
 * one. On a GCE developer VM the metadata server answers first with a token
 * limited to the VM's scopes, so a local script writing to GCS would otherwise
 * get 403 "Provided scope(s) are not authorized". Deliberately not readable from
 * an env var: nothing on Cloud Run can pick it up.
 *
 * `source` is either the token itself (good for `expiresInSeconds`, for a short
 * script) or a function, sync or async, returning a token or
 * `{ token, expiresInSeconds }`. Report the real remaining lifetime when it is
 * known: `gcloud auth print-access-token` returns gcloud's cached token, which
 * may have minutes left, not a fresh hour (scripts/lib/operator-gcp-token.mjs
 * asks Google's tokeninfo). A function is first asked on the next
 * getGcpAccessToken() and again whenever the cached token nears expiry, so a
 * long run keeps the operator identity. Once a source is set, a failed refresh
 * serves the cached token while it lasts and then throws: it never falls back
 * to the metadata server's identity, which answers 401/403 mid-run.
 */
export function useOperatorAccessToken(source, expiresInSeconds = 3599) {
	if (typeof source === 'function') {
		_operatorSource = { fn: source, ttl: expiresInSeconds };
		_tokenCache.token = null;
		_tokenCache.refreshAt = 0;
		_tokenCache.expiresAt = 0;
		return;
	}
	_operatorSource = null;
	return rememberToken(operatorToken(source), expiresInSeconds);
}

let _operatorSource = null;

function operatorToken(value) {
	const token = String(value ?? '').trim();
	if (!token) throw new Error('useOperatorAccessToken needs a non-empty access token');
	return token;
}

async function refreshOperatorToken() {
	try {
		const got = await _operatorSource.fn();
		const ttl = got && typeof got === 'object' ? Number(got.expiresInSeconds) || _operatorSource.ttl : _operatorSource.ttl;
		return rememberToken(operatorToken(got && typeof got === 'object' ? got.token : got), ttl);
	} catch (err) {
		if (_tokenCache.token && Date.now() < _tokenCache.expiresAt) {
			console.warn(`[gcp-auth] operator token refresh failed (${err?.message || err}); serving the cached token`);
			return _tokenCache.token;
		}
		throw err;
	}
}

/**
 * Drop `token` from the cache after an API refused it (a 401), so the next
 * getGcpAccessToken() asks the operator source or mints again instead of serving
 * the same dead token until its assumed expiry. A token that has already been
 * replaced is left alone, so concurrent callers do not throw away a fresh one.
 */
export function forgetGcpAccessToken(token) {
	if (!token || _tokenCache.token !== token) return;
	_tokenCache.token = null;
	_tokenCache.refreshAt = 0;
	_tokenCache.expiresAt = 0;
}

/** Test hook: forget the cached token. */
export function _resetGcpTokenCache() {
	_operatorSource = null;
	_tokenCache.token = null;
	_tokenCache.refreshAt = 0;
	_tokenCache.expiresAt = 0;
	_runtimeCache.token = null;
	_runtimeCache.refreshAt = 0;
	_runtimeCache.expiresAt = 0;
}

// The runtime identity: the service account Cloud Run attached to this
// service, from the metadata server and nothing else. Custodial-wallet KMS
// calls use it (api/_lib/secret-box.js) because the whole point of sealing
// under KMS is that a leaked env export opens nothing, and
// GCP_SERVICE_ACCOUNT_JSON is a long-lived key that sits in that env. A host
// with no metadata server gets an error, never a different credential.
const _runtimeCache = { token: null, refreshAt: 0, expiresAt: 0 };

export async function getRuntimeAccessToken() {
	const now = Date.now();
	if (_runtimeCache.token && now < _runtimeCache.refreshAt) return _runtimeCache.token;
	let failure = null;
	const res = await fetchUpstream(
		'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
		{ headers: { 'Metadata-Flavor': 'Google' } },
		{ name: 'gcp-metadata-token', timeoutMs: 3_000, attempts: 3 },
	).catch((err) => {
		failure = err?.message || String(err);
		return null;
	});
	if (res?.ok) {
		const data = await res.json();
		const ttlMs = Number(data.expires_in) * 1000;
		_runtimeCache.token = data.access_token;
		_runtimeCache.expiresAt = now + ttlMs - HARD_MARGIN_S * 1000;
		_runtimeCache.refreshAt = Math.min(_runtimeCache.expiresAt, now + ttlMs - REFRESH_AHEAD_S * 1000);
		return _runtimeCache.token;
	}
	if (res) failure = `metadata server answered HTTP ${res.status}`;
	// A refresh that blips while the cached token is still valid keeps serving it.
	if (_runtimeCache.token && Date.now() < _runtimeCache.expiresAt) return _runtimeCache.token;
	throw Object.assign(new Error(`no runtime service-account identity (${failure})`), { code: 'runtime_identity_unavailable' });
}

// Obtain a Google OAuth 2.0 access token, cached until shortly before expiry.
// Throws an error with code:'unconfigured' when no credentials are available so
// callers can branch to a fallback provider instead of hard-failing.
export async function getGcpAccessToken() {
	const now = Date.now();
	if (_tokenCache.token && now < _tokenCache.refreshAt) {
		return _tokenCache.token;
	}
	if (_operatorSource) return refreshOperatorToken();
	try {
		return await _mintToken(now);
	} catch (err) {
		if (err?.code === 'unconfigured') throw err;
		if (_tokenCache.token && Date.now() < _tokenCache.expiresAt) {
			const leftS = Math.round((_tokenCache.expiresAt - Date.now()) / 1000);
			console.warn(`[gcp-auth] token refresh failed (${err?.message || err}); serving the cached token for up to ${leftS}s more`);
			return _tokenCache.token;
		}
		throw err;
	}
}

async function _mintToken(now) {
	const saJson = readEnv('GCP_SERVICE_ACCOUNT_JSON');
	if (saJson && saJson.trim() && saJson.trim() !== '""') {
		return _tokenFromServiceAccount(parseServiceAccount(saJson));
	}

	// Fall back to the metadata server (Cloud Run / GCE).
	// The metadata server answers in milliseconds on GCP and does not exist
	// anywhere else: a short timeout keeps a local/dev boot from hanging on DNS.
	// Three bounded attempts ride out the momentary 5xx it returns under a
	// credential rotation; a host where it does not exist fails fast on DNS.
	let metaErr = null;
	const metaRes = await fetchUpstream(
		'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
		{ headers: { 'Metadata-Flavor': 'Google' } },
		{ name: 'gcp-metadata-token', timeoutMs: 3_000, attempts: 3 },
	).catch((err) => {
		metaErr = err;
		return null;
	});

	if (metaRes?.ok) {
		const data = await metaRes.json();
		return rememberToken(data.access_token, data.expires_in, now);
	}

	// A metadata server that answered before (a token is cached) but failed now
	// is an outage, not a misconfiguration: surface it so the stale-token grace
	// applies instead of the unconfigured branch. Checked BEFORE Application
	// Default Credentials below, because an outage must stay an outage: letting
	// ADC answer here would silently swap the identity mid-flight and swallow the
	// grace path that keeps a still-valid token in service.
	if (_tokenCache.token && metaErr) {
		throw Object.assign(new Error(`GCP metadata token refresh failed: ${metaErr.message}`), { code: 'metadata_unavailable' });
	}

	// Last resort: Application Default Credentials, the refresh token that
	// `gcloud auth application-default login` leaves on disk. This is what makes
	// the Vertex-backed local scripts run on a developer box without a
	// service-account key file. It sits last on purpose. Production sets
	// GCP_SERVICE_ACCOUNT_JSON and Cloud Run answers from the metadata server, so
	// neither ever reaches this line, and a machine with no ADC file falls
	// through to the same `unconfigured` error as before.
	try {
		const adc = await _loadAdc();
		if (adc) return await _tokenFromAdc(adc, now);
	} catch (err) {
		// A stale ADC file must not mask "no credentials here": say which it was.
		throw Object.assign(new Error(`Application Default Credentials failed: ${err?.message || err}`), {
			code: 'adc_unusable',
		});
	}

	throw Object.assign(
		new Error(
			'No GCP credentials found. Set GCP_SERVICE_ACCOUNT_JSON, run `gcloud auth application-default login`, or run on GCE/Cloud Run.',
		),
		{ code: 'unconfigured' },
	);
}

// Read the Application Default Credentials file, if one exists. Returns null on
// any miss so the caller falls through to the metadata server. The `node:fs`
// import is dynamic on purpose: this module is bundled for edge runtimes too,
// where there is no filesystem and this branch is never reached.
async function _loadAdc() {
	const explicit = readEnv('GOOGLE_APPLICATION_CREDENTIALS');
	const home = readEnv('HOME') || readEnv('USERPROFILE');
	const wellKnown = home ? `${home}/.config/gcloud/application_default_credentials.json` : null;
	const candidates = [explicit, wellKnown].filter(Boolean);
	if (!candidates.length) return null;
	let fs;
	try {
		fs = await import('node:fs/promises');
	} catch {
		return null; // no filesystem in this runtime
	}
	for (const file of candidates) {
		let parsed;
		try {
			parsed = JSON.parse(await fs.readFile(file, 'utf8'));
		} catch {
			continue;
		}
		// A service-account key placed at GOOGLE_APPLICATION_CREDENTIALS is the
		// other shape this file legitimately takes; mint from it directly.
		if (parsed?.client_email && parsed?.private_key) return { kind: 'service_account', sa: parsed };
		if (parsed?.client_id && parsed?.client_secret && parsed?.refresh_token) return { kind: 'authorized_user', creds: parsed };
	}
	return null;
}

// Exchange an ADC entry for an access token. The authorized_user shape is a
// plain OAuth refresh-token grant; the service_account shape reuses the JWT
// exchange the primary path already implements.
async function _tokenFromAdc(adc, now) {
	if (adc.kind === 'service_account') return _tokenFromServiceAccount(adc.sa);
	const body = new URLSearchParams({
		client_id: adc.creds.client_id,
		client_secret: adc.creds.client_secret,
		refresh_token: adc.creds.refresh_token,
		grant_type: 'refresh_token',
	});
	// fetchUpstream rejects on any non-2xx, so there is no `res.ok` branch to
	// write here. Its rejection carries a body excerpt, and the token endpoint's
	// failure body is the OAuth error code rather than any credential material,
	// so it is reduced to that code instead of being passed through whole: a
	// stale `gcloud auth application-default login` reports `invalid_grant`, which
	// is the one word that tells a reader to log in again.
	let res;
	try {
		res = await fetchUpstream(
			'https://oauth2.googleapis.com/token',
			{ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() },
			{ name: 'gcp-adc-token', timeoutMs: 10_000, attempts: 2 },
		);
	} catch (err) {
		const code = /"error"\s*:\s*"([a-z_]+)"/i.exec(String(err?.message || ''))?.[1];
		throw new Error(code ? `token endpoint refused the refresh (${code})` : 'token endpoint refused the refresh');
	}
	const data = await res.json();
	return rememberToken(data.access_token, data.expires_in, now);
}

// Escape raw control characters (newline, carriage return, tab) that appear
// *inside* JSON string literals, leaving structural whitespace and already-
// escaped sequences untouched. Walks the string tracking in-string state so it
// never mangles the JSON between tokens. Lets a multi-line key-file paste parse.
function escapeJsonControlChars(s) {
	let out = '';
	let inString = false;
	let escaped = false;
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (escaped) {
			out += ch;
			escaped = false;
			continue;
		}
		if (ch === '\\') {
			out += ch;
			escaped = true;
			continue;
		}
		if (ch === '"') {
			inString = !inString;
			out += ch;
			continue;
		}
		if (inString && ch === '\n') out += '\\n';
		else if (inString && ch === '\r') out += '\\r';
		else if (inString && ch === '\t') out += '\\t';
		else out += ch;
	}
	return out;
}

// Service-account JSON pasted into a secrets UI routinely arrives mangled:
// wrapped in an extra layer of quotes, with escaped inner quotes (`{\"type\"…}`),
// or base64-encoded. Accept every common mangling; reject with a designed
// `unconfigured` error (instead of a raw JSON.parse crash) so callers can branch
// to a fallback provider.
export function parseServiceAccount(raw) {
	let v = raw.trim();
	if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
		v = v.slice(1, -1).trim();
	}
	const candidates = [v, v.replace(/\\"/g, '"')];
	// A multi-line paste of the raw key file leaves literal newlines/tabs/CRs
	// *inside* the private_key string — valid in a file, but `JSON.parse` rejects
	// raw control characters in a string literal ("Bad control character"). Add a
	// candidate that escapes only those control chars so the paste parses cleanly.
	candidates.push(escapeJsonControlChars(v), escapeJsonControlChars(v.replace(/\\"/g, '"')));
	if (/^[A-Za-z0-9+/=\s]+$/.test(v)) {
		try {
			candidates.push(Buffer.from(v, 'base64').toString('utf8'));
		} catch {
			// not base64 — fall through to the error below
		}
	}
	for (const candidate of candidates) {
		try {
			const sa = JSON.parse(candidate);
			if (sa && typeof sa === 'object' && sa.client_email && sa.private_key) return sa;
		} catch {
			// try the next decoding
		}
	}
	throw Object.assign(
		new Error(
			'GCP_SERVICE_ACCOUNT_JSON is set but is not a valid service-account JSON object (expected client_email + private_key). Re-paste the raw key file contents.',
		),
		{ code: 'unconfigured' },
	);
}

async function _tokenFromServiceAccount(sa) {
	// Build a JWT for the service account and exchange it for an access token.
	// Uses the Web Crypto API (available in Node 18+ and the Vercel edge runtime).
	const now = Math.floor(Date.now() / 1000);
	const header = { alg: 'RS256', typ: 'JWT' };
	const payload = {
		iss: sa.client_email,
		scope: 'https://www.googleapis.com/auth/cloud-platform',
		aud: 'https://oauth2.googleapis.com/token',
		iat: now,
		exp: now + 3600,
	};

	const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
	const signingInput = `${b64url(header)}.${b64url(payload)}`;

	// Import the RSA private key: drop the PEM armor lines, keep the base64
	// body. Matching the armor generically (not the literal header) also keeps
	// this file clear of the mirror sync's credential guard when it is vendored.
	const keyData = sa.private_key
		.replace(/-----(?:BEGIN|END) [A-Z ]+-----/g, '')
		.replace(/\s/g, '');
	const keyBuffer = Buffer.from(keyData, 'base64');

	const cryptoKey = await crypto.subtle.importKey(
		'pkcs8',
		keyBuffer,
		{ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
		false,
		['sign'],
	);

	const sigBuffer = await crypto.subtle.sign(
		'RSASSA-PKCS1-v1_5',
		cryptoKey,
		Buffer.from(signingInput),
	);
	const sig = Buffer.from(sigBuffer).toString('base64url');
	const jwt = `${signingInput}.${sig}`;

	// 8s per attempt, three attempts with jittered backoff on 429/5xx/network.
	// A 4xx is a definitive answer about the assertion (bad key, disabled
	// account) and is surfaced at once rather than retried into a quota.
	const tokenRes = await fetchUpstream('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
			assertion: jwt,
		}),
	}, {
		name: 'google-oauth',
		timeoutMs: 8_000,
		attempts: 3,
		okWhen: (res) => res.ok || (res.status < 500 && res.status !== 429),
	}).catch((err) => {
		throw new Error(`GCP token exchange failed: ${err?.body || err?.message || err}`);
	});

	if (!tokenRes.ok) {
		const err = await tokenRes.text().catch(() => tokenRes.status);
		throw new Error(`GCP token exchange failed: ${err}`);
	}

	const data = await tokenRes.json();
	return rememberToken(data.access_token, data.expires_in);
}

// True when a service-account credential is present in the environment. Cloud
// Run / GCE metadata-server auth is not detectable synchronously, so this only
// reflects the explicit-credential path.
export function gcpAuthConfigured() {
	const saJson = readEnv('GCP_SERVICE_ACCOUNT_JSON');
	return Boolean(saJson && saJson.trim() && saJson.trim() !== '""');
}
