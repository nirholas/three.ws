#!/usr/bin/env node
/**
 * Provision the platform account the SimReady prop pack is generated under.
 *
 * Only models made by this account go into the pack (never a visitor's
 * creation), so the builder needs its own identity. This drives the real
 * /register page in a real browser (same form, same clickwrap, same
 * POST /api/auth/register the page makes), then mints an API key for the
 * account through POST /api/api-keys with the session's CSRF token, exactly as
 * /dashboard/api-keys does.
 *
 * Writes three variables to the repo's .env (gitignored, mode 600) and prints
 * none of their secret values:
 *   SIMREADY_PACK_USERNAME   the account's username (recorded in docs)
 *   SIMREADY_PACK_PASSWORD   its password, for a later key rotation
 *   SIMREADY_PACK_API_KEY    the bearer key the builder sends to /api/forge
 *
 * Usage:
 *   node scripts/simready-props/provision.mjs                      # threews-simready-props
 *   node scripts/simready-props/provision.mjs --username other-name
 */
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV_PATH = resolve(ROOT, '.env');
const BASE_URL = (process.env.BASE_URL || 'https://three.ws').replace(/\/$/, '');

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = argv.indexOf(`--${name}`);
	return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
};
const USERNAME = opt('username', 'threews-simready-props');
const PASSWORD = randomBytes(24).toString('base64url');

if (!/^[a-zA-Z0-9_-]{3,30}$/.test(USERNAME)) {
	console.error(`--username must be 3-30 chars of [a-zA-Z0-9_-]; got ${USERNAME}`);
	process.exit(2);
}

function readEnvFile() {
	return existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
}

if (/^SIMREADY_PACK_API_KEY=./m.test(readEnvFile())) {
	console.log('SIMREADY_PACK_API_KEY is already in .env; nothing to do. Delete it first to provision again.');
	process.exit(0);
}

function writeEnvVars(vars) {
	const lines = readEnvFile().split('\n');
	for (const [key, value] of Object.entries(vars)) {
		const idx = lines.findIndex((l) => l.startsWith(`${key}=`));
		if (idx === -1) lines.push(`${key}=${value}`);
		else lines[idx] = `${key}=${value}`;
	}
	while (lines.length && lines[lines.length - 1] === '') lines.pop();
	writeFileSync(ENV_PATH, `${lines.join('\n')}\n`, { mode: 0o600 });
}

const browser = await chromium.launch();
try {
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	console.log(`Registering ${USERNAME} at ${BASE_URL}/register`);
	await page.goto(`${BASE_URL}/register`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
	await page.fill('#username', USERNAME);
	await page.fill('#password', PASSWORD);
	await page.check('#tos-accept');
	await Promise.all([
		page.waitForURL((u) => !/\/register/.test(u.pathname), { timeout: 60_000 }),
		page.click('#submit'),
	]);
	console.log(`signup landed on ${new URL(page.url()).pathname}`);

	// Mint the key from inside the signed-in page, the way the dashboard does:
	// a fresh CSRF token, then the create call with the session cookie.
	const minted = await page.evaluate(async () => {
		const csrf = await fetch('/api/csrf-token', { credentials: 'include' }).then((r) => r.json());
		const res = await fetch('/api/api-keys', {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json', 'x-csrf-token': csrf.token },
			body: JSON.stringify({ name: 'SimReady prop pack builder' }),
		});
		const body = await res.json().catch(() => ({}));
		return { status: res.status, token: body?.data?.token || null, prefix: body?.data?.prefix || null, error: body?.error || null };
	});
	if (!minted.token) throw new Error(`API key creation failed: HTTP ${minted.status} ${minted.error || ''}`);

	const me = await fetch(`${BASE_URL}/api/auth/me`, { headers: { authorization: `Bearer ${minted.token}` } })
		.then((r) => r.json())
		.catch(() => null);
	writeEnvVars({
		SIMREADY_PACK_USERNAME: USERNAME,
		SIMREADY_PACK_PASSWORD: PASSWORD,
		SIMREADY_PACK_API_KEY: minted.token,
	});
	console.log(`API key ${minted.prefix}... minted${me?.user?.id ? ` for user ${me.user.id}` : ''}`);
	console.log('wrote SIMREADY_PACK_USERNAME, SIMREADY_PACK_PASSWORD and SIMREADY_PACK_API_KEY to .env');
} finally {
	await browser.close();
}
