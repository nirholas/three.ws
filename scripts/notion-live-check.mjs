#!/usr/bin/env node
// Live check for the Notion connection (docs/notion.md): the real API handlers
// served by the real server/index.mjs, on the full production schema in a
// throwaway in-process Postgres (scripts/lib/isolated-db.mjs). Production data
// is never read or written. The only outside calls are to api.notion.com, and
// they carry credentials Notion will refuse, which is the point: they prove the
// failure paths against the real service.
//
//   node scripts/notion-live-check.mjs
//       Drives the routes over HTTP: sign-in required, the not-configured
//       redirect, the OAuth authorize redirect and its nonce cookie, a refused
//       code exchange, an expired Marketplace hold, a sync whose token Notion
//       rejects (the connection must end revoked with its tokens erased), the
//       private-models toggle and disconnect. Exits non-zero on any failure.
//
//   PORT=3342 node scripts/notion-live-check.mjs --serve --cookie-file <path>
//       Runs the checks, then seeds an account with one connection in each
//       state, writes its session token to --cookie-file (mode 0600, never
//       printed) and keeps the server up, so /settings/notion can be driven in
//       a browser through `DEV_API_PROXY=http://localhost:3342 npm run dev`.
//
// Once NOTION_CLIENT_ID and NOTION_CLIENT_SECRET are set in production, the
// end-to-end proof is the one in integrations/notion/SUBMITTING.md, step 4.

import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const serve = args.includes('--serve');
const cookieFile = args.includes('--cookie-file') ? args[args.indexOf('--cookie-file') + 1] : null;
if (serve && !cookieFile) {
	process.stderr.write('usage: notion-live-check.mjs [--serve --cookie-file <path>]\n');
	process.exit(2);
}

const PORT = Number(process.env.PORT) || 3342;
process.env.PORT = String(PORT);
process.env.DATABASE_URL = 'postgres://isolated.invalid/isolated';
process.env.JWT_SECRET ||= randomBytes(32).toString('hex');
process.env.APP_ORIGIN ||= 'https://three.ws';
process.env.S3_PUBLIC_DOMAIN ||= 'https://cdn.three.ws';
for (const v of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'REDIS_URL', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'NOTION_CLIENT_ID', 'NOTION_CLIENT_SECRET']) {
	delete process.env[v];
}

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');
const { issueCsrf } = await import('../api/_lib/csrf.js');
const { encryptSecret } = await import('../api/_lib/secret-box.js');
await import('../server/index.mjs');

