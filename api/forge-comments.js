/**
 * Model comments API: the comment thread on a model detail page (/m/:id).
 *
 *   GET    /api/forge-comments?creation_id=<uuid>&limit=&before=   (list, public)
 *   POST   /api/forge-comments   body { creation_id, body }        (session)
 *   POST   /api/forge-comments   body { action: 'report', comment_id, reason? }  (session)
 *   DELETE /api/forge-comments   body { comment_id }               (author only)
 *
 * Schema: forge_comments (api/_lib/migrations/20260805120000_model_page.sql),
 * modeled on agent_reviews but many-per-user (no UNIQUE constraint) and
 * body-only (no rating; likes live on forge_votes). Reports live in
 * forge_comment_reports, created here once per warm container.
 *
 * Reads are anonymous. Writes require a signed-in session (cookie or Bearer)
 * and CSRF. A new comment passes, in order: the per-network and per-account
 * rate limits, invisible-character stripping (direction overrides, zero-width
 * spaces, control characters), 1 to 2000 characters, at most three links, the
 * deterministic slur pre-filter, and the platform text check (NemoGuard, the
 * same screen publishing uses). The model's creator gets a 'comment' bell.
 *
 * A comment that REPORT_HIDE_THRESHOLD different accounts report leaves the
 * public thread and its count. Its author still sees it, marked hidden. An
 * operator reviews reports with scripts/forge-comment-reports.mjs.
 *
 * Bodies are stored and returned as plain text. Every renderer escapes them
 * and never turns a URL in one into a link (src/model-page.js).
 */

import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { sql } from './_lib/db.js';
import { authenticateBearer, extractBearer, getSessionUser } from './_lib/auth.js';
import { cors, error, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { clientIp, limits } from './_lib/rate-limit.js';
import { requireCsrf } from './_lib/csrf.js';
import { isUuid } from './_lib/validate.js';
import { publishUserEvent } from './_lib/feed.js';
import { containsHateSlur } from './_lib/display-name-safety.js';
import { screenText } from './_lib/content-safety.js';

export const COMMENT_MAX = 2000;
export const COMMENT_MAX_LINKS = 3;
export const REPORT_HIDE_THRESHOLD = 3;

// Characters that change how text displays without being visible: bidi
// overrides and isolates (which can make a comment read differently from what
// it says), zero-width spaces, the BOM, and C0/C1 controls other than tab and
// newline. Zero-width joiners stay: emoji sequences need them.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
export function cleanCommentText(text) {
	return String(text).replace(INVISIBLE, '');
}
const LINK = /(?:\bhttps?:\/\/|\bwww\.)\S+/gi;

const commentSchema = z.object({
	creation_id: z.string().uuid(),
	body: z.preprocess(
		(v) => (typeof v === 'string' ? cleanCommentText(v) : v),
		z.string().trim().min(1, 'comment cannot be empty').max(COMMENT_MAX, `comment too long (${COMMENT_MAX} max)`),
	),
});

const reportSchema = z.object({
	action: z.literal('report'),
	comment_id: z.string().uuid(),
	reason: z.string().trim().max(500, 'reason too long (500 max)').optional(),
});

let reportsReady = null;
function ensureReportsTable() {
	if (!reportsReady) {
		reportsReady = sql`
			CREATE TABLE IF NOT EXISTS forge_comment_reports (
				comment_id  uuid NOT NULL REFERENCES forge_comments(id) ON DELETE CASCADE,
				reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
				reason      text,
				created_at  timestamptz NOT NULL DEFAULT now(),
				PRIMARY KEY (comment_id, reporter_id)
			)
		`.then(() => undefined, (err) => {
			reportsReady = null;
			throw err;
		});
	}
	return reportsReady;
}

async function resolveAuth(req) {
	const session = await getSessionUser(req);
	if (session) return { userId: session.id };
	const bearer = await authenticateBearer(extractBearer(req));
	if (bearer) return { userId: bearer.userId };
	return null;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,DELETE,OPTIONS', credentials: true })) return;
	// method() advertises the real `Allow` header on a 405 (and folds HEAD into
	// GET) rather than answering a bare envelope a client can't act on.
	if (!method(req, res, ['GET', 'POST', 'DELETE'])) return;
	if (req.method === 'GET') return handleList(req, res);
	if (req.method === 'POST') return handleCreate(req, res);
	return handleDelete(req, res);
});

