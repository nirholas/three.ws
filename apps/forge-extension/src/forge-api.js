// forge-api.js: the three.ws Forge REST client the extension runs on.
//
//   POST /api/forge            start a generation (text prompt or one image URL)
//   GET  /api/forge?job=<id>   read a job (public; the job id is the capability)
//   GET  /api/me               check that an API key belongs to a live account
//
// Every submit carries `Authorization: Bearer <API key>`. Every failure becomes a
// ForgeError whose message says what happened and what to do.
//
// Plain ES module with no imports, so it also runs in web pages and Node.

export const THREE_WS_ORIGIN = 'https://three.ws';
export const API_KEYS_URL = `${THREE_WS_ORIGIN}/dashboard/api-keys`;
export const TIERS = ['draft', 'standard', 'high'];
export const PROMPT_MIN = 3;
export const PROMPT_MAX = 1000;
/** Longer image links are refused: they would fill the extension's storage. */
export const IMAGE_URL_MAX = 8000;
/** Retry a short "busy, you're next" answer this many times before reporting it. */
export const BUSY_RETRIES = 3;
/** A 429 asking for a longer wait than this is a quota, not a queue: report it at once. */
export const MAX_BUSY_WAIT_S = 60;
/** three.ws may answer a submit only once the model is finished, which takes minutes. */
export const SUBMIT_TIMEOUT_MS = 6 * 60 * 1000;
export const READ_TIMEOUT_MS = 25 * 1000;

export class ForgeError extends Error {
	constructor(message, code, retryAfterSeconds) {
		super(message);
		this.name = 'ForgeError';
		this.code = code;
		if (retryAfterSeconds) this.retryAfterSeconds = retryAfterSeconds;
	}
}

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function viewerUrl(glbUrl) {
	return `${THREE_WS_ORIGIN}/viewer?src=${encodeURIComponent(glbUrl)}`;
}

export function looksLikeApiKey(value) {
	return /^sk_(live|test)_[A-Za-z0-9_-]{8,}$/.test(String(value || '').trim());
}

const PRIVATE_IPV4 = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.1[89]|22[4-9]|2[345]\d)\.[\d.]+$/;

