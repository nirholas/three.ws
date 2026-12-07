// What a failed prompt-to-avatar build tells the visitor, read once for both
// pages that host the flow: /create/prompt (src/create-prompt.js) and the
// Avatar mode of /forge-studio (src/forge-studio/create-prompt.js).
//
// The message of every ApiError built here is HTML: both pages render the
// failure box with innerHTML so an answer can link to the place that clears it
// (dashboard, pricing, settings, the selfie scanner). That makes this module
// the one place server text crosses into markup, so every string that came
// from the server (error_description, a failed job's reason) is escaped here
// and only the links written in this file survive as markup.
// tests/avatar-prompt-errors.test.js pins that on both pages.

import { escapeHtml } from './coin-format.js';

// `retryable` drives which recovery buttons the failure state offers. A plan
// limit or an unconfigured deployment cannot be fixed by pressing the same
// button again, so those failures must not show "Try again" at all.
export class ApiError extends Error {
	constructor(message, { retryable = true, retryAfterSec = 0 } = {}) {
		super(message);
		this.retryable = retryable;
		this.retryAfterSec = retryAfterSec;
	}
}

// Thrown when a 401 has already sent the browser to sign in: the failure state
// must stay quiet while the page unloads.
export const REDIRECTING = 'redirecting';
export const isRedirecting = (err) => err instanceof ApiError && err.message === REDIRECTING;

// A full avatar library is the one failure on this flow that retrying can never
// clear: the same prompt burns the same GPU minute and lands on the same
// ceiling. Name the two places that actually clear it and drop the retry.
export function planLimitError(description) {
	const lead = description && /\S/.test(description)
		? escapeHtml(description).replace(/\s*(Delete an avatar or upgrade[^.]*\.|Delete an avatar[^.]*\.)\s*$/i, '').trim()
		: 'Your avatar library is full on this plan.';
	return new ApiError(
		`${lead} <a href="/dashboard">Delete one from your dashboard</a> or ` +
			`<a href="/pricing">upgrade your plan</a>, then build this one again.`,
		{ retryable: false },
	);
}

/**
 * A job that ended in 'failed' carries a raw backend reason. Turn it into copy
 * the user can act on, plus whether pressing the same button again could ever
 * help. The raw reason itself is never shown.
 * @param {string | null | undefined} raw
 * @returns {ApiError}
 */
export function jobError(raw) {
	if (!raw) return new ApiError('Generation failed. Try a different prompt.');
	const lower = String(raw).toLowerCase();
	// The server refuses a full library up front, but a job can still lose the
	// race when another avatar lands mid-build. Same dead end, same exits.
	if (lower.includes('library is full') || lower.includes('plan limit')) return planLimitError(raw);
	if (lower.includes('face') && (lower.includes('detect') || lower.includes('no face')))
		return new ApiError('Couldn\'t find a face in the generated reference image. Try rewording your prompt to describe the person more clearly.');
	if (lower.includes('nsfw'))
		return new ApiError('Content safety blocked this image. Try a different prompt.');
	if (lower.includes('unreachable') || lower.includes('502') || lower.includes('503'))
		return new ApiError('The avatar engine is temporarily unavailable. Try again in a few minutes.');
	if (lower.includes('timeout') || lower.includes('timed out'))
		return new ApiError('The engine took too long. Try again in a moment.');
	if (lower.includes('oom') || lower.includes('memory'))
		return new ApiError('The engine ran out of resources. Try a simpler prompt.');
	return new ApiError('Generation failed. Try a different prompt.');
}

/**
 * The submit call (POST /api/avatars/reconstruct) failed.
 * @param {number} status
 * @param {object} data the parsed body, `{}` when it had none
 * @returns {ApiError}
 */
export function submitError(status, data) {
	// The API error envelope is { error: <code string>, error_description: <message> }
	// (see api/_lib/http.js error()). Read those fields directly: older code that
	// reached for data.error.code / data.message never matched and collapsed every
	// failure into the generic fallback, hiding the real reason from the user.
	const code = typeof data?.error === 'string' ? data.error : data?.code;
	const description = data?.error_description;
	if (code === 'plan_limit' || status === 402) return planLimitError(description);
	if (code === 'txt2img_rate_limited' || status === 429) {
		// The image ladder answers a throttle (or an exhausted budget) with a real
		// Retry-After. Quote it instead of "wait a moment", and let the page hold
		// the retry button for exactly that long: a click before then earns the
		// same 429 and another minute of the user's time.
		const wait = Math.min(120, Math.max(1, Math.round(Number(data?.retry_after) || 15)));
		return new ApiError(
			`The image engine is busy right now. It asked us to wait ${wait} seconds.`,
			{ retryAfterSec: wait },
		);
	}
	if (code === 'regen_unconfigured' || code === 'txt2img_unconfigured') {
		return new ApiError(
			'The avatar generator isn\'t configured on this deployment yet. Try the <a href="/create/selfie">selfie scanner</a> instead.',
			{ retryable: false },
		);
	}
	if (code === 'txt2img_billing')
		return new ApiError('The image engine is temporarily unavailable (provider billing). Try again later.');
	if (code === 'txt2img_unreachable')
		return new ApiError('Couldn\'t reach the image engine. Check your connection and try again.');
	if (code === 'txt2img_error')
		return new ApiError('Couldn\'t render a reference image from that prompt. Try rewording it.');
	if (code === 'regen_needs_byok')
		return new ApiError(
			'Avatar generation needs a 3D engine key on this deployment. Add a Meshy or Tripo key in <a href="/settings">settings</a>, or try the <a href="/create/selfie">selfie scanner</a>.',
			{ retryable: false },
		);
	// Reached only after the server has tried every configured backend (platform
	// providers and the visitor's own keys) and all of them failed, so this is a
	// genuine transient outage, not a single-provider hiccup. Offer the photo path
	// as an immediate alternative rather than leaving the user to guess.
	if (code === 'regen_provider_error')
		return new ApiError(
			'The avatar engines are all busy right now. Try again in a moment, or use the <a href="/create/selfie">selfie scanner</a> instead.',
		);
	return new ApiError(description ? escapeHtml(description) : `The avatar engine returned ${status}. Try again.`);
}

/**
 * A status poll (GET /api/avatars/regenerate-status) was refused. The job may
 * well still be running, so the copy says where to find it.
 * @param {number} status
 * @param {object} data
 * @returns {ApiError}
 */
export function pollError(status, data) {
	const description = data?.error_description;
	return new ApiError(
		description
			? escapeHtml(description)
			: `Couldn't check on your avatar (status ${status}). It may still finish: look in your <a href="/dashboard">dashboard</a> in a minute.`,
	);
}

// The poll deadline passed without an answer either way.
export function stillWorkingError() {
	return new ApiError(
		'This is taking longer than expected. Your avatar may still finish: check your <a href="/dashboard">dashboard</a> in a minute.',
	);
}
