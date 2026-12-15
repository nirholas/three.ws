#!/usr/bin/env node
// Work the queue behind /report: content reports and privacy requests.
// Guide, with what to do for each kind: docs/reporting.md.
//
//   npm run reports                                    open reports, most urgent first
//   npm run reports -- --status all --limit 200        open, actioned, declined or all
//   npm run reports -- show <ref>                      everything in one report
//   npm run reports -- close <ref> --did "<what you did and why>"
//   npm run reports -- close <ref> --declined "<why nothing was done>"
//
// On the production server:
//   sudo docker exec -it app node scripts/safety-reports.mjs show <ref>
//
// Closing a report emails the reporter the reason you give, when they left an
// address, so write it for them. It does not remove anything by itself: take the
// content down first (npm run forge:takedown for a 3D model).
//
// There is no admin page for this queue on purpose: the public server exposes
// nothing that can read or close a report. Report text was written by strangers.
// It is printed as data and never acted on.
//
// Exit codes: 0 ok, 1 no such open report, 2 usage error.

import os from 'node:os';

function usage(msg) {
	if (msg) console.error(`reports: ${msg}`);
	console.error('Usage: npm run reports -- [--status open|actioned|declined|all] [--limit N]');
	console.error('       npm run reports -- show <ref>');
	console.error('       npm run reports -- close <ref> --did "<what you did and why>" | --declined "<why not>"');
	process.exit(2);
}

const STATUSES = ['open', 'actioned', 'declined', 'all'];
const opts = { cmd: 'list', ref: null, status: 'open', limit: 50, outcome: null, reason: null };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	const next = () => (i + 1 < argv.length ? argv[++i] : usage(`${a} needs a value`));
	if (a === 'show' || a === 'close') [opts.cmd, opts.ref] = [a, next()];
	else if (a === '--status') opts.status = next();
	else if (a === '--limit') opts.limit = Number(next());
	else if (a === '--did' || a === '--declined') {
		if (opts.outcome) usage('give one of --did or --declined');
		[opts.outcome, opts.reason] = [a === '--did' ? 'actioned' : 'declined', next()];
	} else usage(`unknown argument ${a}`);
}
if (!STATUSES.includes(opts.status)) usage(`--status must be one of ${STATUSES.join(', ')}`);
if (!Number.isInteger(opts.limit) || opts.limit < 1 || opts.limit > 500) usage('--limit must be 1 to 500');
if (opts.cmd === 'close' && (opts.reason || '').trim().length < 10) usage('close needs --did or --declined with a reason the reporter will understand');
if (!process.env.DATABASE_URL) usage('DATABASE_URL is not set (on the server, run it inside the app container)');

// Imported after the environment check: db.js reads it at load time.
const { decideReport, getReport, listReports, parseReference, reportTitle } = await import('../api/_lib/safety-reports.js');

// Strip control characters (terminal escapes included) from what strangers wrote.
const safe = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
const stamp = (d) => `${new Date(d).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
function left(r) {
	const h = Math.round((new Date(r.due_at) - Date.now()) / 3600_000);
	if (h < 0) return `OVERDUE by ${-h}h`;
	return h < 72 ? `${h}h left` : `${Math.round(h / 24)}d left`;
}

const ref = opts.ref ? parseReference(opts.ref) : null;
if (opts.ref && !ref) usage(`"${safe(opts.ref)}" is not a report reference`);

if (opts.cmd === 'close') {
	const out = await decideReport({ ref, status: opts.outcome, decision: opts.reason, reviewedBy: `cli:${os.userInfo().username}` });
	if (!out) {
		console.error(`no open report ${ref} (already closed, or a wrong reference)`);
		process.exit(1);
	}
	console.log(`${ref} closed as ${opts.outcome}.`);
	if (!out.report.contact) console.log('The reporter left no address. They can read the decision at /report.');
	else console.log(out.emailed ? 'The reporter was emailed the decision.' : 'The decision email was NOT sent (check RESEND_API_KEY). They can still read it at /report.');
	process.exit(0);
}

if (opts.cmd === 'show') {
	const r = await getReport(ref);
	if (!r) {
		console.error(`no report ${ref}`);
		process.exit(1);
	}
	const line = (k, v) => v && console.log(`${k.padEnd(11)}${safe(v)}`);
	line('reference', r.ref);
	line('about', reportTitle(r));
	line('status', r.status === 'open' ? `open, ${left(r)} (finish by ${stamp(r.due_at)})` : `${r.status} ${stamp(r.reviewed_at)} by ${r.reviewed_by}`);
	line('sent', stamp(r.created_at));
	line('country', r.country);
	line('contact', r.contact);
	line('signed', r.signed_name && `${r.signed_name}${r.on_behalf ? ' (for someone else)' : ''}`);
	for (const u of r.urls) line('link', u);
	if (r.details) console.log(`\n${String(r.details).split('\n').map((l) => `  ${safe(l)}`).join('\n')}`);
	if (r.decision) console.log(`\ndecision   ${safe(r.decision)}`);
	if (r.status === 'open') console.log(`\nclose it:  npm run reports -- close ${r.ref} --did "<what you did and why>"`);
	process.exit(0);
}

const rows = await listReports({ status: opts.status, limit: opts.limit });
if (!rows.length) console.log(opts.status === 'open' ? 'No open reports.' : 'No reports match.');
for (const r of rows) {
	console.log(`${r.ref}  ${(r.status === 'open' ? left(r) : r.status).padEnd(16)}  ${reportTitle(r)}${r.country ? `  [${r.country}]` : ''}`);
}
process.exit(0);