/** `host` is a URL hostname, so addresses are already in their normal form. */
function isPrivateHost(host) {
	if (host.startsWith('[')) {
		const ip = host.slice(1, -1);
		// IPv6 forms that carry an IPv4 address: mapped, compatible and NAT64.
		const embedded = /^(?:::(?:ffff:)?|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
		if (embedded) {
			const [high, low] = [parseInt(embedded[1], 16), parseInt(embedded[2], 16)];
			return PRIVATE_IPV4.test(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
		}
		return /^(::1?$|fe[89ab][0-9a-f]:|f[cdf][0-9a-f]{2}:)/.test(ip);
	}
	const name = host.replace(/\.$/, '');
	return !name.includes('.') || /\.(local|localhost|internal|lan|home\.arpa)$/.test(name) || PRIVATE_IPV4.test(name);
}

/**
 * Why an image cannot be sent to Forge, or null when it can. Forge downloads the
 * image itself, so it needs a public http(s) link: an inline data: image or a
 * page-local blob: URL never leaves the browser.
 */
export function imageUrlProblem(url) {
	const value = String(url || '');
	if (/^data:/i.test(value)) {
		return 'This image is embedded in the page itself, so it has no public link Forge can download. Save it and upload it on three.ws/forge instead.';
	}
	if (/^blob:/i.test(value)) {
		return 'This image only exists inside this tab, so Forge cannot download it. Save it and upload it on three.ws/forge instead.';
	}
	if (value.length > IMAGE_URL_MAX) {
		return 'The link to this image is too long to send. Save the image and upload it on three.ws/forge instead.';
	}
	let parsed;
	try {
		parsed = new URL(value);
	} catch {
		return 'That image has no usable link. Try another image.';
	}
	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		return 'Forge can only download images from public http(s) links.';
	}
	if (parsed.username || parsed.password) {
		return 'The link to this image contains a login, so it was not sent. Save the image and upload it on three.ws/forge instead.';
	}
	if (isPrivateHost(parsed.hostname)) {
		return 'This image is on a private network, so Forge cannot reach it. Use an image from a public site.';
	}
	return null;
}

/** The JSON body for a text prompt or an image submission. Throws ForgeError on bad input. */
export function buildSubmitBody({ prompt, imageUrl, tier }) {
	const body = { tier: TIERS.includes(tier) ? tier : 'draft', aspect_ratio: '1:1' };
	if (imageUrl) {
		const problem = imageUrlProblem(imageUrl);
		if (problem) throw new ForgeError(problem, 'invalid_image_url');
		body.image_urls = [imageUrl];
		return body;
	}
	const text = String(prompt || '').trim();
	if (text.length < PROMPT_MIN) {
		throw new ForgeError(`Describe one subject in at least ${PROMPT_MIN} characters.`, 'invalid_prompt');
	}
	if (text.length > PROMPT_MAX) {
		throw new ForgeError(`Keep the description under ${PROMPT_MAX} characters.`, 'invalid_prompt');
	}
	body.prompt = text;
	body.path = 'image';
	return body;
}

/** Turn a non-2xx answer into a ForgeError that says what happened and what to do. */
export function failureFor(status, data = {}) {
	const message = str(data.message) || str(data.error_description);
	// A 403 with a message is a refusal of this request, not of the key.
	if (status === 401 || (status === 403 && !message) || data.error === 'sign_in_required') {
		return new ForgeError(
			'Your three.ws API key was not accepted. Open the extension settings and paste a current key from three.ws/dashboard/api-keys.',
			'sign_in_required',
		);
	}
	const code = str(data.error) || `http_${status}`;
	if (status === 429) {
		const retry = num(data.retry_after) || num(data.retryAfter);
		const wait = retry ? ` Try again in about ${Math.ceil(retry)}s.` : ' Try again in a minute.';
		const base = message || 'three.ws is busy right now.';
		return new ForgeError(/again/i.test(base) ? base : base + wait, code, retry || undefined);
	}
	if (status >= 500) {
		return new ForgeError(`${message || `three.ws could not start the model (HTTP ${status}).`} Try again in a moment.`, code);
	}
	return new ForgeError(message || `three.ws refused the request (HTTP ${status}).`, code);
}

/** Throws only when a success answer breaks off; an error answer still has its status. */
async function readJson(response) {
	try {
		const data = await response.json();
		return data && typeof data === 'object' ? data : {};
	} catch (err) {
		if (err instanceof SyntaxError || !response.ok) return {};
		throw err;
	}
}

function networkError() {
	return new ForgeError('Could not reach three.ws. Check your connection and try again.', 'network');
}

/**
 * Start a generation. Waits out a short queue (429 with a small retry_after),
 * which is a queue position rather than a failure.
 * Resolves with { jobId, glbUrl, previewImageUrl, etaSeconds, backend, creationId, mode }.
 */
export async function submitForge({
	apiKey,
	clientId,
	prompt,
	imageUrl,
	tier,
	fetchImpl = fetch,
	sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
	if (!looksLikeApiKey(apiKey)) {
		throw new ForgeError('Add your free three.ws API key in the extension settings first.', 'sign_in_required');
	}
	const body = buildSubmitBody({ prompt, imageUrl, tier });
	for (let attempt = 0; ; attempt++) {
		let response;
		try {
			response = await fetchImpl(`${THREE_WS_ORIGIN}/api/forge`, {
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					accept: 'application/json',
					authorization: `Bearer ${apiKey.trim()}`,
					...(clientId ? { 'x-forge-client': clientId } : {}),
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
			});
		} catch (err) {
			if (err?.name === 'TimeoutError') {
				throw new ForgeError(
					'three.ws took too long to answer. The model may still be building: look on three.ws/forge before you try again.',
					'timeout',
				);
			}
			throw networkError();
		}
		const data = await readJson(response).catch((err) => {
			throw new ForgeError(
				'The answer from three.ws broke off. The model may still be building: look on three.ws/forge before you try again.',
				err?.name === 'TimeoutError' ? 'timeout' : 'interrupted',
			);
		});
		if (response.status === 429 && attempt < BUSY_RETRIES) {
			const retry = num(data.retry_after) || num(data.retryAfter);
			if (retry !== null && retry <= MAX_BUSY_WAIT_S) {
				await sleep(Math.max(1, retry) * 1000);
				continue;
			}
		}
		if (!response.ok) throw failureFor(response.status, data);
		const glbUrl = data.status === 'done' ? str(data.glb_url) : null;
		const jobId = str(data.job_id);
		if (!glbUrl && !jobId) {
			throw new ForgeError('three.ws accepted the request but returned no job. Try again.', 'no_job');
		}
		return {
			jobId,
			glbUrl,
			creationId: str(data.creation_id),
			previewImageUrl: str(data.preview_image_url),
			etaSeconds: num(data.eta_seconds),
			backend: str(data.backend),
			mode: str(data.mode),
		};
	}
}

/**
 * Read one job. A server error, a rate limit or no answer reads as still pending,
 * so a poll loop simply checks again: a failed read says nothing about the model.
 * Resolves with { status: 'pending'|'done'|'failed', glbUrl, error, previewImageUrl,
 * etaRemainingSeconds, elapsedSeconds, progress }.
 */
export async function getJob({ jobId, clientId, fetchImpl = fetch }) {
	let response;
	let data;
	try {
		response = await fetchImpl(`${THREE_WS_ORIGIN}/api/forge?job=${encodeURIComponent(jobId)}`, {
			headers: { accept: 'application/json', ...(clientId ? { 'x-forge-client': clientId } : {}) },
			signal: AbortSignal.timeout(READ_TIMEOUT_MS),
		});
		data = await readJson(response);
	} catch {
		return { status: 'pending', transient: true };
	}
	if (response.status >= 500 || [408, 429].includes(response.status)) return { status: 'pending', transient: true };
	if (!response.ok) {
		const failure = failureFor(response.status, data);
		return { status: 'failed', error: failure.message, code: failure.code };
	}
	const common = {
		previewImageUrl: str(data.preview_image_url),
		etaRemainingSeconds: num(data.eta_remaining_seconds),
		elapsedSeconds: num(data.elapsed_seconds),
		progress: num(data.progress),
		backend: str(data.backend),
	};
	if (data.status === 'failed') {
		return {
			...common,
			status: 'failed',
			error: str(data.message) || str(data.error) || 'The model could not be made on three.ws.',
			code: 'generation_failed',
		};
	}
	if (data.status === 'done' && str(data.glb_url)) {
		return { ...common, status: 'done', glbUrl: str(data.glb_url), progress: 1 };
	}
	return { ...common, status: 'pending', serverStatus: str(data.status) };
}

/** Check a key against /api/me. Resolves with the account's display name, or throws ForgeError. */
export async function verifyApiKey({ apiKey, fetchImpl = fetch }) {
	if (!looksLikeApiKey(apiKey)) {
		throw new ForgeError('That does not look like a three.ws API key. Keys start with sk_live_.', 'invalid_key');
	}
	let response;
	let data;
	try {
		response = await fetchImpl(`${THREE_WS_ORIGIN}/api/me`, {
			headers: { accept: 'application/json', authorization: `Bearer ${apiKey.trim()}` },
			signal: AbortSignal.timeout(READ_TIMEOUT_MS),
		});
		data = await readJson(response);
	} catch {
		throw networkError();
	}
	if (response.status === 401 || response.status === 403) {
		throw new ForgeError('three.ws did not accept that key. It may be revoked or expired: create a new one.', 'invalid_key');
	}
	if (!response.ok) throw failureFor(response.status, data);
	const user = data.user;
	if (!user || !user.id) {
		throw new ForgeError('three.ws did not accept that key. Create a new one and paste it again.', 'invalid_key');
	}
	return { id: user.id, name: str(user.display_name) || str(user.handle) || str(user.username) || 'three.ws account' };
}