// ── list ─────────────────────────────────────────────────────────────────────

async function handleList(req, res) {
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const url = new URL(req.url, 'http://localhost');
	const creationId = url.searchParams.get('creation_id');
	if (!creationId || !isUuid(creationId)) {
		return error(res, 400, 'validation_error', 'creation_id required');
	}
	const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 30, 1), 100);
	const before = url.searchParams.get('before');
	const beforeTs = before && !Number.isNaN(Date.parse(before)) ? new Date(before) : null;

	const auth = await resolveAuth(req).catch(() => null);

	// A private model has no public thread. Its comments answer exactly like a
	// model with none, so a stranger holding the id learns nothing; the signed-in
	// owner still reads their own thread.
	const [visible] = await sql`
		SELECT user_id, visibility FROM forge_creations WHERE id = ${creationId}
	`;
	if (visible?.visibility === 'private' && !(auth && visible.user_id === auth.userId)) {
		return json(res, 200, { comments: [], total: 0, next: null }, { 'cache-control': 'no-store' });
	}

	await ensureReportsTable();
	const viewer = auth?.userId ?? null;
	// A comment at the report threshold is left out for everyone but its author.
	const rows = await sql`
		SELECT c.id, c.body, c.created_at, c.user_id, u.username, u.display_name, u.avatar_url,
		       (SELECT count(*) FROM forge_comment_reports r WHERE r.comment_id = c.id)::int AS reports
		FROM forge_comments c
		LEFT JOIN users u ON u.id = c.user_id AND u.deleted_at IS NULL
		WHERE c.creation_id = ${creationId}
		  AND (${beforeTs}::timestamptz IS NULL OR c.created_at < ${beforeTs}::timestamptz)
		  AND (c.user_id = ${viewer}::uuid
		       OR (SELECT count(*) FROM forge_comment_reports r WHERE r.comment_id = c.id) < ${REPORT_HIDE_THRESHOLD})
		ORDER BY c.created_at DESC
		LIMIT ${limit}
	`;

	const [{ total } = { total: 0 }] = await sql`
		SELECT COUNT(*)::int AS total FROM forge_comments c
		WHERE c.creation_id = ${creationId}
		  AND (SELECT count(*) FROM forge_comment_reports r WHERE r.comment_id = c.id) < ${REPORT_HIDE_THRESHOLD}
	`;

	return json(
		res,
		200,
		{
			comments: rows.map((r) => ({
				id: r.id,
				body: r.body,
				created_at: r.created_at,
				author_username: r.username || null,
				author_name: r.display_name || r.username || 'Deleted account',
				author_avatar: r.avatar_url || null,
				is_mine: !!auth && r.user_id === auth.userId,
				...(r.reports >= REPORT_HIDE_THRESHOLD ? { hidden: true } : {}),
			})),
			total,
			next: rows.length === limit ? rows[rows.length - 1].created_at : null,
		},
		{ 'cache-control': 'no-store' },
	);
}

// ── create ───────────────────────────────────────────────────────────────────

