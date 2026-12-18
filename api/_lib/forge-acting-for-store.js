// The forge_creations reads and the one write behind acting for X users
// (acting-for.js): the bot's per-subject listing, and moving a person's models
// out of the service account once they prove who they are.
//
// Proof of identity for a claim is the account's own X link, never a request
// field: user_identities (provider 'x', written by Sign in with X,
// api/auth/x/[action].js completeXLogin) and the live posting connection in
// social_connections (written by the same OAuth client's connect flow). Both
// hold the numeric id X returned for the account that completed OAuth.
//
// Every statement here is scoped twice: by subject, and by owner. A listing
// reads only the calling service account's rows; a claim moves only rows a
// service account in FORGE_SERVICE_ACCOUNT_IDS still owns. A human account's
// models can never be moved by a claim, whatever their acting_for says.

import { sql } from './db.js';
import { isValidSubject, xSubject } from './acting-for-subject.js';

export const LIST_MAX = 50;
export const LIST_DEFAULT = 20;

// Postgres "undefined_column": the acting_for migration
// (20261218120000_forge_creations_acting_for.sql) is not applied yet. Then no
// row can carry a subject, so "nothing" is the true answer, not an error.
function isMissingColumn(err) {
	return err?.code === '42703' && /acting_for/.test(String(err?.message || ''));
}

let warnedMissing = false;
function warnMissingOnce() {
	if (warnedMissing) return;
	warnedMissing = true;
	console.warn('[forge-acting-for] forge_creations.acting_for is missing: apply migration 20261218120000_forge_creations_acting_for.sql');
}

async function orNothing(run, nothing) {
	try {
		return await run();
	} catch (err) {
		if (!isMissingColumn(err)) throw err;
		warnMissingOnce();
		return nothing;
	}
}

// Ids compared as text, lowercased, so a service account id written in any
// case in the env still matches the uuid Postgres prints.
function idList(ids) {
	return ids.map((v) => String(v).toLowerCase()).join(',');
}

/**
 * One subject's creations owned by one service account, newest first.
 * Superseded failover attempts are left out: the successor is the model.
 * @param {{ subject: string, ownerId: string, limit?: number }} q
 */
export async function listActingFor({ subject, ownerId, limit = LIST_DEFAULT }) {
	if (!isValidSubject(subject) || !ownerId) return [];
	const n = Math.min(LIST_MAX, Math.max(1, Math.floor(Number(limit)) || LIST_DEFAULT));
	return orNothing(
		() => sql`
			select id, prompt, status, glb_url, preview_image_url, created_at, backend, tier
			from forge_creations
			where acting_for = ${subject} and user_id::text = ${String(ownerId).toLowerCase()} and superseded_by is null
			order by created_at desc, id desc
			limit ${n}
		`,
		[],
	);
}

/**
 * The subjects this account has proven through X OAuth: its Sign in with X
 * identity and its live X posting connection. Usually one, at most two.
 * @param {string} userId
 * @returns {Promise<string[]>}
 */
export async function verifiedXSubjects(userId) {
	if (!userId) return [];
	const [identities, connections] = await Promise.all([
		sql`select subject from user_identities where user_id = ${userId} and provider = 'x'`,
		sql`
			select provider_uid from social_connections
			where user_id = ${userId} and provider = 'x' and disconnected_at is null
		`,
	]);
	const out = new Set();
	for (const r of identities) {
		const s = xSubject(r.subject);
		if (s) out.add(s);
	}
	for (const r of connections) {
		const s = xSubject(r.provider_uid);
		if (s) out.add(s);
	}
	return [...out];
}

/**
 * How many creations wait for these subjects under the service accounts.
 * @param {{ subjects: string[], serviceIds: string[] }} q
 */
export async function countPendingClaims({ subjects, serviceIds }) {
	const subs = subjects.filter(isValidSubject);
	if (!subs.length || !serviceIds.length) return 0;
	const rows = await orNothing(
		() => sql`
			select count(*)::int as n from forge_creations
			where acting_for = any(string_to_array(${subs.join(',')}, ','))
			  and user_id::text = any(string_to_array(${idList(serviceIds)}, ','))
		`,
		[],
	);
	return Number(rows[0]?.n) || 0;
}

/**
 * Move every creation made for these subjects out of the service accounts and
 * into `userId`, clearing acting_for. One UPDATE: Postgres re-checks the WHERE
 * on each row it locks, so two concurrent claims (or a claim racing the bot)
 * move each row exactly once, and a second call finds nothing.
 * @param {{ userId: string, subjects: string[], serviceIds: string[] }} q
 * @returns {Promise<string[]>} the ids moved
 */
export async function claimActingFor({ userId, subjects, serviceIds }) {
	const subs = subjects.filter(isValidSubject);
	if (!userId || !subs.length || !serviceIds.length) return [];
	// A service account signed in as itself has nothing to claim from itself.
	if (serviceIds.some((s) => String(s).toLowerCase() === String(userId).toLowerCase())) return [];
	const rows = await orNothing(
		() => sql`
			update forge_creations
			set user_id = ${userId}::uuid, acting_for = null, updated_at = now()
			where acting_for = any(string_to_array(${subs.join(',')}, ','))
			  and user_id::text = any(string_to_array(${idList(serviceIds)}, ','))
			returning id
		`,
		[],
	);
	return rows.map((r) => String(r.id));
}
