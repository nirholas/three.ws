// What a workflow step says when an endpoint refuses it.
//
// Every step calls the same endpoints as the main Forge page, so a refusal must
// read the same in both places. Waits go through the shared throttle classifier
// (src/forge-throttle.js): a provider pacing us is never blamed on the user, the
// user's own allowance says so and when it resets, and the paid daily cap points
// at midnight UTC and the free engines. Everything else goes through the shared
// copy table (src/forge-errors.js), which also screens server text so a URL, a
// stack frame or a vendor name never reaches the node card.
//
// Pure: no DOM, no location. The caller passes what it knows (signed in, how to
// name an engine, where sign-in lives).

import { StepError, AUTO_RETRY_MAX_SECONDS } from './runner.js';
import { classifyThrottle, describeThrottle, formatCountdown, THROTTLE } from '../forge-throttle.js';
import { describeForgeError, isSafeServerText, safeJobErrorText } from '../forge-errors.js';

const UNCONFIGURED = new Set(['unconfigured', 'not_configured', 'backend_unconfigured', 'nim_unconfigured', 'rig_unconfigured']);

function safeMessage(data) {
	const m = data?.message ?? data?.error_description;
	return isSafeServerText(m) ? m.trim() : '';
}

function engineList(ids, label) {
	const names = [...new Set((Array.isArray(ids) ? ids : []).map((id) => label(id)).filter(Boolean))].slice(0, 3);
	if (!names.length) return 'another engine, or Auto';
	if (names.length === 1) return `${names[0]}, or Auto`;
	return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}, or Auto`;
}

/**
 * Turn a non-2xx endpoint answer into an error the node card can act on.
 * @param {{ status: number, headers?: Headers }} res
 * @param {object} data parsed JSON body ({} when it was not JSON)
 * @param {string} what the step's name, for sentences ("Generation", "Auto-rig")
 * @param {{ signedIn?: boolean, signInHref?: string, engineLabel?: (id:string)=>string, now?: number }} [ctx]
 * @returns {StepError}
 */
export function errorFromResponse(res, data, what, ctx = {}) {
	const body = data && typeof data === 'object' ? data : {};
	const status = Number(res?.status) || 0;
	const code = typeof body.error === 'string' ? body.error : '';
	const now = ctx.now ?? Date.now();
	const label = typeof ctx.engineLabel === 'function' ? ctx.engineLabel : (id) => id;
	const signIn = { label: 'Sign in', href: ctx.signInHref || '/login' };
	const server = safeMessage(body);

	if (status === 401) {
		return new StepError(server || `Sign in to use ${what}. Your workflow is saved in this browser.`, { code: 'auth', action: signIn });
	}
	if (status === 402 && code === 'three_hold_required') {
		const actions = [];
		if (typeof body.acquire?.swap_url === 'string') actions.push({ label: 'Get $THREE', href: body.acquire.swap_url });
		actions.push({ label: 'Holder perks', href: '/three' });
		return new StepError(server || `${what} at this quality is a $THREE holder perk. Hold $THREE, or set the Generate step to Draft or Standard.`, { code: 'hold_required', actions });
	}
	if (code === 'insufficient_credits') {
		const d = describeForgeError({ status, body, now });
		return new StepError(`${server || d.what} Top up your credits, or set the Generate step to a free engine or a lower quality.`, { code });
	}
	if (code === 'needs_key' || code === 'invalid_key') {
		const d = describeForgeError({ status, body, now });
		return new StepError(`${d.what} ${d.todo}`, { code, action: { label: 'Open Forge', href: '/forge' } });
	}
	if (code === 'image_not_usable') {
		return new StepError(server || 'That photo does not look usable for 3D. Try a clearer photo of a single object.', { code });
	}
	// The picked engine cannot be reached at all. A countdown would retry into
	// the same refusal, so name the engines the server says can take it.
	if (code === 'lane_offline') {
		return new StepError(
			`This engine is offline, and retrying will not bring it back. Set the Generate step's Engine to ${engineList(body.retry_backends, label)}, then retry. Your inputs are kept.`,
			{ code },
		);
	}
	// A picked free engine is at capacity, and the server names engines that can
	// take the request now. Switching beats waiting on the same lane.
	if (code === 'provider_busy' && Array.isArray(body.retry_backends) && body.retry_backends.length) {
		return new StepError(
			`This engine is at capacity right now. Set the Generate step's Engine to another engine (${engineList(body.retry_backends, label)}), then retry. This is not your limit.`,
			{ code: 'lane_busy' },
		);
	}
	if (UNCONFIGURED.has(code) || code === 'storage_unavailable') {
		const d = describeForgeError({ status, body, now });
		return new StepError(`${d.what} ${d.todo}`, { code, retryAfter: d.retry === 'wait' ? d.retryAfter : 0 });
	}

	const throttle = classifyThrottle({ status, body, headers: res?.headers, now });
	if (throttle) {
		const signedIn = ctx.signedIn !== false;
		const copy = describeThrottle(throttle, { signedIn, now });
		const tail = throttle.kind === THROTTLE.DAILY_CAP ? ' Set the Generate step to a free engine to keep going.' : '';
		return new StepError(`${copy.title}. ${copy.lead}${tail}`, {
			code: throttle.kind,
			retryAfter: throttle.waitSeconds,
			autoRetry: throttle.autoRetry && throttle.waitSeconds <= AUTO_RETRY_MAX_SECONDS,
			actions: copy.actions.includes('signin') ? [signIn] : [],
		});
	}

	const d = describeForgeError({ status, body, now });
	const message = d.known ? d.message : server || d.message;
	return new StepError(message, { code: code || `http_${status}`, retryAfter: d.retry === 'wait' ? d.retryAfter : 0 });
}

/**
 * The sentence for a job whose poll came back failed. The generation poll masks
 * provider text already; tool polls relay worker text, which usually names a
 * vendor or a runtime and is replaced.
 */
export function jobFailedMessage(what, text) {
	const safe = safeJobErrorText(text);
	if (safe) return `${what} failed: ${safe}`;
	return `${what} failed. The engine stopped before it finished. Retry this step, or pick another engine for it.`;
}

/** The Retry button's label: plain, or with the stated wait in readable units. */
export function retryLabel(seconds) {
	const s = Number(seconds) || 0;
	return s > 0 ? `Retry (wait ~${formatCountdown(s)})` : 'Retry';
}
