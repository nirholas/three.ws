// The public report form (/report): one queue for everything a person may ask
// three.ws to take down, look into, or do with their personal data.
//
// Anyone may file, with no account. Every report gets a reference, a deadline
// and a decision with its reason, which the reporter can read back at
// /report?ref=... and which is emailed when they left an address. Why each rule
// exists, with the laws behind the deadlines: docs/reporting.md.
//
// Only an operator acts, from a terminal on the server: `npm run reports`
// (scripts/safety-reports.mjs). There is no admin endpoint to attack.
//
// Report text is written by strangers. It is stored and shown to an operator,
// and never executed, fed to a model or treated as an instruction. Alerts carry
// the reference and the kind only: an intimate image report must not put the
// image's address or the person's name in a chat channel.

import { createHash, randomBytes } from 'node:crypto';
import { sql } from './db.js';
import { sendOpsAlert } from './alerts.js';
import { sendEmail } from './email.js';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/**
 * What can be filed, when the operator is reminded about it, and how loudly.
 *
 * Only two of these times are the law's: 48 hours for an intimate image (47
 * U.S.C. 223a), and the privacy windows below. The others are reminders to
 * ourselves, and are never shown to the reporter as a promise (publicDueAt).
 */
export const REPORT_KINDS = Object.freeze({
	intimate_image: { title: 'Intimate image shared without consent', dueMs: 48 * HOUR, severity: 'critical', urlRequired: true },
	child_safety: { title: 'Child safety', dueMs: 24 * HOUR, severity: 'critical', urlRequired: true },
	illegal: { title: 'Illegal content', dueMs: 7 * DAY, severity: 'warn', urlRequired: true },
	likeness: { title: 'My face, voice or name used without permission', dueMs: 7 * DAY, severity: 'warn', urlRequired: true },
	rules: { title: 'Breaks the Content Policy', dueMs: 14 * DAY, severity: 'warn', urlRequired: true },
	privacy: { title: 'Privacy request', dueMs: 28 * DAY, severity: 'warn', urlRequired: false },
	// Filed from /withdraw. The refund is due 14 days after we hear of it.
	withdrawal: { title: 'Withdrawal from a purchase', dueMs: 12 * DAY, severity: 'warn', urlRequired: false },
});

/** Privacy requests. One month under GDPR is 28 days at its shortest. */
export const PRIVACY_REQUESTS = Object.freeze({
	access: { title: 'Get a copy of my data', dueMs: 28 * DAY },
	delete: { title: 'Delete my data', dueMs: 28 * DAY },
	correct: { title: 'Correct my data', dueMs: 28 * DAY },
	// California allows 15 business days, which is never less than 19 days.
	opt_out: { title: 'Opt out of sale, sharing or profiling', dueMs: 18 * DAY },
	complaint: { title: 'Complain about how my data was handled', dueMs: 28 * DAY },
});

export const STATUSES = Object.freeze(['open', 'actioned', 'declined']);
export const MAX_URLS = 20;
export const DETAILS_MAX = 4000;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
// Unambiguous alphabet: no 0/O, 1/I/L. 16 characters is 79 bits, so a reference
// cannot be guessed even though reading one needs nothing else.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** A new reference, e.g. "R7KQ-2MXH-9TBV-C4WN". */
export function newReference(bytes = randomBytes) {
	const limit = 256 - (256 % ALPHABET.length);
	let out = '';
	while (out.length < 16) {
		for (const b of bytes(24)) {
			if (b < limit && out.length < 16) out += ALPHABET[b % ALPHABET.length];
		}
	}
	return out.match(/.{4}/g).join('-');
}

/** A reference as someone may type it back, or null. */
export function parseReference(raw) {
	const s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
	if (s.length !== 16 || [...s].some((c) => !ALPHABET.includes(c))) return null;
	return s.match(/.{4}/g).join('-');
}

/** Salted one-way key for whoever filed, so no IP address is stored. */
export function reporterKey(raw) {
	return createHash('sha256').update(`safety-report:v1:${String(raw ?? '')}`).digest('hex').slice(0, 32);
}

