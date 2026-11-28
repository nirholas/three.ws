#!/usr/bin/env node
// Live check for the GDPR account rights (docs/account-deletion.md): the data
// export, the 30-day purge and the processor-erasure queue, run against the
// full production schema (api/_lib/schema.sql plus every migration) on a
// throwaway in-process Postgres (scripts/lib/isolated-db.mjs). Production data
// is never read or written.
//
//   node scripts/account-rights-live-check.mjs
//       Exports a seeded account over every real table, checks the file is
//       complete valid JSON with no credential leaked, then backdates the
//       account past the window, purges it, and checks that every table the
//       purge touched was in the export and that a PostHog erasure is queued.
//
//   PORT=3341 node scripts/account-rights-live-check.mjs --serve --cookie-file <path>
//       Runs the checks, then seeds a second account, writes its session
//       token to --cookie-file (mode 0600, never printed) and starts the real
//       server/index.mjs on that database, so /settings can be driven in a
//       browser through `DEV_API_PROXY=http://localhost:3341 npm run dev`.

import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const serve = args.includes('--serve');
const cookieFile = args.includes('--cookie-file') ? args[args.indexOf('--cookie-file') + 1] : null;
if (serve && !cookieFile) {
	process.stderr.write('usage: account-rights-live-check.mjs [--serve --cookie-file <path>]\n');
	process.exit(2);
}

process.env.DATABASE_URL = 'postgres://isolated.invalid/isolated';
process.env.JWT_SECRET ||= randomBytes(32).toString('hex');
for (const v of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'REDIS_URL', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'RESEND_API_KEY', 'POSTHOG_PERSONAL_API_KEY', 'POSTHOG_PROJECT_ID']) {
	delete process.env[v];
}

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { prepareAccountExport, streamAccountExport, WITHHELD } = await import('../api/_lib/account-export.js');
const { purgeDeletedAccounts } = await import('../api/_lib/account-purge.js');
const { processErasureQueue } = await import('../api/_lib/processor-erasure.js');
const { createSession } = await import('../api/_lib/auth.js');

let failures = 0;
function check(ok, label) {
	process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${label}\n`);
	if (!ok) failures += 1;
}

async function seedAccount(tag) {
	const [user] = await sql`
		insert into users (email, display_name, username, email_verified, password_hash)
		values (${`${tag}@example.invalid`}, ${`Rights ${tag}`}, ${`rights_${tag}`}, true, '$2a$11$isolated.live.check.hash.value')
		returning id
	`;
	await sql`insert into avatars (owner_id, name, slug, storage_key, size_bytes, content_type) values (${user.id}, ${`${tag} knight`}, ${`${tag}-knight`}, ${`u/${tag}/knight.glb`}, 1024, 'model/gltf-binary')`;
	await sql`insert into agent_identities (user_id, name, description) values (${user.id}, ${`${tag} scout`}, 'live check agent')`;
	await sql`insert into api_keys (user_id, name, token_hash, prefix, scope) values (${user.id}, 'live check', ${randomBytes(32).toString('hex')}, 'sk_live_check', 'avatars:read')`;
	await sql`insert into newsletter_subscribers (email, confirm_token) values (${`${tag}@example.invalid`}, ${randomBytes(16).toString('hex')})`;
	const session = await createSession({ userId: user.id, userAgent: 'account-rights-live-check', ip: null, recordActivity: false });
	return { id: user.id, session };
}

async function exportText(userId) {
	const prepared = await prepareAccountExport(userId);
	let text = '';
	for await (const chunk of streamAccountExport(prepared)) text += chunk;
	return { prepared, text };
}

// 1. Export over the full production catalog.
const a = await seedAccount('export');
const { prepared, text } = await exportText(a.id);
let doc = null;
try {
	doc = JSON.parse(text);
} catch {
	/* reported below */
}
check(doc !== null, 'export is valid JSON');
check(doc?.complete === true, `export is complete (${doc?.error ? JSON.stringify(doc.error) : 'no read error'})`);
process.stdout.write(`      ${prepared.sources.length} tables scanned, ${doc?.summary?.tables} with rows, ${doc?.summary?.rows} rows, ${text.length} bytes\n`);
for (const table of ['users', 'avatars', 'agent_identities', 'api_keys', 'sessions', 'newsletter_subscribers']) {
	check((doc?.tables?.[table]?.length || 0) > 0, `export has ${table}`);
}
check(JSON.stringify(doc?.tables?.users?.[0]?.password_hash) === JSON.stringify(WITHHELD), 'password hash withheld');
check(JSON.stringify(doc?.tables?.sessions?.[0]?.token_hash) === JSON.stringify(WITHHELD), 'session token hash withheld');
check(!text.includes('isolated.live.check.hash') && !text.includes(a.session), 'no credential value anywhere in the file');

// 2. Purge the same account and compare coverage.
await sql`update users set deleted_at = now() - interval '31 days' where id = ${a.id}`;
const purge = await purgeDeletedAccounts({ olderThanDays: 30, limit: 5 });
check(purge.purged === 1, `purge removed the account (${purge.failed.length ? JSON.stringify(purge.failed) : "no failure"})`);
const touched = Object.keys(purge.receipts?.[0]?.counts || {}).map((label) => label.split(':')[1]);
const missing = [...new Set(touched)].filter((t) => !(t in (doc?.tables || {})));
check(missing.length === 0, `every table the purge touched was exported${missing.length ? `: missing ${missing.join(', ')}` : ''}`);
const [queued] = await sql`select count(*)::int as n from processor_erasure_requests where processor = 'posthog' and subject = ${a.id}`;
check(queued.n === 1, 'PostHog erasure queued for the purged account');
const queue = await processErasureQueue();
check(queue.configured === false && queue.pending === 1 && queue.failed === 0, 'unconfigured PostHog keeps the request queued');

process.stdout.write(failures ? `\n${failures} check(s) failed\n` : '\nall checks passed\n');
if (!serve) process.exit(failures ? 1 : 0);

// 3. Serve a seeded account for the browser walk-through.
const b = await seedAccount('browser');
writeFileSync(cookieFile, b.session, { mode: 0o600 });
process.stdout.write(`account-rights live server: user ${b.id}, session written to ${cookieFile}\n`);
await import('../server/index.mjs');
