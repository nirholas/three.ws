// Shared HTTP plumbing for api/twin/*: who is calling, which twin, and how a
// TwinError becomes a response the page can act on.

import { homeScopeRefusal, resolveCaller } from '../home/access.js';
import { error } from '../http.js';
import { TWIN_ERR, TwinError } from './adapter.js';
import { getTwin } from './store.js';

const STATUS = {
	[TWIN_ERR.BAD_CONFIG]: 400,
	[TWIN_ERR.BAD_VALUE]: 400,
	[TWIN_ERR.BLOCKED_HOST]: 422,
	[TWIN_ERR.AUTH_FAILED]: 422,
	[TWIN_ERR.CONNECT_FAILED]: 502,
	[TWIN_ERR.NOT_CONNECTED]: 409,
	[TWIN_ERR.NOT_WRITABLE]: 422,
	[TWIN_ERR.WRITE_FAILED]: 502,
	[TWIN_ERR.NEEDS_APPROVAL]: 409,
	[TWIN_ERR.UNKNOWN_TAG]: 404,
};

/** Respond for a TwinError. Returns false when `err` is not one so the caller rethrows. */
export function twinFailure(res, err) {
	if (!(err instanceof TwinError)) return false;
	error(res, STATUS[err.code] || 500, err.code, err.message);
	return true;
}

/**
 * Resolve the caller and (optionally) one of their twins. Writes the refusal
 * itself and returns null when the request must stop.
 *
 * @param {'read'|'act'} capability
 */
export async function resolveTwinAccess(req, res, capability, twinId = null) {
	const caller = await resolveCaller(req, res);
	if (!caller) {
		error(res, 401, 'unauthorized', 'Sign in to use twins.');
		return null;
	}
	const refused = homeScopeRefusal(caller, capability);
	if (refused) {
		error(res, refused.status, refused.code, refused.message);
		return null;
	}
	if (!twinId) return { caller };
	const twin = await getTwin(twinId, caller.userId);
	if (!twin) {
		error(res, 404, 'twin_not_found', 'No such twin.');
		return null;
	}
	return { caller, twin };
}