function clean(value, max) {
	if (typeof value !== 'string') return '';
	return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '').trim().slice(0, max);
}

/** Addresses of the content: full links, or paths on three.ws. */
export function parseUrls(value) {
	const list = Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/);
	const out = [];
	for (const raw of list) {
		const s = clean(raw, 2000);
		if (!s) continue;
		let url;
		try {
			url = new URL(s.startsWith('/') ? `https://three.ws${s}` : /^https?:\/\//i.test(s) ? s : `https://${s}`);
		} catch {
			return { ok: false, bad: s.slice(0, 80) };
		}
		if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return { ok: false, bad: s.slice(0, 80) };
		if (!out.includes(url.href)) out.push(url.href);
	}
	return { ok: true, urls: out };
}

const fail = (field, message) => ({ ok: false, field, message });

/**
 * Validate a submission.
 * @returns {{ ok: true, report: object } | { ok: false, field: string, message: string }}
 */
export function normalizeReport(body) {
	const b = body && typeof body === 'object' ? body : {};
	if (typeof b.kind !== 'string' || !Object.hasOwn(REPORT_KINDS, b.kind)) {
		return fail('kind', 'Choose what you are reporting.');
	}
	const spec = REPORT_KINDS[b.kind];
	const request = b.kind === 'privacy' ? b.request : null;
	if (b.kind === 'privacy' && (typeof request !== 'string' || !Object.hasOwn(PRIVACY_REQUESTS, request))) {
		return fail('request', 'Choose what you want us to do with your data.');
	}

	const parsed = parseUrls(b.urls);
	if (!parsed.ok) return fail('urls', `"${parsed.bad}" is not a link we can open. Paste the address from your browser.`);
	if (parsed.urls.length > MAX_URLS) return fail('urls', `Send up to ${MAX_URLS} links in one report. You can file another for the rest.`);
	if (spec.urlRequired && !parsed.urls.length) {
		return fail('urls', 'Paste at least one link to the content, so we can find it.');
	}

	const details = clean(b.details, DETAILS_MAX);
	const contact = clean(b.contact, 200);
	if (contact && !EMAIL.test(contact)) return fail('contact', 'That does not look like an email address.');
	const signedName = clean(b.signed_name, 200);
	const goodFaith = b.good_faith === true;

	if (b.kind === 'intimate_image') {
		// The four things the law says a valid request contains. Details stay
		// optional: nobody has to describe what happened to them.
		if (!contact) return fail('contact', 'Leave an email address, so we can tell you when it is removed.');
		if (!signedName) return fail('signed_name', 'Type your name as your signature.');
		if (!goodFaith) return fail('good_faith', 'Confirm that the image was shared without consent.');
	}
	if (b.kind === 'illegal') {
		if (details.length < 10) return fail('details', 'Say what is illegal about it, and in which country if you know.');
		if (!goodFaith) return fail('good_faith', 'Confirm that what you wrote is accurate, as far as you know.');
	}
	if ((b.kind === 'likeness' || b.kind === 'rules') && details.length < 10) {
		return fail('details', 'Tell us in a sentence or two what is wrong, so a person can act on it.');
	}
	if (b.kind === 'privacy') {
		if (!contact) return fail('contact', 'Leave an email address, so we can answer you.');
		if ((request === 'correct' || request === 'complaint') && details.length < 10) {
			return fail('details', request === 'correct' ? 'Say what is wrong and what it should be.' : 'Tell us what happened.');
		}
	}

	if (b.kind === 'withdrawal') {
		// The receipt has to repeat these two back to an address nobody has
		// confirmed, so they may hold nothing that could pass for a link.
		if (!signedName) return fail('signed_name', 'Type your name.');
		if (!/^[\p{L}\p{M}\s'\u2019.-]{1,120}$/u.test(signedName) || /\.\S/.test(signedName)) {
			return fail('signed_name', 'Use letters only in your name.');
		}
		if (!/^[\p{L}\p{N}\s#:,-]{3,200}$/u.test(details)) {
			return fail('details', 'Say what you bought: the plan and date, or the transaction signature. Letters and numbers only.');
		}
		if (!contact) return fail('contact', 'Leave an email address, so we can send your confirmation.');
	}

	return {
		ok: true,
		report: {
			kind: b.kind,
			request,
			urls: parsed.urls,
			details,
			contact: contact || null,
			signedName: signedName || null,
			onBehalf: b.on_behalf === true,
			goodFaith,
		},
	};
}

/** When a report must be finished. */
export function dueAt({ kind, request }, now = Date.now()) {
	const ms = kind === 'privacy' ? PRIVACY_REQUESTS[request].dueMs : REPORT_KINDS[kind].dueMs;
	return new Date(now + ms);
}

/** The deadline a reporter is told: only where the law sets a fixed time. */
export function publicDueAt({ kind }, due) {
	return kind === 'intimate_image' ? due : null;
}

/** "Privacy request: delete my data", "Child safety". */
export function reportTitle({ kind, request }) {
	if (kind === 'privacy') return `Privacy request: ${PRIVACY_REQUESTS[request].title}`;
	return REPORT_KINDS[kind].title;
}

const when = (d) => `${new Date(d).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function page(lines) {
	const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	return `<div style="font:16px/1.6 system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">${lines
		.map((l) => `<p>${esc(l).replace(/\n/g, '<br>')}</p>`)
		.join('')}</div>`;
}

// Except for a withdrawal, where the law wants its content confirmed, neither
// email repeats the reporter's words or links: a shared inbox or a
// preview on a lock screen must not give away what was reported. The receipt
// also goes to an address nobody has confirmed, so it carries no text a sender
// could use to write to a stranger.
export function renderReceipt({ ref, kind, request, due, signedName, details, receivedAt = Date.now() }) {
	if (kind === 'withdrawal') {
		const lines = [
			'We received your withdrawal from a purchase at three.ws.',
			`Name: ${signedName}\nPurchase: ${details}\nReceived: ${when(receivedAt)}`,
			`Your reference: ${ref}`,
			'We will refund you within 14 days. If the service had already started at your request, we keep the share for the part you used.',
			'If you did not send this, someone typed your address by mistake. You can ignore it.',
		];
		return { subject: `We received your withdrawal (${ref})`, text: lines.join('\n\n'), html: page(lines) };
	}
	const expect =
		kind === 'intimate_image'
			? `We will finish by ${when(due)}.`
			: kind === 'privacy'
				? `We will ${request === 'opt_out' ? 'act on it within 15 business days' : 'answer within one month'}.`
				: 'We will review it and email you the outcome.';
	const lines = [
		'We received your report to three.ws.',
		`Your reference: ${ref}`,
		expect,
		`Check it at any time: https://three.ws/report?ref=${ref}`,
		'If you did not send this, someone typed your address by mistake. You can ignore it.',
	];
	return { subject: `We received your report (${ref})`, text: lines.join('\n\n'), html: page(lines) };
}

