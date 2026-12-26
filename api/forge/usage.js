// GET /api/forge/usage
//
// The signed-in user's own generation usage, for the dashboard overview and
// billing pages: how much of the hourly free allowance is left, and what the
// last week of generations came to.
//
//   free    { limit, remaining, window: '1 h' }
//   recent  { window_days, finished, running, failed, last_at }
//
// Reading never spends the allowance. Each half is null when it could not be
// read, so the page can say so instead of showing a made-up zero. The answer is
// per user, so it is never cached anywhere.

import { getRequestUser, requestUserHasScope } from '../_lib/auth.js';
import { cors, error, json, method, rateLimited, wrap } from '../_lib/http.js';
import { freeLaneMultiplier } from '../_lib/forge-free-allowance.js';
import { ownGenerationActivity } from '../_lib/forge-store.js';
import { clientIp, limits } from '../_lib/rate-limit.js';

const SCOPE = 'avatars:read';

const orNull = (what, promise) =>
	promise.catch((err) => {
		console.warn(`[forge/usage] ${what} unavailable:`, err?.message);
		return null;
	});

export function createForgeUsageHandler({
	authenticate = getRequestUser,
	multiplierFor = freeLaneMultiplier,
	peekFree = limits.mcp3dGenerateFreePeek,
	readActivity = ownGenerationActivity,
} = {}) {
	// The key is the one api/forge.js charges for a signed-in caller.
	const readFree = async (req, userId) => {
		const left = await peekFree(`user:${userId}`, await multiplierFor(req));
		return left && { limit: left.limit, remaining: left.remaining, window: '1 h' };
	};

	return wrap(async (req, res) => {
		if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
		if (!method(req, res, ['GET'])) return;
		const rl = await limits.authedReadIp(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);

		const user = await authenticate(req, res);
		if (!user) return error(res, 401, 'unauthorized', 'Sign in to three.ws to see your generation usage.');
		if (!requestUserHasScope(user, SCOPE))
			return error(res, 403, 'insufficient_scope', `This token needs the ${SCOPE} scope. Sign in again to grant it.`);

		const [free, recent] = await Promise.all([
			orNull('free allowance', readFree(req, user.id)),
			orNull('recent activity', readActivity({ userId: user.id })),
		]);
		return json(res, 200, { free, recent }, { 'cache-control': 'private, no-store' });
	});
}

export default createForgeUsageHandler();
