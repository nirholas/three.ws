#!/usr/bin/env node
// Hide or restore a prop in the public /forged gallery, from a workstation
// (api/_lib/forged-feed.js, docs/forged.md "Moderation").
//
// There is deliberately no admin page or admin HTTP endpoint for this: an
// operator acts here, with their own gcloud login, so the public server exposes
// nothing that can hide or restore a prop.
//
//   npm run forged:moderate -- --prod-env                              list hidden props
//   npm run forged:moderate -- --prod-env hide <prop-id> --reason "<why>"
//   npm run forged:moderate -- --prod-env unhide <prop-id>
//
// A hidden prop leaves the feed, every category and search, the counts, and
// every cached page at once: the hide bumps the feed's cache generation in the
// shared cache. The row and its payment receipt are kept, so a hide can always
// be undone.
//
// --prod-env  read DATABASE_URL and the shared cache credentials from the
//             three-ws-api Cloud Run service into this process only
//             (scripts/lib/cloud-run-env.mjs); nothing is written to disk.
//             Without it the script uses its own environment.
//
// Prompts were written by a bot from a catalog, but they are printed as data
// and never acted on.
//
// Exit codes: 0 ok; 1 no prop with that id; 2 usage error.

import { SERVICE, loadCloudRunEnv } from './lib/cloud-run-env.mjs';

function usage(msg) {
	if (msg) console.error(`forged-moderate: ${msg}`);
	console.error('Usage: npm run forged:moderate -- [--prod-env] [--limit N]');
	console.error('       npm run forged:moderate -- [--prod-env] hide <prop-id> --reason "<why>"');
	console.error('       npm run forged:moderate -- [--prod-env] unhide <prop-id>');
	process.exit(2);
}

function parseArgs(argv) {
	const out = { prodEnv: false, limit: 50, action: null, id: null, reason: null };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => (i + 1 < argv.length ? argv[++i] : usage(`${a} needs a value`));
		if (a === '--prod-env') out.prodEnv = true;
		else if (a === '--limit') out.limit = Number(next());
		else if (a === '--reason') out.reason = next();
		else if (a === 'hide' || a === 'unhide') {
			out.action = a;
			out.id = next().trim();
		} else usage(`unknown argument ${a}`);
	}
	if (!Number.isInteger(out.limit) || out.limit < 1 || out.limit > 500) usage('--limit must be 1 to 500');
	if (out.action) {
		if (!/^\d{1,18}$/.test(out.id)) usage(`${out.action} needs a prop id (the number in the feed's "id")`);
		if (out.action === 'hide' && !out.reason?.trim()) usage('hide needs --reason "<why it comes down>"');
	}
	return out;
}

// Untrusted text: strip control characters (terminal escapes included).
function safe(text, max = 200) {
	return String(text ?? '')
		.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
		.slice(0, max);
}

const opts = parseArgs(process.argv.slice(2));
if (opts.prodEnv) {
	const n = loadCloudRunEnv({
		wanted: /^(DATABASE_URL|UPSTASH_REDIS_REST_(URL|TOKEN)|(three_)?KV_REST_API_(URL|TOKEN))$/,
		required: ['DATABASE_URL'],
	});
	console.log(`loaded ${n} production env vars from ${SERVICE} (in memory only)`);
}
if (!process.env.DATABASE_URL) usage('DATABASE_URL is not set (pass --prod-env)');

// Imported after the env is in place: db.js and cache.js read it at load time.
const { hideForgedProp, unhideForgedProp, listHiddenForgedProps } = await import('../api/_lib/forged-feed.js');
const { cacheBackend } = await import('../api/_lib/cache.js');

const shared = cacheBackend() !== 'memory';
if (opts.action && !shared) {
	console.warn('note: no shared cache configured here, so cached feed pages expire on their own within 20 seconds.');
}

if (opts.action === 'hide') {
	const ok = await hideForgedProp(opts.id, opts.reason.trim());
	if (!ok) {
		console.error(`no prop with id ${opts.id}`);
		process.exit(1);
	}
	console.log(`hidden prop ${opts.id}${shared ? '; every cached feed page was invalidated' : ''}`);
} else if (opts.action === 'unhide') {
	const ok = await unhideForgedProp(opts.id);
	if (!ok) {
		console.error(`no prop with id ${opts.id}`);
		process.exit(1);
	}
	console.log(`restored prop ${opts.id}`);
} else {
	const rows = await listHiddenForgedProps(opts.limit);
	if (!rows.length) console.log('no hidden props');
	for (const r of rows) {
		console.log(`${r.id}  ${safe(r.category, 20)}  hidden ${new Date(r.hidden_at).toISOString()}`);
		console.log(`    prompt: ${safe(r.prompt)}`);
		console.log(`    reason: ${safe(r.hidden_reason) || '(none)'}`);
		console.log(`    restore: npm run forged:moderate -- --prod-env unhide ${r.id}`);
	}
}