export function renderDecision({ ref, status, decision }) {
	const lines = [
		`We finished reviewing your report ${ref}.`,
		status === 'actioned' ? 'Result: we acted on it.' : 'Result: we did not act on it.',
		`Why: ${decision}`,
		'If you disagree, reply to this email. You can also complain to the ' +
			'authority for your country: for privacy, your data protection authority; in the EU, for content, your Digital Services Coordinator.',
	];
	return { subject: `Decision on your report (${ref})`, text: lines.join('\n\n'), html: page(lines) };
}

/**
 * Store a report, alert the operator and send the receipt.
 * @returns {Promise<{ ref: string, due_at: Date|null }>}
 */
export async function fileReport(report, { key, country = null, alert = sendOpsAlert, mail = sendEmail, now = Date.now() } = {}) {
	const ref = newReference();
	const due = dueAt(report, now);
	await sql`
		insert into safety_reports
			(ref, kind, request, urls, details, contact, signed_name, on_behalf, good_faith, country, reporter_key, due_at)
		values (${ref}, ${report.kind}, ${report.request}, ${report.urls}, ${report.details}, ${report.contact},
			${report.signedName}, ${report.onBehalf}, ${report.goodFaith}, ${country}, ${key}, ${due})
	`;
	await alert(
		`${{ privacy: 'Privacy request', withdrawal: 'Purchase' }[report.kind] ?? 'Safety report'}: ${reportTitle(report)}`,
		`Reference ${ref}\nFinish by ${when(due)}\nOpen it on the server: npm run reports -- show ${ref}`,
		{ signature: `safety_report:${ref}`, severity: REPORT_KINDS[report.kind].severity },
	);
	if (report.contact) {
		// A lost receipt must not lose the report: it is stored and alerted above.
		await mail({ to: report.contact, ...renderReceipt({ ref, due, receivedAt: now, ...report }) }).catch(() => {});
	}
	return { ref, due_at: publicDueAt(report, due) };
}

