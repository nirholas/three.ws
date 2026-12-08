// X API v2 reads for the research and archive scripts: one place that finds a
// credential and one GET helper, so every script bills and fails the same way.
//
// Credential: X_API_BEARER, or else an app-only bearer minted from X_API_KEY plus
// X_API_SECRET. Each is looked up in the environment, then .env.local / .env, then the
// production Cloud Run service via scripts/read-service-env.mjs (needs a live gcloud
// login; set GCP_PROJECT and CLOUDSDK_CORE_ACCOUNT to pick the project and account).

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
export const X_API = 'https://api.x.com/2';

function loadDotEnv() {
	for (const file of ['.env.local', '.env']) {
		let raw;
		try {
			raw = readFileSync(path.resolve(REPO_ROOT, file), 'utf8');
		} catch {
			continue;
		}
		for (const line of raw.split('\n')) {
			const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
			if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
		}
	}
}

function readServiceVar(name) {
	try {
		return execFileSync('node', [path.join(HERE, 'read-service-env.mjs'), `^${name}$`, '--raw'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
		}).trim();
	} catch (err) {
		return { error: (err.stderr || err.message || '').trim().split('\n').filter(Boolean).pop() };
	}
}

function envOrService(name) {
	if (process.env[name]) return process.env[name];
	const v = readServiceVar(name);
	return typeof v === 'string' && v ? v : null;
}

// App-only bearer from the consumer key and secret (POST /oauth2/token, client_credentials).
async function mintAppBearer(key, secret) {
	const res = await fetch('https://api.x.com/oauth2/token', {
		method: 'POST',
		headers: {
			Authorization: `Basic ${Buffer.from(`${encodeURIComponent(key)}:${encodeURIComponent(secret)}`).toString('base64')}`,
			'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
		},
		body: 'grant_type=client_credentials',
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok || body.token_type !== 'bearer') throw new Error(`X oauth2/token ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
	return body.access_token;
}

export async function resolveBearer() {
	loadDotEnv();
	const bearer = envOrService('X_API_BEARER');
	if (bearer) return bearer;
	const key = envOrService('X_API_KEY');
	const secret = key && envOrService('X_API_SECRET');
	if (key && secret) return mintAppBearer(key, secret);
	const probe = readServiceVar('X_API_KEY');
	throw new Error(
		'No X credential found: X_API_BEARER, or X_API_KEY plus X_API_SECRET, in the environment, .env, or the Cloud Run service.' +
			(probe?.error ? `\n  Cloud Run read: ${probe.error}\n  Set GCP_PROJECT and CLOUDSDK_CORE_ACCOUNT to the project and account that own three-ws-api.` : ''),
	);
}

export async function xGet(pathname, params, bearer) {
	const url = new URL(X_API + pathname);
	for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
	const res = await fetch(url, { headers: { Authorization: `Bearer ${bearer}` } });
	const body = await res.text();
	if (!res.ok) {
		const reset = res.headers.get('x-rate-limit-reset');
		const hint = res.status === 429 && reset ? ` (rate limited until ${new Date(Number(reset) * 1000).toISOString()})` : '';
		throw new Error(`X API ${res.status} on ${pathname}${hint}: ${body.slice(0, 400)}`);
	}
	return JSON.parse(body);
}