const BASE = `http://127.0.0.1:${PORT}`;
let failures = 0;
function check(ok, label, detail = '') {
	process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `  (${detail})` : ''}\n`);
	if (!ok) failures += 1;
}

async function waitForServer() {
	for (let i = 0; i < 100; i++) {
		try {
			await fetch(`${BASE}/api/notion/status`);
			return;
		} catch {
			await new Promise((r) => setTimeout(r, 100));
		}
	}
	throw new Error(`server did not start on :${PORT}`);
}

async function seedAccount(tag) {
	const [user] = await sql`
		insert into users (email, display_name, username, email_verified, password_hash)
		values (${`${tag}@example.invalid`}, ${`Notion ${tag}`}, ${`notion_${tag}`}, true, '$2a$11$isolated.live.check.hash.value')
		returning id`;
	for (let i = 0; i < 3; i++) {
		await sql`
			insert into forge_creations (id, client_key, user_id, prompt, status, glb_url, size_bytes, tier, visibility, created_at)
			values (${randomUUID()}, ${`live-check-${tag}`}, ${user.id}, ${`live check model ${i + 1}`}, 'done',
				${`https://cdn.three.ws/forge/live-check-${tag}-${i}.glb`}, 204800, 'standard', 'public', now() - ${`${i} minutes`}::interval)`;
	}
	const session = await createSession({ userId: user.id, userAgent: 'notion-live-check', ip: null, recordActivity: false });
	return { id: user.id, cookie: `__Host-sid=${session}` };
}

async function seedConnection(userId, { botId, workspace, status, ready = false }) {
	await sql`
		insert into notion_connections (bot_id, user_id, workspace_id, workspace_name, access_token, refresh_token, status,
			parent_page_id, database_id, data_source_id, database_url, synced_count, last_synced_at)
		values (${botId}, ${userId}, ${`ws-${botId}`}, ${workspace},
			${await encryptSecret('ntn_rejected_by_notion_live_check')}, ${await encryptSecret('nrt_rejected_by_notion_live_check')}, ${status},
			${ready ? `page-${botId}` : null}, ${ready ? `db-${botId}` : null}, ${ready ? `ds-${botId}` : null},
			${ready ? 'https://www.notion.so' : null}, ${ready ? 3 : 0}, ${ready ? new Date() : null})`;
}

async function call(method, path, { cookie, userId, body } = {}) {
	const headers = { accept: 'application/json' };
	if (cookie) headers.cookie = cookie;
	if (body !== undefined) {
		headers['content-type'] = 'application/json';
		if (userId) headers['x-csrf-token'] = (await issueCsrf(userId)).token;
	}
	const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
	const text = await res.text();
	let json = null;
	try { json = JSON.parse(text); } catch { /* redirects and HTML have no JSON body */ }
	return { status: res.status, json, location: res.headers.get('location') || '', setCookie: res.headers.get('set-cookie') || '' };
}

await waitForServer();
const a = await seedAccount('a');

// Signed out.
const anon = await call('GET', '/api/notion/status');
check(anon.status === 401, 'status needs a signed-in account', `got ${anon.status}`);

// Not configured.
const off = await call('GET', '/api/notion/status', { cookie: a.cookie });
check(off.status === 200 && off.json?.configured === false && Array.isArray(off.json?.connections), 'status reports not configured', JSON.stringify(off.json));
const offConnect = await call('GET', '/api/notion/connect', { cookie: a.cookie });
check(offConnect.status === 302 && offConnect.location.includes('/settings/notion?error=not_configured'), 'connect explains not configured instead of failing', offConnect.location);

// Configured with credentials Notion does not know.
process.env.NOTION_CLIENT_ID = `live-check-${randomUUID()}`;
process.env.NOTION_CLIENT_SECRET = `secret_live_check_${randomBytes(16).toString('hex')}`;

const signedOutConnect = await call('GET', '/api/notion/connect');
check(signedOutConnect.status === 302 && signedOutConnect.location.startsWith('/login?next='), 'connect sends a signed-out visitor to sign in first', signedOutConnect.location);

const on = await call('GET', '/api/notion/connect', { cookie: a.cookie });
const authorize = on.location ? new URL(on.location) : null;
check(on.status === 302 && authorize?.origin === 'https://api.notion.com' && authorize.pathname === '/v1/oauth/authorize', 'connect redirects to Notion consent', on.location);
check(authorize?.searchParams.get('owner') === 'user' && authorize.searchParams.get('response_type') === 'code', 'authorize asks for a user-owned code');
check(authorize?.searchParams.get('redirect_uri') === 'https://three.ws/api/notion/oauth', 'redirect URI is the one to register with Notion', authorize?.searchParams.get('redirect_uri'));
check(Boolean(authorize?.searchParams.get('state')) && /tws_notion_install=[^;]+;.*HttpOnly/i.test(on.setCookie), 'state is signed and the nonce cookie is HttpOnly', on.setCookie);

// A Marketplace-style callback whose code Notion refuses (real call to api.notion.com).
const refused = await call('GET', `/api/notion/oauth?code=${randomUUID()}`, { cookie: a.cookie });
check(refused.status === 302 && /\/settings\/notion\?error=(failed|expired)/.test(refused.location), 'a code Notion refuses lands on an actionable error', refused.location);
const cancelled = await call('GET', '/api/notion/oauth?error=access_denied', { cookie: a.cookie });
check(cancelled.status === 302 && cancelled.location.includes('error=cancelled'), 'cancelling on Notion says so', cancelled.location);

// An expired or forged Marketplace hold.
const claim = await call('POST', '/api/notion/claim', { cookie: a.cookie, userId: a.id, body: { pending: randomBytes(16).toString('hex') } });
check(claim.status === 410 && claim.json?.error === 'pending_expired', 'claiming an unknown hold is refused as expired', JSON.stringify(claim.json));
const noCsrf = await fetch(`${BASE}/api/notion/claim`, { method: 'POST', headers: { cookie: a.cookie, 'content-type': 'application/json' }, body: '{}' });
check(noCsrf.status === 403, 'writes need a CSRF token', `got ${noCsrf.status}`);

// A sync whose token Notion rejects (real call to api.notion.com): refresh is refused, so the connection ends revoked.
await seedConnection(a.id, { botId: `bot-${randomUUID()}`, workspace: 'Live check workspace', status: 'needs_page' });
const [conn] = await sql`select bot_id from notion_connections where user_id = ${a.id}`;
const toggled = await call('PATCH', '/api/notion/settings', { cookie: a.cookie, userId: a.id, body: { bot_id: conn.bot_id, include_private: true } });
check(toggled.status === 200 && toggled.json?.connection?.include_private === true, 'include private models can be turned on', JSON.stringify(toggled.json));
const sync = await call('POST', '/api/notion/sync', { cookie: a.cookie, userId: a.id, body: { bot_id: conn.bot_id } });
check(sync.status === 200 && sync.json?.connection?.status === 'revoked', 'a token Notion rejects ends the connection as revoked', JSON.stringify(sync.json));
const [after] = await sql`select access_token, refresh_token, revoked_at from notion_connections where bot_id = ${conn.bot_id}`;
check(after.access_token === '' && after.refresh_token === null && after.revoked_at !== null, 'its tokens are erased');

// Another account cannot touch it.
const b = await seedAccount('b');
const foreign = await call('POST', '/api/notion/disconnect', { cookie: b.cookie, userId: b.id, body: { bot_id: conn.bot_id } });
check(foreign.status === 404, "another account cannot disconnect someone else's workspace", `got ${foreign.status}`);
const again = await call('POST', '/api/notion/disconnect', { cookie: a.cookie, userId: a.id, body: { bot_id: conn.bot_id } });
check(again.status === 404 && again.json?.error === 'not_found', 'disconnecting a connection that already ended says so', JSON.stringify(again.json));

// Disconnecting a live connection: the revoke at Notion is refused (real call), the tokens are erased anyway.
const liveBot = `bot-${randomUUID()}`;
await seedConnection(a.id, { botId: liveBot, workspace: 'Live check workspace', status: 'needs_page' });
const gone = await call('POST', '/api/notion/disconnect', { cookie: a.cookie, userId: a.id, body: { bot_id: liveBot } });
const goneRow = gone.json?.connections?.find((c) => c.bot_id === liveBot);
check(gone.status === 200 && gone.json?.ok === true && goneRow?.status === 'revoked', 'the owner can disconnect a live connection', JSON.stringify(gone.json));
const [erased] = await sql`select access_token, refresh_token from notion_connections where bot_id = ${liveBot}`;
check(erased.access_token === '' && erased.refresh_token === null, 'its tokens are erased even though Notion refused the revoke');

process.stdout.write(`\n${failures ? `${failures} check(s) failed` : 'all checks passed'}\n`);
if (!serve) process.exit(failures ? 1 : 0);

const s = await seedAccount('browser');
await seedConnection(s.id, { botId: `bot-${randomUUID()}`, workspace: 'Live check workspace', status: 'ready', ready: true });
await seedConnection(s.id, { botId: `bot-${randomUUID()}`, workspace: 'Second live check workspace', status: 'needs_page' });
writeFileSync(cookieFile, s.cookie.replace('__Host-sid=', ''), { mode: 0o600 });
process.stdout.write(`notion live server on :${PORT}: user ${s.id}, session written to ${cookieFile}\n`);
