// GET /api/forge/acting-for?subject=x:<X user id>&limit=<1..50>
//
// What a service account made for one X user, newest first. The "Forge in X
// Chat" bot calls this with its own API key to answer "show me my models" in a
// DM. Only an allowlisted service account's bearer credential may call it
// (FORGE_SERVICE_ACCOUNT_IDS, see _lib/acting-for.js), and it reads only rows
// that account owns and made for that exact subject: once the X user claims
// their models (/api/forge/claim-x) they leave this list, because they are no
// longer the service's.
//
//   200 { creations: [{ id, prompt, status, glb_url, preview_image_url,
//                       share_url, created_at, backend, tier }] }
//   401 sign_in_required        no credential at all
//   403 acting_for_not_allowed  any caller that is not an allowlisted service
//                               account's API key or OAuth bearer
//   400 invalid_acting_for      subject missing or not x:<1-20 digits>
//   400 invalid_limit           limit outside 1..50

import { cors, json, method, rateLimited, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';
import { resolveCreator, signInRequired } from '../_lib/creator-account.js';
import { ACTING_FOR_NOT_ALLOWED, INVALID_ACTING_FOR, isServiceCaller, isValidSubject } from '../_lib/acting-for.js';
import { LIST_DEFAULT, LIST_MAX, listActingFor } from '../_lib/forge-acting-for-store.js';
import { selfOrigin } from '../_lib/self-origin.js';

const iso = (v) => (v instanceof Date ? v.toISOString() : v);

/** One row as the bot reads it. PURE. */
export function toActingForCreation(row, origin) {
	return {
		id: String(row.id),
		prompt: row.prompt || '',
		status: row.status || null,
		glb_url: row.glb_url || null,
		preview_image_url: row.preview_image_url || null,
		share_url: `${origin}/m/${row.id}`,
		created_at: iso(row.created_at),
		backend: row.backend || null,
		tier: row.tier || null,
	};
}

function readLimit(raw) {
	if (raw === null || raw === '') return LIST_DEFAULT;
	if (!/^\d{1,3}$/.test(raw)) return null;
	const n = Number(raw);
	return n >= 1 && n <= LIST_MAX ? n : null;
}

export function createActingForListHandler({ list = listActingFor } = {}) {
	return wrap(async (req, res) => {
		// Server to server: the bot sends a bearer, never a cookie, so no browser
		// origin is let in with credentials.
		if (cors(req, res, { methods: 'GET,OPTIONS', payments: false })) return;
		if (!method(req, res, ['GET'])) return;

		const rl = await limits.mcp3dStatus(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);

		const who = await resolveCreator(req, res);
		if (!who.user && !who.platform) return signInRequired(res, { action: 'list models made for an X user' });
		if (!isServiceCaller(who)) {
			return json(res, 403, {
				error: ACTING_FOR_NOT_ALLOWED,
				message: 'Only an allowlisted service account API key can list models made for an X user.',
			}, { 'cache-control': 'no-store' });
		}

		const url = new URL(req.url, 'http://localhost');
		const subject = (url.searchParams.get('subject') || '').trim();
		if (!isValidSubject(subject)) {
			return json(res, 400, {
				error: INVALID_ACTING_FOR,
				message: 'subject must be x:<numeric X user id> (1 to 20 digits).',
			}, { 'cache-control': 'no-store' });
		}
		const limit = readLimit(url.searchParams.get('limit'));
		if (limit === null) {
			return json(res, 400, { error: 'invalid_limit', message: `limit must be a whole number from 1 to ${LIST_MAX}.` }, { 'cache-control': 'no-store' });
		}

		const rows = await list({ subject, ownerId: String(who.user.id), limit });
		const origin = selfOrigin(req);
		return json(res, 200, { creations: rows.map((r) => toActingForCreation(r, origin)) }, { 'cache-control': 'private, no-store' });
	});
}

export default createActingForListHandler();
