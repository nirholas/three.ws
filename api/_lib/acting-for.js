// Acting for an X user: one service credential, many people behind it.
//
// The "Forge in X Chat" bot answers X users in their DMs. It holds ONE three.ws
// API key, owned by a bot service account, and makes models for many X users
// with it. Without more, every model would look like the bot's own: no way to
// cap one X user's use, list what one person made, delete only their models, or
// hand the models over when that person later signs in.
//
// So a service account may name the person it is acting for on each request:
//
//   x-three-acting-for: x:<numeric X user id, 1 to 20 digits>
//
// Rules, in this order:
//   1. The header is honoured only from an API key or OAuth bearer of an
//      account listed in FORGE_SERVICE_ACCOUNT_IDS (comma-separated user ids).
//      Anyone else who sends it gets 403 acting_for_not_allowed. A cookie
//      session never qualifies, even an allowlisted account's own (a browser
//      cannot be tricked into speaking for someone), and neither does the
//      platform secret path (x-forge-seed), which names its person its own way.
//   2. An allowlisted caller with a malformed value gets 400 invalid_acting_for.
//      Authorisation comes first so a stranger learns nothing about the format.
//   3. The subject is recorded on every creation the request writes
//      (forge_creations.acting_for), the request draws from a per-subject daily
//      bucket on top of the account's own limits, and the account keeps
//      ownership: the creation is the service account's, born unlisted.
//
// The subject is a claim the bot makes, not a proof. What makes it safe is that
// only an allowlisted service can make it, and that nothing it unlocks reaches
// past that service's own rows: listing and deleting are scoped to rows the
// caller owns, and the only way a row ever leaves the service account is
// /api/forge/claim-x, which reads the X id from the claimer's own verified X
// sign-in, never from a request.
//
// Callers: creator-account.js requireCreator (every creation surface),
// api/forge-creation.js (DELETE), api/forge/acting-for.js (listing),
// api/forge.js (attribution and the per-subject bucket), and
// forge-idempotency.js (keys are scoped to the subject).

import { isValidSubject } from './acting-for-subject.js';
import { json } from './http.js';
import { limits } from './rate-limit.js';

export { isValidSubject };

export const ACTING_FOR_HEADER = 'x-three-acting-for';
export const ACTING_FOR_NOT_ALLOWED = 'acting_for_not_allowed';
export const INVALID_ACTING_FOR = 'invalid_acting_for';
export const SUBJECT_QUOTA_EXCEEDED = 'subject_quota_exceeded';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_SUBJECT_DAILY = 10;

/**
 * The allowlisted service account ids, read on every call so a changed env
 * takes effect without a restart in tests and scripts. Entries that are not a
 * user id (users.id is a uuid) are ignored, so a stray space or a username
 * pasted by mistake can never widen the list. Lowercased for comparison.
 * @returns {Set<string>}
 */
export function serviceAccountIds() {
	const raw = String(process.env.FORGE_SERVICE_ACCOUNT_IDS || '');
	const out = new Set();
	for (const part of raw.split(',')) {
		const id = part.trim();
		if (UUID_RE.test(id)) out.add(id.toLowerCase());
	}
	return out;
}

/** Is this user id one of the allowlisted service accounts? */
export function isServiceAccount(userId) {
	if (typeof userId !== 'string' || !userId) return false;
	return serviceAccountIds().has(userId.toLowerCase());
}

/**
 * Is the resolved caller an allowlisted service account speaking through a
 * bearer credential (API key or OAuth access token)? `who` is what
 * resolveCreator / requireCreator return. A session user has no `source`, a
 * platform job's named person has source 'platform': neither qualifies.
 */
export function isServiceCaller(who) {
	const user = who?.user;
	return Boolean(user && user.source === 'bearer' && isServiceAccount(String(user.id)));
}

function rawHeader(req) {
	const raw = req?.headers?.[ACTING_FOR_HEADER];
	// Node joins a repeated custom header with ", ", which the format check
	// rejects; an array (some test harnesses, some proxies) is the same refusal.
	if (Array.isArray(raw)) return raw.length ? raw.join(', ') : '';
	return raw;
}

/** Whether the request carries the header at all (even an empty one). */
export function hasActingForHeader(req) {
	const raw = rawHeader(req);
	return raw !== undefined && raw !== null;
}

