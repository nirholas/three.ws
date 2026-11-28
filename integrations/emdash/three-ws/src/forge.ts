// three.ws Forge client for the EmDash sandbox.
//
// Every call resolves to one of four outcomes the plugin acts on:
//   done     the GLB is ready (a cached prompt answers this on submit)
//   pending  the job is still generating; poll again later
//   retry    a transient refusal (busy lane, rate limit, timeout); try again later
//   fatal    the request can never succeed as sent; fail the model
//
// The classification mirrors the Supabase and n8n integrations, so every
// three.ws integration reads the same API answer the same way.

export const FORGE_ORIGIN = "https://three.ws";
export const FORGE_HOST = "three.ws";
export const API_KEYS_URL = "https://three.ws/dashboard/api-keys";
export const FORGE_CLIENT = "emdash";

export type Tier = "draft" | "standard" | "high";
export const TIERS: readonly Tier[] = ["draft", "standard", "high"];

export type ForgeOutcome =
	| {
			kind: "done";
			glbUrl: string;
			/** False when three.ws could not copy the mesh into its own storage yet. */
			durable: boolean;
			jobId?: string;
			backend?: string;
			previewImageUrl?: string;
	  }
	| {
			kind: "pending";
			jobId: string;
			status: string;
			backend?: string;
			previewImageUrl?: string;
			etaSeconds?: number;
	  }
	| {
			kind: "retry";
			code: string;
			message: string;
			retryAfterS: number;
			until?: string;
			quota?: boolean;
	  }
	| { kind: "fatal"; code: string; message: string };

/** The slice of `ctx.http` the client needs. */
export interface ForgeFetch {
	fetch(url: string, init?: RequestInit): Promise<Response>;
}

type Json = Record<string, unknown>;

const SIGN_IN_MESSAGE = `three.ws rejected the API key. Create a free key at ${API_KEYS_URL} and save it in this plugin's settings.`;

