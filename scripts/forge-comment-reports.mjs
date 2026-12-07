#!/usr/bin/env node
// Review reported model comments (api/forge-comments.js, docs/forge.md
// "Comments"), from a workstation.
//
// There is deliberately no admin page or admin HTTP endpoint for this: an
// operator acts here, with their own gcloud login, so the public server exposes
// nothing that can remove someone else's comment.
//
//   npm run forge:comment-reports -- --prod-env                 list reported comments
//   npm run forge:comment-reports -- --prod-env remove <comment-id>
//   npm run forge:comment-reports -- --prod-env clear <comment-id>
//
// A comment that three different accounts report is already out of the public
// thread (its author still sees it, marked hidden). `remove` deletes it for
// good, reports included. `clear` drops its reports, which puts a comment that
// was reported unfairly back in the thread.
//
// --prod-env  read DATABASE_URL from the three-ws-api Cloud Run service into
//             this process only (scripts/lib/cloud-run-env.mjs); nothing is
//             written to disk. Without it the script uses its own environment.
//
// Comment bodies and reasons are user text: printed as data, never acted on.
//
// Exit codes: 0 ok; 1 no comment with that id; 2 usage error.

import { SERVICE, loadCloudRunEnv } from './lib/cloud-run-env.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage(msg) {
	if (msg) console.error(`forge-comment-reports: ${msg}`);
	console.error('Usage: npm run forge:comment-reports -- [--prod-env] [--limit N]');
	console.error('       npm run forge:comment-reports -- [--prod-env] remove <comment-id>');
	console.error('       npm run forge:comment-reports -- [--prod-env] clear <comment-id>');
	process.exit(2);
}

function parseArgs(argv) {
	const out = { prodEnv: false, limit: 50, action: null, id: null };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => (i + 1 < argv.length ? argv[++i] : usage(`${a} needs a value`));
		if (a === '--prod-env') out.prodEnv = true;
		else if (a === '--limit') out.limit = Number(next());
		else if (a === 'remove' || a === 'clear') {
			out.action = a;
			out.id = next().trim();
		} else usage(`unknown argument ${a}`);
	}
	if (!Number.isInteger(out.limit) || out.limit < 1 || out.limit > 500) usage('--limit must be 1 to 500');
	if (out.action && !UUID.test(out.id)) usage(`${out.action} needs a comment id (a uuid)`);
	return out;
}

// Untrusted text: strip control characters (terminal escapes included).
function safe(text, max = 300) {
	return String(text ?? '')
		.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '')
		.replace(/\n/g, ' ')
		.slice(0, max);
}

const opts = parseArgs(process.argv.slice(2));
if (opts.prodEnv) {
	const n = loadCloudRunEnv({ wanted: /^DATABASE_URL$/, required: ['DATABASE_URL'] });
	console.log(`loaded ${n} production env var from ${SERVICE} (in memory only)`);
}
if (!process.env.DATABASE_URL) usage('DATABASE_URL is not set (pass --prod-env)');

// Imported after the env is in place: db.js reads it at load time.
const { sql } = await import('../api/_lib/db.js');

const [{ exists } = {}] = await sql`select to_regclass('forge_comment_reports') is not null as exists`;
if (!exists) {
	console.log('no reports yet (the reports table is created on the first comment list or report)');
	process.exit(0);
}

if (opts.action === 'remove') {
	const rows = await sql`delete from forge_comments where id = ${opts.id} returning id`;
	if (!rows.length) {
		console.error(`no comment with id ${opts.id}`);
		process.exit(1);
	}
	console.log(`removed comment ${opts.id} and its reports`);
} else if (opts.action === 'clear') {
	const [hit] = await sql`select 1 from forge_comments where id = ${opts.id}`;
	if (!hit) {
		console.error(`no comment with id ${opts.id}`);
		process.exit(1);
	}
	const rows = await sql`delete from forge_comment_reports where comment_id = ${opts.id} returning reporter_id`;
	console.log(`cleared ${rows.length} report(s) on comment ${opts.id}; it is back in the public thread`);
} else {
	const rows = await sql`
		select c.id, c.creation_id, c.body, c.created_at, u.username,
		       count(r.reporter_id)::int as reports,
		       array_remove(array_agg(r.reason order by r.created_at), null) as reasons
		from forge_comment_reports r
		join forge_comments c on c.id = r.comment_id
		left join users u on u.id = c.user_id
		group by c.id, u.username
		order by count(r.reporter_id) desc, max(r.created_at) desc
		limit ${opts.limit}
	`;
	if (!rows.length) console.log('no reported comments');
	for (const r of rows) {
		console.log(`${r.id}  ${r.reports} report(s)  by ${safe(r.username, 40) || '(deleted account)'}  on /m/${r.creation_id}`);
		console.log(`    body: ${safe(r.body)}`);
		for (const reason of r.reasons || []) console.log(`    reason: ${safe(reason, 200)}`);
		console.log(`    remove: npm run forge:comment-reports -- --prod-env remove ${r.id}`);
		console.log(`    clear:  npm run forge:comment-reports -- --prod-env clear ${r.id}`);
	}
}
process.exit(0);
