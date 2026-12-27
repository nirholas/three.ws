// Text matching and the public projection for community avatar search.
//
// One definition of "does this public avatar match the query", shared by the
// gallery (/api/avatars/public), search_public_avatars and search_catalog, so a
// model an agent finds through one door is found through all of them.
//
// Matching: the query is lowercased and split on spaces, hyphens and
// underscores into words, and every word must appear somewhere in the avatar's
// name, slug, description, tags or alt text, which are normalized the same way.
// So "santa claus", "santa-claus", "Santa_Claus" and "santa" all find an avatar
// named "santa claus" with the slug "santa-claus".
//
// Projection: publicAvatarHit() is the only shape search_catalog returns for a
// community avatar. It is an allowlist: no owner id, storage key, signed URL,
// source metadata or agent fields, and nothing at all for a row that is not
// public, even if one ever reached it.

import { classifyRig } from '../../src/shared/rig-classify.js';

/** At most this many words of a query take part in the match. */
export const MAX_SEARCH_TOKENS = 8;
const MAX_TOKEN_LENGTH = 64;

/** Lowercase, and fold every run of whitespace, hyphens and underscores into one space. */
export function normalizeSearchText(text) {
	return String(text ?? '')
		.toLowerCase()
		.replace(/[\s_-]+/g, ' ')
		.trim();
}

/** The distinct words of a query, normalized, in order. Empty for a blank query. */
export function searchTokens(q) {
	const words = normalizeSearchText(q).split(' ').filter(Boolean);
	return [...new Set(words.map((w) => w.slice(0, MAX_TOKEN_LENGTH)))].slice(0, MAX_SEARCH_TOKENS);
}

// LIKE treats % and _ as wildcards and \ as its escape character. Underscores
// are already folded into spaces by normalizeSearchText; the other two are
// escaped so a query of "100%" matches the text "100%" and nothing else.
const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

// Every searchable field, normalized in SQL exactly as normalizeSearchText does
// in JS. Column names are unqualified because searchPublicAvatars runs the same
// conditions against `avatars av` and against bare `avatars` for its totals.
export const AVATAR_SEARCH_HAYSTACK = `regexp_replace(lower(concat_ws(' ', name, slug, description, alt_text, array_to_string(tags, ' '))), '[[:space:]_-]+', ' ', 'g')`;

/**
 * SQL conditions (one per query word, all required) for a parameterized query.
 * Appends the LIKE patterns to `params` and returns the condition strings.
 * @param {unknown} q
 * @param {unknown[]} params mutated: the patterns are pushed onto it
 * @returns {string[]}
 */
export function avatarTextConditions(q, params) {
	return searchTokens(q).map((token) => {
		params.push(`%${escapeLike(token)}%`);
		return `${AVATAR_SEARCH_HAYSTACK} like $${params.length}`;
	});
}

/** The same match in JS, for an avatar object already in hand. */
export function avatarMatchesQuery(avatar, q) {
	const tokens = searchTokens(q);
	if (!tokens.length) return true;
	const haystack = normalizeSearchText(
		[
			avatar?.name,
			avatar?.slug,
			avatar?.description,
			avatar?.alt_text,
			...(Array.isArray(avatar?.tags) ? avatar.tags : []),
		]
			.filter((v) => typeof v === 'string')
			.join(' '),
	);
	return tokens.every((t) => haystack.includes(t));
}

// Fields only the owner sees, as stripOwnerFor (api/_lib/avatars.js) removes them.
const OWNER_ONLY_FIELDS = new Set(['owner_id', 'storage_key']);

const SITE_ORIGIN = () => process.env.PUBLIC_BASE_URL || 'https://three.ws';

/** The public page of an avatar, https://three.ws/avatars/<id>. */
export function avatarPageUrl(id, origin = SITE_ORIGIN()) {
	return `${String(origin).replace(/\/$/, '')}/avatars/${encodeURIComponent(id)}`;
}

/**
 * A gallery row as search_public_avatars returns it: the decorated avatar with
 * its owner id and storage key removed (as /api/avatars/public does) unless the
 * caller owns it, labeled with its source and page. Null for a row that is not
 * public.
 * @param {object} avatar
 * @param {string|null} [requesterId]
 */
export function publicAvatarRecord(avatar, requesterId = null) {
	if (!avatar || avatar.visibility !== 'public' || !avatar.id) return null;
	const own = Boolean(requesterId) && avatar.owner_id === requesterId;
	const kept = own
		? { ...avatar }
		: Object.fromEntries(Object.entries(avatar).filter(([k]) => !OWNER_ONLY_FIELDS.has(k)));
	return { ...kept, source: 'public_avatar', page_url: avatarPageUrl(avatar.id) };
}

/**
 * A community avatar as search_catalog returns it, or null when the row is
 * not public. Only public avatars ever leave through here.
 * @param {object} avatar a decorated avatar row (api/_lib/avatars.js)
 * @param {string} [origin]
 */
export function publicAvatarHit(avatar, origin = SITE_ORIGIN()) {
	if (!avatar || avatar.visibility !== 'public' || !avatar.id) return null;
	return {
		source: 'public_avatar',
		id: avatar.id,
		name: avatar.name || null,
		slug: avatar.slug || null,
		description:
			typeof avatar.description === 'string' && avatar.description
				? avatar.description.slice(0, 280)
				: null,
		page_url: avatarPageUrl(avatar.id, origin),
		model_url: avatar.model_url || null,
		thumbnail_url: avatar.thumbnail_url || null,
		model_category: avatar.model_category || 'avatar',
		is_rigged: classifyRig(avatar).rigged,
		tags: Array.isArray(avatar.tags) ? avatar.tags.filter((t) => typeof t === 'string') : [],
	};
}
