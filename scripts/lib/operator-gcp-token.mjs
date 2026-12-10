// Operator CLIs off Cloud Run sign Google Cloud calls (the GCS fallback bucket
// above all) as the operator's own gcloud account, not as this machine's metadata
// identity, whose scopes exclude storage.
//
// `gcloud auth print-access-token` returns gcloud's CACHED token, which may have
// only minutes left. Assuming a fresh hour killed `npm run pq:backfill --
// --prod-env` eight minutes in on 2026-12-08 (`gcs fallback list 401 Invalid
// Credentials`). So the token is registered as a source that api/_lib/gcp-auth.js
// asks again near expiry, and each answer carries its real remaining lifetime
// from Google's tokeninfo endpoint.
import { execFileSync } from 'node:child_process';
import './gcloud-path.mjs';
import { useOperatorAccessToken } from '../../api/_lib/gcp-auth.js';

// Refreshed this often when tokeninfo cannot say: short enough that a token
// gcloud cached a while ago never lapses mid-run.
const UNKNOWN_LIFETIME_S = 600;

export function gcloudAccessToken() {
	try {
		const token = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
		if (!token) throw new Error('empty output');
		return token;
	} catch (err) {
		const why = String(err?.stderr || err?.message || err).trim().split('\n').pop();
		throw new Error(`gcloud auth print-access-token failed (${why}): run gcloud auth login, or set CLOUDSDK_CORE_ACCOUNT to an account that can use the fallback bucket`, { cause: err });
	}
}

/** Seconds `token` has left, from Google's tokeninfo (token in the POST body, never the URL). */
export async function accessTokenLifetime(token, { fetchImpl = fetch } = {}) {
	try {
		const res = await fetchImpl('https://oauth2.googleapis.com/tokeninfo', {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ access_token: token }).toString(),
			signal: AbortSignal.timeout(5_000),
		});
		if (!res.ok) return UNKNOWN_LIFETIME_S;
		const left = Number((await res.json())?.expires_in);
		return Number.isFinite(left) && left > 0 ? Math.min(left, 3599) : UNKNOWN_LIFETIME_S;
	} catch {
		return UNKNOWN_LIFETIME_S;
	}
}

/**
 * Sign Google Cloud calls as the operator for the rest of this process. Asks
 * gcloud once up front, so a missing login fails here with a usable message
 * rather than on the first storage call.
 */
export function useGcloudOperatorToken() {
	let primed = gcloudAccessToken();
	useOperatorAccessToken(async () => {
		const token = primed ?? gcloudAccessToken();
		primed = null;
		return { token, expiresInSeconds: await accessTokenLifetime(token) };
	});
}

/**
 * Why Google Cloud calls should keep the platform identity in `env`, or null
 * when they should sign as the operator: on Cloud Run the metadata identity is
 * the service account, and a configured key is used before any metadata token.
 */
export function operatorSigningReason(env = process.env) {
	if (env.K_SERVICE) return 'on Cloud Run, the service account signs';
	const key = String(env.GCP_SERVICE_ACCOUNT_JSON || '').trim();
	if (key && key !== '""') return 'a service-account key is configured';
	return null;
}

/**
 * For CLIs whose Google Cloud calls are optional (a model chain with other
 * rungs): sign as the operator off Cloud Run, and when gcloud has no login,
 * say so once and let the caller fall through instead of failing the run.
 */
export function signAsOperatorOffCloudRun(env = process.env, { register = useGcloudOperatorToken, warn = console.warn } = {}) {
	if (operatorSigningReason(env)) return false;
	try {
		register();
		return true;
	} catch (err) {
		warn(`[gcp] Vertex calls keep this machine's identity: ${err?.message || err}`);
		return false;
	}
}
