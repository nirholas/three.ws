// What a refused POST /api/forge means for the visitor, read once for both
// composers (/forge in src/forge.js and /forge-studio in
// src/forge-studio/forge.js), so the two pages can never tell a different story
// about the same answer. Returns null for an accepted job, otherwise an Error
// whose `kind` names the designed state the page shows:
//
//   sign_in          signed out, or the session ended mid-visit (401)
//   queued           holds a place in the image-step line (429 forge_queued)
//   region           the engine's licence excludes this region, no alternative
//   lane_failed      the engine cannot serve this; `retryBackends` names engines
//                    that can. `offline` marks a worker that is unreachable, which
//                    the page offers as switches instead of hopping by itself,
//                    because only that engine reads every view of Match my photo.
//   unconfigured     a genuine deployment gap (names env vars, no retry)
//   storage_down     object storage refused the job; `retryAfter` seconds
//   throttled        any wait, classified by src/forge-throttle.js (`throttle`)
//   needs_key, invalid_key, credits, not_usable, hold_required, payment_invalid,
//   payment_used     their own recoverable states (`gate` carries the 402 body)
//
// Anything else is a plain Error from forgeErrorFromResponse with no kind, which
// already turns a raw server message into product copy.
//
// The order matters and is pinned by tests/forge-submit-refusal.test.js: the
// line and region answers are read before the throttle classifier (which would
// show a countdown instead), and the three 503s that are not waits
// (lane_offline, unconfigured, storage_unavailable) before it too.

import { forgeErrorFromResponse } from './forge-errors.js';
import { classifyThrottle } from './forge-throttle.js';
import { lineAnswerFrom } from './forge-line-wait.js';
import { regionRestrictedError } from './forge-region.js';
import { isSignInRequired } from './shared/upload-sign-in.js';

const STORAGE_RETRY_DEFAULT_SECONDS = 60;

function withKind(status, data, kind, extra = {}) {
	const e = forgeErrorFromResponse(status, data);
	e.kind = kind;
	return Object.assign(e, extra);
}

/**
 * @param {number} status HTTP status of the POST /api/forge answer
 * @param {object} data its parsed JSON body ({} when it had none)
 * @param {Headers|object} [headers] its headers, for Retry-After and RateLimit-*
 * @returns {Error|null}
 */
export function submitRefusal(status, data, headers) {
	const body = data && typeof data === 'object' ? data : {};

	if (isSignInRequired(status, body)) return withKind(status, body, 'sign_in');

	const line = lineAnswerFrom(status, body);
	if (line?.kind === 'queued') {
		const e = new Error(line.message);
		e.kind = line.kind;
		e.line = line;
		return e;
	}

	const regionErr = regionRestrictedError(body);
	if (regionErr) return regionErr;

	if (body.error === 'provider_busy' && Array.isArray(body.retry_backends) && body.retry_backends.length) {
		return withKind(status, body, 'lane_failed', { retryBackends: body.retry_backends });
	}

	if (body.error === 'lane_offline') {
		return withKind(status, body, 'lane_failed', {
			offline: true,
			retryBackends: Array.isArray(body.retry_backends) ? body.retry_backends : [],
		});
	}

	if (body.error === 'unconfigured') return withKind(status, body, 'unconfigured');

	if (body.error === 'storage_unavailable') {
		const stated = Number(body.retry_after);
		return withKind(status, body, 'storage_down', {
			retryAfter: stated > 0 ? Math.ceil(stated) : STORAGE_RETRY_DEFAULT_SECONDS,
		});
	}

	const throttle = classifyThrottle({ status, body, headers });
	if (throttle) {
		const e = forgeErrorFromResponse(status, body, { retryAfter: throttle.waitSeconds });
		e.kind = 'throttled';
		e.throttle = throttle;
		return e;
	}

	if (body.error === 'needs_key') return withKind(status, body, 'needs_key', { provider: body.provider });
	if (body.error === 'invalid_key') return withKind(status, body, 'invalid_key');
	if (body.error === 'insufficient_credits') return withKind(status, body, 'credits');
	if (status === 422 && body.error === 'image_not_usable') return withKind(status, body, 'not_usable');
	if (status === 402 && body.error === 'three_hold_required') {
		return withKind(status, body, 'hold_required', { gate: body });
	}
	if (status === 402 && (body.error === 'payment_invalid' || body.error === 'payment_expired')) {
		return withKind(status, body, 'payment_invalid', { gate: body });
	}
	if (status === 409 && body.error === 'payment_already_used') {
		return withKind(status, body, 'payment_used', { gate: body });
	}

	if (status < 200 || status >= 300) return forgeErrorFromResponse(status, body);
	return null;
}
