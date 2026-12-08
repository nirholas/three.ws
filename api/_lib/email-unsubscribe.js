// Signed one-click unsubscribe links for category email.
//
// A notification email that is on by default has to be switchable off from the
// email itself, without signing in (RFC 8058, and what Gmail and Yahoo require
// of bulk senders). The link carries the account and the notification category,
// signed with an HMAC under JWT_SECRET, so it cannot be forged for another
// account or widened to another category. It does not expire: an unsubscribe
// link in an old email must keep working.
//
// Following the link turns off only the email channel of that one category,
// which is exactly what the preference matrix at /dashboard/settings would
// do; the bell, push and every other category are left as they were.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from './db.js';
import { env } from './env.js';
import { CATEGORIES } from './notify-prefs.js';

const CATEGORY_KEYS = new Set(CATEGORIES.map((c) => c.key));
const APP_URL = process.env.APP_ORIGIN || 'https://three.ws';

function sign(body) {
	return createHmac('sha256', env.JWT_SECRET).update(`email-unsubscribe:${body}`).digest('base64url');
}

/** A token naming one account and one category. */
export function unsubscribeToken(userId, category) {
	if (!userId || !CATEGORY_KEYS.has(category)) return null;
	const body = Buffer.from(JSON.stringify({ u: String(userId), c: category })).toString('base64url');
	return `${body}.${sign(body)}`;
}

/** The absolute unsubscribe URL for an email, or null when it cannot be signed. */
export function emailUnsubscribeUrl(userId, category) {
	let token;
	try {
		token = unsubscribeToken(userId, category);
	} catch {
		return null;
	}
	return token ? `${APP_URL}/api/notifications/unsubscribe?token=${token}` : null;
}

/** `{ userId, category }` for a genuine token, otherwise null. */
export function verifyUnsubscribeToken(token) {
	if (typeof token !== 'string' || token.length > 512) return null;
	const dot = token.indexOf('.');
	if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
	const body = token.slice(0, dot);
	const given = Buffer.from(token.slice(dot + 1));
	const expected = Buffer.from(sign(body));
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
	try {
		const { u, c } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
		if (typeof u !== 'string' || !u || !CATEGORY_KEYS.has(c)) return null;
		return { userId: u, category: c };
	} catch {
		return null;
	}
}

/** The category's display label, for the confirmation page. */
export function categoryLabel(category) {
	return CATEGORIES.find((c) => c.key === category)?.label || 'these';
}

/**
 * Turn off one category's email for an account. A single atomic upsert, so it
 * cannot race a preference save from the settings page into losing either
 * change, and it leaves every other stored preference untouched.
 */
export async function unsubscribeEmailCategory(userId, category) {
	if (!CATEGORY_KEYS.has(category)) throw new Error(`unknown notification category: ${category}`);
	const initial = JSON.stringify({ categories: { [category]: { email: false } } });
	await sql`
		insert into notification_preferences (user_id, prefs, updated_at)
		values (${userId}, ${initial}::jsonb, now())
		on conflict (user_id) do update set
			prefs = notification_preferences.prefs || jsonb_build_object(
				'categories',
				coalesce(notification_preferences.prefs -> 'categories', '{}'::jsonb) || jsonb_build_object(
					${category}::text,
					coalesce(notification_preferences.prefs -> 'categories' -> ${category}::text, '{}'::jsonb) || '{"email": false}'::jsonb
				)
			),
			updated_at = now()
	`;
}