function str(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function retryAfterSeconds(body: Json, headers: Headers | undefined, fallback: number): number {
	const fromBody = Number(body.retry_after);
	if (Number.isFinite(fromBody) && fromBody > 0) return Math.min(fromBody, 3600);
	const fromHeader = Number(headers?.get("retry-after"));
	if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.min(fromHeader, 3600);
	return fallback;
}

/** Resolve a URL the API returned (absolute or root-relative) against three.ws. */
export function absoluteUrl(value: string): string {
	return new URL(value, FORGE_ORIGIN).toString();
}

/**
 * Turn one Forge HTTP answer into an outcome. Pure, so the mapping from every
 * status and error code the API documents is tested on its own.
 */
export function classify(httpStatus: number, body: Json, headers?: Headers, now = Date.now()): ForgeOutcome {
	const error = str(body.error);
	const message =
		str(body.message) ?? str(body.detail) ?? error ?? `three.ws answered HTTP ${httpStatus}.`;
	const glb = str(body.glb_url);
	const jobId = str(body.job_id) ?? str(body.id);
	const previewImageUrl = str(body.preview_image_url);

	// On a 2xx the status field decides: a failed poll is a 200 whose `error`
	// holds the reason as prose, not a code.
	if (httpStatus >= 200 && httpStatus < 300 && (!error || body.status === "failed")) {
		const status = str(body.status) ?? (glb ? "done" : "pending");
		if (status === "done" && glb) {
			return {
				kind: "done",
				glbUrl: absoluteUrl(glb),
				// Older answers and cached results omit the flag; only an explicit
				// false means the URL is a short-lived provider delivery link.
				durable: body.durable !== false,
				jobId,
				backend: str(body.backend),
				previewImageUrl: previewImageUrl ? absoluteUrl(previewImageUrl) : undefined,
			};
		}
		if (status === "failed") {
			return {
				kind: "fatal",
				code: "generation_failed",
				message: str(body.error) ?? "three.ws could not generate this model.",
			};
		}
		if (jobId) {
			const eta = Number(body.eta_seconds);
			return {
				kind: "pending",
				jobId,
				status,
				backend: str(body.backend),
				previewImageUrl: previewImageUrl ? absoluteUrl(previewImageUrl) : undefined,
				etaSeconds: Number.isFinite(eta) && eta > 0 ? eta : undefined,
			};
		}
		return {
			kind: "retry",
			code: "no_job",
			message: "three.ws accepted the request but returned no job id.",
			retryAfterS: 15,
		};
	}

	if (httpStatus === 401 || httpStatus === 403 || error === "sign_in_required") {
		return { kind: "fatal", code: "sign_in_required", message: SIGN_IN_MESSAGE };
	}
	if (httpStatus === 429) {
		const until = str(body.reset_at);
		const quota = Boolean(until) && body.limit === "generation_daily";
		const wait = quota
			? Math.max(60, Math.ceil((Date.parse(until as string) - now) / 1000))
			: retryAfterSeconds(body, headers, 60);
		return { kind: "retry", code: error ?? "rate_limited", message, retryAfterS: wait, until, quota };
	}
	if (httpStatus === 409 && error === "idempotency_in_progress") {
		return { kind: "retry", code: error, message, retryAfterS: retryAfterSeconds(body, headers, 5) };
	}
	if (httpStatus === 408 || httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
		// generation_failed is a 502 from a lane that ran and failed; retrying
		// gives the failover chain another pass, which often lands.
		return {
			kind: "retry",
			code: error ?? `http_${httpStatus}`,
			message,
			retryAfterS: retryAfterSeconds(body, headers, 30),
		};
	}
	return { kind: "fatal", code: error ?? `http_${httpStatus}`, message };
}

export class TimeoutError extends Error {
	constructor(ms: number) {
		super(`three.ws did not answer within ${Math.round(ms / 1000)}s.`);
		this.name = "TimeoutError";
	}
}

/**
 * Race a promise against a deadline. AbortSignal does not cross the sandbox
 * bridge, so the plugin stops waiting instead of cancelling the request. That
 * is safe for submits: the Idempotency-Key lets the next attempt collect the
 * answer the abandoned request produced.
 */
export async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new TimeoutError(ms)), ms);
	});
	try {
		return await Promise.race([promise, deadline]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

async function call(
	http: ForgeFetch,
	apiKey: string,
	method: "GET" | "POST",
	path: string,
	timeoutMs: number,
	extraHeaders: Record<string, string> = {},
	body?: Json,
): Promise<ForgeOutcome> {
	let response: Response;
	let text: string;
	try {
		response = await withDeadline(
			http.fetch(`${FORGE_ORIGIN}${path}`, {
				method,
				headers: {
					authorization: `Bearer ${apiKey}`,
					accept: "application/json",
					"x-forge-client": FORGE_CLIENT,
					...(body ? { "content-type": "application/json" } : {}),
					...extraHeaders,
				},
				body: body ? JSON.stringify(body) : undefined,
			}),
			timeoutMs,
		);
		text = await response.text();
	} catch (err) {
		const timedOut = err instanceof TimeoutError;
		return {
			kind: "retry",
			code: timedOut ? "timeout" : "network",
			message: timedOut
				? err.message
				: `Could not reach three.ws: ${err instanceof Error ? err.message : String(err)}`,
			retryAfterS: timedOut ? 5 : 15,
		};
	}
	let parsed: Json = {};
	if (text) {
		try {
			const value: unknown = JSON.parse(text);
			if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Json;
		} catch {
			parsed = { message: `three.ws answered HTTP ${response.status} with a non-JSON body.` };
		}
	}
	return classify(response.status, parsed, response.headers);
}

export interface SubmitInput {
	/** Stable per model; becomes the Idempotency-Key. */
	id: string;
	prompt: string;
	tier: Tier;
}

/**
 * Start a generation. The model id is the Idempotency-Key, so a submit that
 * outlives the sandbox deadline is collected by the next attempt instead of
 * starting a second generation.
 */
export function submitModel(
	http: ForgeFetch,
	apiKey: string,
	input: SubmitInput,
	timeoutMs: number,
): Promise<ForgeOutcome> {
	return call(
		http,
		apiKey,
		"POST",
		"/api/forge",
		timeoutMs,
		{ "idempotency-key": idempotencyKey(input.id) },
		{ prompt: input.prompt.trim(), tier: input.tier, path: "image", aspect_ratio: "1:1" },
	);
}

export function pollModel(
	http: ForgeFetch,
	apiKey: string,
	jobId: string,
	timeoutMs: number,
): Promise<ForgeOutcome> {
	return call(http, apiKey, "GET", `/api/forge?job=${encodeURIComponent(jobId)}`, timeoutMs);
}

export function idempotencyKey(id: string): string {
	return `emdash-${id}`;
}

/** The hosted viewer page; it allows framing from any origin. */
export function viewerUrl(glbUrl: string): string {
	return `${FORGE_ORIGIN}/viewer?src=${encodeURIComponent(glbUrl)}`;
}

function escapeAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/** A paste-ready iframe for an EmDash HTML block or any page. */
export function embedHtml(glbUrl: string, title: string): string {
	return `<iframe src="${escapeAttr(viewerUrl(glbUrl))}" title="${escapeAttr(title)}" width="100%" height="480" style="border:0;border-radius:12px" loading="lazy" allow="fullscreen; xr-spatial-tracking" allowfullscreen></iframe>`;
}

/** True when a URL points at three.ws over HTTPS (the only host the plugin may fetch). */
export function isForgeUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "https:" && url.hostname === FORGE_HOST;
	} catch {
		return false;
	}
}
