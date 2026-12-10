'use strict';

// Shared plumbing for every trigger, action and search: the origin, the auth
// and client headers, the error mapping, and small helpers for paging and for
// dropping empty inputs. Every request goes to https://three.ws; the API key is
// never attached to a request for any other host.

const ORIGIN = 'https://three.ws';
const HOST = new URL(ORIGIN).host;

// Statuses a forge job can end in. Anything else is still running.
const TERMINAL_JOB = new Set(['done', 'failed']);

// Statuses a v1 run can end in (api/_lib/agents-v1/runs.js TERMINAL).
const TERMINAL_RUN = ['completed', 'failed', 'cancelled', 'budget_exhausted'];

// The wait between polls of a running job. The offline replay suite swaps
// timing.sleep for one that returns at once; nothing else touches it.
const timing = { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

const isThreeWs = (url) => {
	try {
		return new URL(url, ORIGIN).host === HOST;
	} catch {
		return false;
	}
};

/** beforeRequest: the bearer key and the client tag, on three.ws requests only. */
const addAuth = (request, z, bundle) => {
	if (!isThreeWs(request.url)) return request;
	request.headers = request.headers || {};
	request.headers.accept = request.headers.accept || 'application/json';
	request.headers['x-forge-client'] = 'zapier';
	if (bundle.authData && bundle.authData.apiKey) request.headers.authorization = `Bearer ${bundle.authData.apiKey}`;
	return request;
};

/** The human message in any of the error shapes the three.ws API returns. */
const errorMessage = (body) => {
	if (!body || typeof body !== 'object') return '';
	const e = body.error;
	if (e && typeof e === 'object' && e.message) return String(e.message);
	if (body.message) return String(body.message);
	if (body.error_description) return String(body.error_description);
	if (typeof e === 'string') return e;
	return '';
};

const parseBody = (response) => {
	if (response.data !== undefined && response.data !== null && typeof response.data === 'object') return response.data;
	try {
		return JSON.parse(response.content);
	} catch {
		return null;
	}
};

/**
 * afterResponse: turn an error status into the Zapier error type that tells the
 * user what to do. 401 marks the connection expired so Zapier asks to
 * reconnect; 429 is retried later with the server's Retry-After; everything
 * else carries the API's own message and status.
 */
const handleErrors = (response, z) => {
	if (response.status < 400 || response.skipThrowForStatus) return response;
	if (!isThreeWs(response.request && response.request.url)) return response;
	const body = parseBody(response);
	const message = errorMessage(body) || `The three.ws API returned HTTP ${response.status}.`;
	if (response.status === 401) {
		throw new z.errors.ExpiredAuthError(`${message} Reconnect three.ws with a valid API key from https://three.ws/dashboard/api-keys.`);
	}
	if (response.status === 429) {
		const retryAfter = Number(response.getHeader ? response.getHeader('retry-after') : NaN);
		throw new z.errors.ThrottledError(message, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60);
	}
	const code = body && body.error && typeof body.error === 'object' && body.error.code ? body.error.code : typeof (body && body.error) === 'string' ? body.error : `http_${response.status}`;
	// z.errors.Error folds code and status into its JSON message only; keep them
	// readable as properties too, so a search can tell "not found" from a failure.
	const error = new z.errors.Error(`${message} (HTTP ${response.status})`, code, response.status);
	error.code = code;
	error.status = response.status;
	throw error;
};

/** The response body as JSON. */
const json = (response) => (response.data !== undefined ? response.data : JSON.parse(response.content));

/** A copy of `obj` without keys whose value is undefined, null, '' or an empty array. */
const compact = (obj) => {
	const out = {};
	for (const [k, v] of Object.entries(obj || {})) {
		if (v === undefined || v === null || v === '') continue;
		if (Array.isArray(v) && v.length === 0) continue;
		out[k] = v;
	}
	return out;
};

/** Zapier line items and comma lists both arrive as a list of trimmed strings. */
const list = (value) => {
	if (value === undefined || value === null || value === '') return [];
	const raw = Array.isArray(value) ? value : String(value).split(',');
	return raw.map((v) => String(v).trim()).filter(Boolean);
};

/** The browser viewer link for a GLB, or null before there is one. */
const viewerUrl = (glbUrl) => (glbUrl ? `${ORIGIN}/viewer?src=${encodeURIComponent(glbUrl)}` : null);

/** Every page of a cursor-paged v1 list (`data` + `meta.nextCursor`), up to `max` items. */
const allAgents = async (z, max = 500) => {
	const items = [];
	let cursor = null;
	do {
		const response = await z.request({ url: `${ORIGIN}/api/v1/agents`, params: compact({ limit: 100, cursor }) });
		const body = json(response);
		items.push(...(body.data || []));
		cursor = body.meta && body.meta.hasMore ? body.meta.nextCursor : null;
	} while (cursor && items.length < max);
	return items.slice(0, max);
};

/** Every page of the 3D model library (`avatars` + `next_cursor`), up to `max` items. */
const allModels = async (z, max = 1000) => {
	const items = [];
	let cursor = null;
	do {
		const response = await z.request({ url: `${ORIGIN}/api/avatars`, params: compact({ limit: 200, cursor }) });
		const body = json(response);
		items.push(...(body.avatars || []));
		cursor = body.next_cursor || null;
	} while (cursor && items.length < max);
	return items.slice(0, max);
};

module.exports = {
	ORIGIN,
	TERMINAL_JOB,
	TERMINAL_RUN,
	timing,
	addAuth,
	handleErrors,
	errorMessage,
	json,
	compact,
	list,
	viewerUrl,
	allAgents,
	allModels,
};
