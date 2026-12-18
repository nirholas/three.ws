// GET  /api/forge/claim-x  -> { pending, x_linked }
// POST /api/forge/claim-x  -> { claimed }
//
// Models the "Forge in X Chat" bot made for an X user live on the bot's service
// account (acting_for = 'x:<id>', see _lib/acting-for.js) until that person
// signs in. This moves them into the signed-in account.
//
// Who the person is comes only from the account's own X link, proven by X
// OAuth: the Sign in with X identity (user_identities) and the live X posting
// connection (social_connections). Nothing in the request names an X id, and a
// body or query that tries is ignored. So nobody can claim another X user's
// models: they would have to complete X OAuth as that user.
//
// Signed-in browser sessions only (a cookie). An API key or OAuth bearer is
// refused, so a leaked token cannot pull models into an account, and POST
// needs the CSRF token like every cookie write.
//
//   401 sign_in_required  no session (sign_in_url starts Sign in with X and
//                         comes back to /x/claim, which claims on arrival)
//   409 x_not_linked      POST from an account with no X link (sign_in_url as
//                         above; connect_url links X to this account instead)
//
// One-tap flow for the bot to send: https://three.ws/api/auth/x/login?next=%2Fx%2Fclaim%3Ffrom%3Dxchat
// (CLAIM_LINK_PATH below). X login signs the person in to the account that
// holds their X id (or a new one) and lands on /x/claim, whose page calls POST
// here and shows the result.

import { getSessionUser } from '../_lib/auth.js';
import { cors, json, method, rateLimited, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';
import { requireCsrf } from '../_lib/csrf.js';
import { logAudit } from '../_lib/audit.js';
import { serviceAccountIds } from '../_lib/acting-for.js';
import { claimActingFor, countPendingClaims, verifiedXSubjects } from '../_lib/forge-acting-for-store.js';

export const CLAIM_PAGE_PATH = '/x/claim?from=xchat';
export const CLAIM_LINK_PATH = `/api/auth/x/login?next=${encodeURIComponent(CLAIM_PAGE_PATH)}`;
export const CONNECT_X_PATH = `/api/auth/x/connect?return_to=${encodeURIComponent('/x/claim')}`;
export const X_NOT_LINKED = 'x_not_linked';

const NO_STORE = { 'cache-control': 'private, no-store' };

export function createClaimXHandler({
	sessionUser = getSessionUser,
	csrf = requireCsrf,
	subjectsFor = verifiedXSubjects,
	countPending = countPendingClaims,
	claim = claimActingFor,
} = {}) {
	return wrap(async (req, res) => {
		if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
		if (!method(req, res, ['GET', 'POST'])) return;

		const rl = await limits.authIp(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);

		const user = await sessionUser(req, res);
		if (!user?.id) {
			return json(res, 401, {
				error: 'sign_in_required',
				message: 'Sign in with X to collect the models made for you in X Chat.',
				sign_in_url: CLAIM_LINK_PATH,
			}, NO_STORE);
		}

		const subjects = await subjectsFor(user.id);
		const serviceIds = [...serviceAccountIds()];

		if (req.method === 'GET') {
			const pending = subjects.length ? await countPending({ subjects, serviceIds }) : 0;
			return json(res, 200, { pending, x_linked: subjects.length > 0 }, NO_STORE);
		}

		if (!(await csrf(req, res, user.id))) return;
		if (!subjects.length) {
			return json(res, 409, {
				error: X_NOT_LINKED,
				message: 'Link your X account first: sign in with X, then claim again.',
				sign_in_url: CLAIM_LINK_PATH,
				connect_url: CONNECT_X_PATH,
			}, NO_STORE);
		}
		const moved = await claim({ userId: user.id, subjects, serviceIds });
		if (moved.length) {
			logAudit({ userId: user.id, action: 'forge:claim_x', meta: { claimed: moved.length, subjects }, req });
		}
		return json(res, 200, { claimed: moved.length }, NO_STORE);
	});
}

export default createClaimXHandler();
