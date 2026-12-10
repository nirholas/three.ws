'use strict';

// A minimal `z` for the offline suites: z.request runs the app's own
// beforeRequest (addAuth) and afterResponse (handleErrors) around a responder
// the test supplies, z.errors is zapier-platform-core's, and z.cursor is an
// in-memory store with the same string-only rule as Zapier's.

const { errors } = require('zapier-platform-core');
const { addAuth, handleErrors } = require('../lib/api');

/** The request URL with `params` appended the way z.request appends them. */
const fullUrl = (url, params) => {
	const u = new URL(url);
	for (const [k, v] of Object.entries(params || {})) {
		if (v !== undefined && v !== null) u.searchParams.append(k, String(v));
	}
	return u.toString();
};

/**
 * @param {(req: {method: string, url: string, body: any, headers: object}) => {status: number, response: any, retryAfter?: string|null}} respond
 * @param {object} bundle the bundle every request is made under
 */
function fakeZ(respond, bundle) {
	const store = new Map();
	const z = {
		errors,
		console,
		cursor: {
			get: async () => (store.has('cursor') ? store.get('cursor') : null),
			set: async (value) => {
				if (typeof value !== 'string') throw new TypeError('cursor value must be a string');
				store.set('cursor', value);
			},
		},
		store,
		request: async (options) => {
			const request = addAuth(
				{
					method: (options.method || 'GET').toUpperCase(),
					url: fullUrl(options.url, options.params),
					body: options.body === undefined ? null : JSON.parse(JSON.stringify(options.body)),
					headers: { ...(options.headers || {}) },
				},
				z,
				bundle,
			);
			const { status, response, retryAfter = null } = respond(request);
			const content = response === null || response === undefined ? '' : typeof response === 'string' ? response : JSON.stringify(response);
			const res = {
				status,
				content,
				data: response !== null && typeof response === 'object' ? response : undefined,
				request,
				getHeader: (name) => (String(name).toLowerCase() === 'retry-after' ? retryAfter : null),
			};
			return handleErrors(res, z);
		},
	};
	return z;
}

module.exports = { fakeZ, fullUrl };