/**
 * Decide the header for a resolved caller. Cached on the request, so every
 * helper the handler calls afterwards agrees with the first decision.
 *
 * @param {object} req
 * @param {{ user?: { id: string, source?: string } | null, platform?: boolean } | null} who
 * @returns {{ subject: string | null } | { error: { status: number, code: string, message: string } }}
 */
export function actingForVerdict(req, who) {
	if (req && req.__twxActingFor) return req.__twxActingFor;
	let verdict;
	if (!hasActingForHeader(req)) {
		verdict = { subject: null };
	} else if (!isServiceCaller(who)) {
		verdict = {
			error: {
				status: 403,
				code: ACTING_FOR_NOT_ALLOWED,
				message: `${ACTING_FOR_HEADER} is only accepted from an allowlisted service account's API key.`,
			},
		};
	} else {
		const value = String(rawHeader(req)).trim();
		verdict = isValidSubject(value)
			? { subject: value }
			: {
					error: {
						status: 400,
						code: INVALID_ACTING_FOR,
						message: `${ACTING_FOR_HEADER} must be x:<numeric X user id> (1 to 20 digits).`,
					},
				};
	}
	if (req) req.__twxActingFor = verdict;
	return verdict;
}

/** Send the verdict's error. */
export function sendActingForError(res, verdict) {
	const { status, code, message } = verdict.error;
	return json(res, status, { error: code, message }, { 'cache-control': 'no-store' });
}

/**
 * The subject this request acts for, once actingForVerdict has run (null when
 * it has not, when there is no header, or when the header was refused).
 */
export function actingForOf(req) {
	const v = req?.__twxActingFor;
	return v && !v.error ? v.subject : null;
}

// ── Per-subject daily bucket ────────────────────────────────────────────────

/** FORGE_X_SUBJECT_DAILY, floored at 1, default 10. */
export function subjectDailyLimit() {
	const n = Math.floor(Number(process.env.FORGE_X_SUBJECT_DAILY));
	return Number.isFinite(n) && n >= 1 ? n : DEFAULT_SUBJECT_DAILY;
}

/** The UTC calendar day of a time, as YYYY-MM-DD. PURE. */
export function utcDay(at = new Date()) {
	const d = at instanceof Date ? at : new Date(at);
	return d.toISOString().slice(0, 10);
}

/** Whole seconds until the next UTC midnight, at least 1. PURE. */
export function secondsUntilUtcMidnight(now = Date.now()) {
	const d = new Date(now);
	const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
	return Math.max(1, Math.ceil((next - now) / 1000));
}

/**
 * The bucket id one subject's generations count against on one UTC day. The
 * day is part of the id, so the allowance resets at UTC midnight whatever the
 * limiter's own window is, and a refund that lands after midnight can never
 * spill into the new day's bucket. PURE.
 */
export function subjectBucketId(subject, at = new Date()) {
	return `${subject}:${utcDay(at)}`;
}

/**
 * Charge one generation to the subject's bucket for today.
 * @returns {Promise<{ ok: true, bucketId: string } | { ok: false, bucketId: string, limit: number, retryAfter: number }>}
 */
export async function chargeSubjectGeneration(subject, now = Date.now()) {
	const bucketId = subjectBucketId(subject, new Date(now));
	const limit = subjectDailyLimit();
	const rl = await limits.forgeSubjectDaily(bucketId, limit);
	if (rl?.success) return { ok: true, bucketId };
	return { ok: false, bucketId, limit, retryAfter: secondsUntilUtcMidnight(now) };
}

/** Give one generation back to a bucket charged by chargeSubjectGeneration. */
export function refundSubjectGeneration(bucketId) {
	return limits.forgeSubjectDailyRefund(bucketId, subjectDailyLimit());
}

/** The 429 a request over its subject's daily allowance gets. */
export function subjectQuotaExceeded(res, { subject, limit, retryAfter }, send = json) {
	const resetsAt = new Date(Date.now() + retryAfter * 1000).toISOString();
	return send(
		res,
		429,
		{
			error: SUBJECT_QUOTA_EXCEEDED,
			message: `This X user has used today's ${limit} generations. The allowance resets at 00:00 UTC.`,
			subject,
			limit,
			retry_after: retryAfter,
			resets_at: resetsAt,
		},
		{ 'retry-after': String(retryAfter), 'cache-control': 'no-store' },
	);
}