/** What the holder of a reference may see: nothing that identifies anyone. */
export async function reportStatus(ref) {
	const [row] = await sql`
		select ref, kind, request, status, decision, due_at, created_at, reviewed_at
		from safety_reports where ref = ${ref} limit 1
	`;
	return row ? { ...row, due_at: publicDueAt(row, row.due_at), title: reportTitle(row) } : null;
}

/** Reports for the operator: open ones by deadline, closed ones newest first. */
export async function listReports({ status = 'open', limit = 50 } = {}) {
	const n = Math.min(Math.max(Number(limit) || 50, 1), 500);
	return status === 'open'
		? sql`select * from safety_reports where status = 'open' order by due_at asc limit ${n}`
		: sql`select * from safety_reports where ${status} = 'all' or status = ${status} order by created_at desc limit ${n}`;
}

export async function getReport(ref) {
	const [row] = await sql`select * from safety_reports where ref = ${ref} limit 1`;
	return row ?? null;
}

/**
 * Close an open report with a reason, and tell the reporter.
 * @returns {Promise<null | { report: object, emailed: boolean }>} null when no open report has that reference
 */
export async function decideReport({ ref, status, decision, reviewedBy, mail = sendEmail }) {
	if (status !== 'actioned' && status !== 'declined') throw new Error('status must be actioned or declined');
	const reason = clean(decision, 2000);
	if (reason.length < 10) throw new Error('a decision needs a reason the reporter will understand');
	const [row] = await sql`
		update safety_reports
		set status = ${status}, decision = ${reason}, reviewed_by = ${reviewedBy}, reviewed_at = now()
		where ref = ${ref} and status = 'open'
		returning *
	`;
	if (!row) return null;
	let emailed = false;
	if (row.contact) {
		const sent = await mail({ to: row.contact, ...renderDecision({ ref, status, decision: reason }) }).catch(() => null);
		emailed = Boolean(sent && !sent.skipped && !sent.error);
	}
	return { report: row, emailed };
}

/**
 * Warn the operator about open reports that are due within 12 hours or overdue,
 * at most once every 12 hours each. Called by the content-safety sweep.
 */
export async function warnDueReports({ alert = sendOpsAlert } = {}) {
	const rows = await sql`
		update safety_reports set warned_at = now()
		where status = 'open' and due_at < now() + interval '12 hours'
			and (warned_at is null or warned_at < now() - interval '12 hours')
		returning ref, kind, request, due_at
	`;
	for (const r of rows) {
		const late = new Date(r.due_at).getTime() < Date.now();
		await alert(
			late ? 'Safety report is OVERDUE' : 'Safety report is due within 12 hours',
			`${reportTitle(r)}\nReference ${r.ref}\n${late ? 'Was due' : 'Due'} ${when(r.due_at)}\nOpen it on the server: npm run reports -- show ${r.ref}`,
			{ signature: `safety_report_due:${r.ref}:${late ? 'late' : 'soon'}`, severity: 'critical' },
		);
	}
	return rows.length;
}
