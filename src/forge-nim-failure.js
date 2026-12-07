// What the /forge-nim page tells a visitor when /api/forge-nim says no.
//
// Pure functions, no DOM: the page reads the status, JSON body and Retry-After
// header of a failed request and gets back a title, a message, and how long to
// hold the retry. A busy NIM, the per-account limit and a timeout each state a
// wait; honoring it is what keeps a visitor from hammering a NIM that already
// said it is full. Tests: tests/forge-nim-page.test.js.

const DEFAULT_WAIT_SECONDS = 20;
const MAX_WAIT_SECONDS = 3600;

// Answers that mean "come back later" carry a cooldown.
const WAIT_CODES = new Set(['nim_busy', 'rate_limited', 'nim_timeout']);

const TITLES = {
	nim_busy: 'The NIM is busy',
	rate_limited: 'Hourly limit reached',
	nim_timeout: 'The NIM took too long',
	nim_unconfigured: 'No NIM is wired here',
	nim_unreachable: 'Could not reach the NIM',
	nim_auth: 'The NIM refused the request',
	nim_bad_artifact: 'No usable model came back',
	nim_no_artifact: 'No usable model came back',
	nim_bad_response: 'No usable model came back',
	bad_base_url: 'That endpoint is not allowed',
	bad_image: 'That image cannot be used',
	no_image: 'Add a photo first',
	image_too_large: 'That image is too large',
	bad_image_url: 'That image link is not allowed',
	image_fetch_failed: 'Could not fetch that image',
	no_prompt: 'Describe the object first',
	sign_in_required: 'Sign in to reconstruct',
};

function parseHeaderSeconds(value) {
	if (value == null || value === '') return null;
	const n = Number(value);
	if (Number.isFinite(n)) return n;
	const at = Date.parse(String(value));
	return Number.isNaN(at) ? null : (at - Date.now()) / 1000;
}

function boundedWait(raw) {
	const n = Number(raw);
	if (!Number.isFinite(n) || n <= 0) return DEFAULT_WAIT_SECONDS;
	return Math.min(MAX_WAIT_SECONDS, Math.ceil(n));
}

/**
 * @param {{ status: number, body?: object, retryAfter?: string | null }} failure
 * @returns {{ title: string, message: string, waitSeconds: number, unconfigured: boolean, signInUrl: string | null }}
 */
export function nimFailure({ status, body = {}, retryAfter = null }) {
	const code = typeof body?.error === 'string' ? body.error : '';
	const said = body?.error_description || body?.message || '';
	const waits = WAIT_CODES.has(code) || ((status === 429 || status === 503) && !code);
	const waitSeconds = waits ? boundedWait(body?.retry_after ?? parseHeaderSeconds(retryAfter)) : 0;
	const signInUrl = code === 'sign_in_required' ? body?.sign_in_url || '/login' : null;

	let message = said;
	if (!message) {
		message =
			status >= 500
				? `This site's API answered ${status} without a reason. Try again shortly, or make the model on the hosted Forge at /forge.`
				: `The request was refused (${status}). Check the input and try again.`;
	}
	return {
		title: TITLES[code] || (status >= 500 ? 'Could not reconstruct' : 'Check the request'),
		message,
		waitSeconds,
		unconfigured: code === 'nim_unconfigured',
		signInUrl,
	};
}

// "9s" under a minute, "2:05" above it.
export function formatCountdown(seconds) {
	const s = Math.max(0, Math.ceil(seconds));
	if (s < 60) return `${s}s`;
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// A glTF 2.0 binary starts with the ASCII magic "glTF" in a 12-byte header.
export function isGlbBytes(bytes) {
	return bytes instanceof Uint8Array && bytes.length >= 12 &&
		bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;
}