async function handleCreate(req, res) {
	const auth = await resolveAuth(req);
	if (!auth) return error(res, 401, 'unauthorized', 'sign in to comment');
	if (!(await requireCsrf(req, res, auth.userId))) return;

	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const body = await readJson(req).catch(() => null);
	if (body?.action === 'report') return handleReport(req, res, auth, body);

	// Per account as well as per network: rotating addresses does not buy a
	// signed-in account more comments.
	const userRl = await limits.forgeComment(auth.userId);
	if (!userRl.success) return rateLimited(res, userRl);

	const parsed = commentSchema.safeParse(body);
	if (!parsed.success) {
		return error(res, 400, 'validation_error', parsed.error.issues[0]?.message || 'invalid comment');
	}
	if ((parsed.data.body.match(LINK) || []).length > COMMENT_MAX_LINKS) {
		return error(res, 422, 'too_many_links', `a comment can hold at most ${COMMENT_MAX_LINKS} links`);
	}
	if (containsHateSlur(parsed.data.body)) {
		return error(res, 422, 'rejected', 'this comment cannot be posted');
	}
	// The platform text check. A classifier that is not configured or does not
	// answer is not a verdict: the comment posts behind the slur pre-filter, and
	// the report path catches what both miss.
	const screen = await screenText(parsed.data.body).catch(() => null);
	if (screen?.flagged) {
		return error(res, 422, 'rejected', 'this comment did not pass the content check, so it was not posted');
	}

	const [creation] = await sql`
		SELECT id, user_id, prompt, visibility FROM forge_creations
		WHERE id = ${parsed.data.creation_id} AND status = 'done' AND glb_url IS NOT NULL
	`;
	// Private models are commentable only by their signed-in owner; anyone else
	// gets the same 404 as an id that does not exist.
	if (!creation || (creation.visibility === 'private' && creation.user_id !== auth.userId)) {
		return error(res, 404, 'not_found', 'model not found');
	}

	const [author] = await sql`
		SELECT username, display_name, avatar_url FROM users
		WHERE id = ${auth.userId} AND deleted_at IS NULL
	`;
	if (!author) return error(res, 401, 'unauthorized', 'sign in to comment');

	const [row] = await sql`
		INSERT INTO forge_comments (id, creation_id, user_id, body)
		VALUES (${randomUUID()}, ${creation.id}, ${auth.userId}, ${parsed.data.body})
		RETURNING id, body, created_at
	`;

	// Tell the model's creator, when the model has one and it isn't a self-comment.
	if (creation.user_id && creation.user_id !== auth.userId) {
		publishUserEvent(creation.user_id, {
			type: 'comment',
			actor: author.display_name || author.username || 'Someone',
			creation_id: creation.id,
			preview: parsed.data.body.slice(0, 120),
			link: `/m/${creation.id}`,
		});
	}

	return json(res, 200, {
		ok: true,
		comment: {
			id: row.id,
			body: row.body,
			created_at: row.created_at,
			author_username: author.username || null,
			author_name: author.display_name || author.username || 'You',
			author_avatar: author.avatar_url || null,
			is_mine: true,
		},
	});
}

// ── report ───────────────────────────────────────────────────────────────────

async function handleReport(req, res, auth, body) {
	const parsed = reportSchema.safeParse(body);
	if (!parsed.success) {
		return error(res, 400, 'validation_error', parsed.error.issues[0]?.message || 'invalid report');
	}
	await ensureReportsTable();
	const [comment] = await sql`
		SELECT c.id, c.user_id, fc.visibility, fc.user_id AS owner_id
		FROM forge_comments c JOIN forge_creations fc ON fc.id = c.creation_id
		WHERE c.id = ${parsed.data.comment_id}
	`;
	// A comment on someone else's private model answers like a missing one.
	if (!comment || (comment.visibility === 'private' && comment.owner_id !== auth.userId)) {
		return error(res, 404, 'not_found', 'comment not found');
	}
	if (comment.user_id === auth.userId) {
		return error(res, 400, 'own_comment', 'you can delete your own comment instead of reporting it');
	}
	// One report per account per comment: a repeat is accepted and changes nothing.
	await sql`
		INSERT INTO forge_comment_reports (comment_id, reporter_id, reason)
		VALUES (${comment.id}, ${auth.userId}, ${parsed.data.reason || null})
		ON CONFLICT (comment_id, reporter_id) DO NOTHING
	`;
	return json(res, 200, { ok: true, reported: true });
}

// ── delete ───────────────────────────────────────────────────────────────────

async function handleDelete(req, res) {
	const auth = await resolveAuth(req);
	if (!auth) return error(res, 401, 'unauthorized', 'sign in required');
	if (!(await requireCsrf(req, res, auth.userId))) return;

	const rl = await limits.authIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const body = await readJson(req).catch(() => null);
	const commentId = body?.comment_id;
	if (!commentId || !isUuid(commentId)) {
		return error(res, 400, 'validation_error', 'comment_id required');
	}

	const rows = await sql`
		DELETE FROM forge_comments WHERE id = ${commentId} AND user_id = ${auth.userId}
		RETURNING id
	`;
	if (!rows.length) return error(res, 404, 'not_found', 'comment not found');
	return json(res, 200, { ok: true, deleted: true });
}
