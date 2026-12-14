// Scope gate for routes that accept an API key or OAuth access token next to a
// cookie session. A session is the person and may do anything their account
// can; a bearer holds only the scopes it was granted, so each such route names
// the scope its action needs (api/_lib/auth.js requestUserHasScope). Kept out of
// auth.js, like spend-scope.js, so a test that mocks auth.js cannot remove it.

import { withImpliedScopes } from './key-scopes.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The read scope for GET/HEAD/OPTIONS, the write scope for everything else. */
export function scopeByMethod(req, read, write) {
	return SAFE_METHODS.has(String(req?.method || '').toUpperCase()) ? read : write;
}

/** Throws 403 insufficient_scope unless `bearer.scope` grants every scope in `required`. */
export function assertBearerScope(bearer, required) {
	const granted = new Set(withImpliedScopes(bearer?.scope));
	const missing = String(required || '').split(/\s+/).filter(Boolean).filter((s) => !granted.has(s));
	if (missing.length) {
		throw Object.assign(new Error(`this token needs the ${missing.join(' ')} scope for this request`), {
			status: 403,
			code: 'insufficient_scope',
		});
	}
}
