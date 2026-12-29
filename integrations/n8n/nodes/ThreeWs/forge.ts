// REST client for three.ws generation: Forge (POST /api/forge, GET /api/forge?job=),
// auto-rigging (POST /api/forge?action=rig) and conversational refinement
// (POST /api/forge-iterate). Every call goes through `call`, which reads the
// status code itself so a three.ws explanation ("message") reaches the user
// instead of a bare HTTP error.

export const DEFAULT_BASE_URL = 'https://three.ws';
export const API_KEYS_URL = 'https://three.ws/dashboard/api-keys';
export const POLL_INTERVAL_MS = 4000;

export type Tier = 'draft' | 'standard' | 'high';

export interface HttpOptions {
	method: 'GET' | 'POST';
	url: string;
	headers?: Record<string, string>;
	body?: Record<string, unknown>;
	timeout?: number;
	/** Read the body as raw bytes (images) instead of JSON. */
	binary?: boolean;
}

export interface HttpResponse {
	statusCode: number;
	body: unknown;
	headers?: Record<string, unknown>;
}

/** Sends one request and resolves with the response whatever its status code. */
export type HttpRequest = (options: HttpOptions) => Promise<HttpResponse>;

export const SIGN_IN_MESSAGE = `three.ws needs a signed-in account for this, and the request had no valid API key. Create a free key at ${API_KEYS_URL} and save it in the node's three.ws API credential.`;

export class ForgeFailure extends Error {
	constructor(
		message: string,
		readonly code: string,
		readonly retryAfterSeconds?: number,
	) {
		super(message);
		this.name = 'ForgeFailure';
	}
}

type Json = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function normalizeBaseUrl(value: string | undefined): string {
	return (value?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function viewerUrl(baseUrl: string, glbUrl: string): string {
	return `${baseUrl}/viewer?src=${encodeURIComponent(glbUrl)}`;
}

/** A JSON body, also when it arrived as bytes because the caller asked for binary. */
function jsonBody(body: unknown): Json {
	if (
		body &&
		typeof body === 'object' &&
		!(body instanceof ArrayBuffer) &&
		!ArrayBuffer.isView(body)
	) {
		return body as Json;
	}
	try {
		// A Buffer or typed array is a view into a larger (often pooled) block, so
		// decode only its own bytes, never the whole underlying ArrayBuffer.
		const text =
			typeof body === 'string'
				? body
				: ArrayBuffer.isView(body)
					? Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString('utf8')
					: Buffer.from(body as ArrayBuffer).toString('utf8');
		const parsed = JSON.parse(text) as unknown;
		return parsed && typeof parsed === 'object' ? (parsed as Json) : {};
	} catch {
		return {};
	}
}

/** Turn a non-2xx answer into a ForgeFailure that says what happened and what to do. */
export function failureFor(statusCode: number, body: unknown): ForgeFailure {
	const data = jsonBody(body);
	if (statusCode === 401 || statusCode === 403 || data.error === 'sign_in_required') {
		return new ForgeFailure(SIGN_IN_MESSAGE, 'sign_in_required');
	}
	const message = str(data.message) ?? str(data.error_description) ?? null;
	const code = str(data.error) ?? `http_${statusCode}`;
	if (statusCode === 429) {
		const retry = num(data.retry_after) ?? undefined;
		const wait = retry
			? ` Wait about ${retry}s and run the node again.`
			: ' Wait a minute and run the node again.';
		return new ForgeFailure(
			`${message ?? 'three.ws is busy right now.'}${message?.match(/again/i) ? '' : wait}`,
			code,
			retry,
		);
	}
	if (statusCode >= 500) {
		return new ForgeFailure(
			`${message ?? `three.ws could not complete the request (HTTP ${statusCode}).`} Run the node again in a moment.`,
			code,
		);
	}
	return new ForgeFailure(message ?? `three.ws refused the request (HTTP ${statusCode}).`, code);
}

export async function call(http: HttpRequest, options: HttpOptions): Promise<Json> {
	const response = await http(options);
	if (response.statusCode < 200 || response.statusCode >= 300)
		throw failureFor(response.statusCode, response.body);
	return jsonBody(response.body);
}

/** Retry a short "busy, you're next" answer this many times before reporting it. */
export const BUSY_RETRIES = 3;
/** A 429 that asks for a longer wait than this is a quota, not a queue: report it at once. */
export const MAX_BUSY_WAIT_S = 60;

/**
 * Send a create request, waiting out a short queue. three.ws answers 429 with
 * retry_after when the generator is momentarily full; that is a queue position,
 * so the node waits and asks again instead of failing the workflow.
 */
export async function sendWithBusyRetry(
	http: HttpRequest,
	options: HttpOptions,
	sleep: Clock['sleep'],
): Promise<HttpResponse> {
	for (let attempt = 0; ; attempt++) {
		const response = await http(options);
		if (response.statusCode !== 429 || attempt >= BUSY_RETRIES) return response;
		const retry = num(jsonBody(response.body).retry_after);
		if (retry === null || retry > MAX_BUSY_WAIT_S) return response;
		await sleep(Math.max(1, retry) * 1000);
	}
}

async function create(
	http: HttpRequest,
	options: HttpOptions,
	sleep: Clock['sleep'],
): Promise<Json> {
	const response = await sendWithBusyRetry(http, options, sleep);
	if (response.statusCode < 200 || response.statusCode >= 300)
		throw failureFor(response.statusCode, response.body);
	return jsonBody(response.body);
}

export async function callBinary(http: HttpRequest, options: HttpOptions): Promise<Buffer> {
	const response = await http({ ...options, binary: true });
	if (response.statusCode < 200 || response.statusCode >= 300)
		throw failureFor(response.statusCode, response.body);
	const body = response.body;
	if (Buffer.isBuffer(body)) return body;
	if (body instanceof ArrayBuffer) return Buffer.from(body);
	if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
	throw new ForgeFailure('three.ws answered without image bytes. Run the node again.', 'no_image');
}

// ── generation ─────────────────────────────────────────────────────────────

export interface Clock {
	sleep: (ms: number) => Promise<void>;
	now?: () => number;
}

export interface Submission {
	jobId: string | null;
	/** Set when Forge answered from its result cache: the model is already done. */
	glbUrl: string | null;
	backend: string | null;
	etaSeconds: number | null;
}

export interface GenerationOutput {
	status: 'done' | 'pending';
	jobId: string | null;
	glbUrl: string | null;
	viewerUrl: string | null;
	previewImageUrl: string | null;
	prompt: string | null;
	backend: string | null;
	rigged: boolean;
	progress: number | null;
	etaSeconds: number | null;
	[key: string]: unknown;
}

function forgeHeaders(handle: string, idempotencyKey?: string): Record<string, string> {
	return {
		'x-forge-client': handle,
		...(idempotencyKey ? { 'idempotency-key': idempotencyKey.slice(0, 200) } : {}),
	};
}

function submission(body: Json): Submission {
	const done = body.status === 'done' && str(body.glb_url);
	const jobId = str(body.job_id);
	if (!done && !jobId) {
		throw new ForgeFailure(
			'three.ws accepted the request but returned no job ID. Run the node again.',
			'no_job',
		);
	}
	return {
		jobId,
		glbUrl: done ? (body.glb_url as string) : null,
		backend: str(body.backend),
		etaSeconds: num(body.eta_seconds),
	};
}

export interface ForgeRequest {
	prompt?: string;
	imageUrl?: string;
	tier: Tier;
	/** Requested rest pose for a character (text prompts only). */
	pose?: 't' | 'a';
}

/** Start a Forge generation from a text prompt or one reference image. */
export async function submitForge(
	http: HttpRequest,
	baseUrl: string,
	handle: string,
	request: ForgeRequest,
	sleep: Clock['sleep'],
	idempotencyKey?: string,
): Promise<Submission> {
	const body: Json = { tier: request.tier, aspect_ratio: '1:1' };
	if (request.imageUrl) {
		if (!/^https?:\/\//i.test(request.imageUrl)) {
			throw new ForgeFailure(
				'The image URL must be a public http(s) link to a picture.',
				'invalid_image_url',
			);
		}
		body.image_urls = [request.imageUrl];
	} else {
		const prompt = (request.prompt ?? '').trim();
		if (prompt.length < 3)
			throw new ForgeFailure('Describe one subject in at least 3 characters.', 'invalid_prompt');
		body.prompt = prompt;
		body.path = 'image';
		if (request.pose) body.pose = request.pose;
	}
	const result = await create(
		http,
		{
			method: 'POST',
			url: `${baseUrl}/api/forge`,
			headers: forgeHeaders(handle, idempotencyKey),
			body,
			timeout: 240000,
		},
		sleep,
	);
	return submission(result);
}

/** Start auto-rigging a static humanoid GLB. */
export async function submitRig(
	http: HttpRequest,
	baseUrl: string,
	handle: string,
	glbUrl: string,
	sleep: Clock['sleep'],
	idempotencyKey?: string,
): Promise<Submission> {
	if (!/^https?:\/\//i.test(glbUrl)) {
		throw new ForgeFailure(
			'The model URL must be a public http(s) link to a GLB file.',
			'invalid_glb_url',
		);
	}
	const result = await create(
		http,
		{
			method: 'POST',
			url: `${baseUrl}/api/forge?action=rig`,
			headers: forgeHeaders(handle, idempotencyKey),
			body: { glb_url: glbUrl },
			timeout: 120000,
		},
		sleep,
	);
	return submission(result);
}

export interface JobState {
	status: 'done' | 'pending';
	jobId: string;
	glbUrl: string | null;
	backend: string | null;
	previewImageUrl: string | null;
	progress: number | null;
	etaSeconds: number | null;
	raw: Json;
}

/**
 * Read one job. A finished job carries its GLB; a failed one throws with the
 * reason three.ws gives. Busy gateways (502/503/504) and rate limits read as
 * still pending, so a poll loop simply checks again.
 */
export async function getJob(
	http: HttpRequest,
	baseUrl: string,
	handle: string,
	jobId: string,
): Promise<JobState> {
	if (!jobId) throw new ForgeFailure("Enter the 'Job ID' a generation returned.", 'missing_job');
	const response = await http({
		method: 'GET',
		url: `${baseUrl}/api/forge?job=${encodeURIComponent(jobId)}`,
		headers: { 'x-forge-client': handle },
		timeout: 60000,
	});
	const pending = (raw: Json): JobState => ({
		status: 'pending',
		jobId,
		glbUrl: null,
		backend: str(raw.backend),
		previewImageUrl: str(raw.preview_image_url),
		progress: num(raw.progress),
		etaSeconds: num(raw.eta_seconds),
		raw,
	});
	if ([429, 502, 503, 504].includes(response.statusCode)) return pending(jsonBody(response.body));
	if (response.statusCode < 200 || response.statusCode >= 300)
		throw failureFor(response.statusCode, response.body);
	const raw = jsonBody(response.body);
	if (raw.status === 'failed') {
		throw new ForgeFailure(
			`${str(raw.error) ?? str(raw.message) ?? 'The generation stopped on three.ws.'} Start a new one.`,
			'generation_failed',
		);
	}
	if (raw.status === 'done' && str(raw.glb_url)) {
		return {
			...pending(raw),
			status: 'done',
			glbUrl: raw.glb_url as string,
			progress: 1,
			etaSeconds: 0,
		};
	}
	return pending(raw);
}

/** Poll a job until its model is done, or stop at the timeout with the job ID to collect later. */
export async function waitForJob(
	http: HttpRequest,
	baseUrl: string,
	handle: string,
	jobId: string,
	timeoutMs: number,
	{ sleep, now = Date.now }: Clock,
): Promise<JobState> {
	const start = now();
	for (;;) {
		const state = await getJob(http, baseUrl, handle, jobId);
		if (state.status === 'done') return state;
		if (now() - start + POLL_INTERVAL_MS > timeoutMs) {
			throw new ForgeFailure(
				`The model was still rendering after ${Math.round((now() - start) / 1000)}s. It keeps running on three.ws: ` +
					`collect it with the Job > Get operation and job ID ${jobId}, or raise 'Timeout (Seconds)'.`,
				'timeout',
			);
		}
		await sleep(POLL_INTERVAL_MS);
	}
}

export function doneOutput(
	baseUrl: string,
	glbUrl: string,
	extra: Partial<GenerationOutput> = {},
): GenerationOutput {
	return {
		status: 'done',
		jobId: null,
		glbUrl,
		viewerUrl: viewerUrl(baseUrl, glbUrl),
		previewImageUrl: null,
		prompt: null,
		backend: null,
		rigged: false,
		progress: 1,
		etaSeconds: 0,
		...extra,
	};
}

export function jobOutput(
	baseUrl: string,
	state: JobState,
	extra: Partial<GenerationOutput> = {},
): GenerationOutput {
	if (state.status === 'done' && state.glbUrl) {
		return doneOutput(baseUrl, state.glbUrl, {
			jobId: state.jobId,
			backend: state.backend,
			previewImageUrl: state.previewImageUrl,
			...extra,
		});
	}
	return {
		status: 'pending',
		jobId: state.jobId,
		glbUrl: null,
		viewerUrl: null,
		previewImageUrl: state.previewImageUrl,
		prompt: null,
		backend: state.backend,
		rigged: false,
		progress: state.progress,
		etaSeconds: state.etaSeconds,
		...extra,
	};
}

export interface RunOptions extends Clock {
	/** false: return the job ID at once instead of waiting for the model. */
	wait: boolean;
	timeoutMs: number;
}

/** Wait for a submission (or return it pending) and shape the result. */
export async function settle(
	http: HttpRequest,
	baseUrl: string,
	handle: string,
	submitted: Submission,
	options: RunOptions,
	extra: Partial<GenerationOutput> = {},
): Promise<GenerationOutput> {
	if (submitted.glbUrl) {
		return doneOutput(baseUrl, submitted.glbUrl, {
			jobId: submitted.jobId,
			backend: submitted.backend,
			...extra,
		});
	}
	const jobId = submitted.jobId as string;
	if (!options.wait) {
		return jobOutput(
			baseUrl,
			{
				status: 'pending',
				jobId,
				glbUrl: null,
				backend: submitted.backend,
				previewImageUrl: null,
				progress: 0,
				etaSeconds: submitted.etaSeconds,
				raw: {},
			},
			extra,
		);
	}
	const state = await waitForJob(http, baseUrl, handle, jobId, options.timeoutMs, options);
	return jobOutput(baseUrl, state, extra);
}

/**
 * Generate a character and rig it: Forge makes the mesh in a T-pose (or from
 * the reference image), then the rigger adds a humanoid skeleton. A mesh the
 * rigger turns down (an object with no limbs, several separate pieces) still
 * comes back as a usable static model, with the reason in `rigNote`.
 */
export async function generateAvatar(
	http: HttpRequest,
	baseUrl: string,
	handle: string,
	request: { prompt?: string; imageUrl?: string },
	options: Clock & { timeoutMs: number; idempotencyKey?: string },
): Promise<GenerationOutput> {
	const now = options.now ?? Date.now;
	const started = now();
	const meshJob = await submitForge(
		http,
		baseUrl,
		handle,
		{ ...request, tier: 'high', pose: request.imageUrl ? undefined : 't' },
		options.sleep,
		options.idempotencyKey,
	);
	const mesh = await settle(http, baseUrl, handle, meshJob, { ...options, wait: true });
	const meshUrl = mesh.glbUrl as string;
	const remaining = Math.max(120000, options.timeoutMs - (now() - started));
	let rigged: GenerationOutput | null = null;
	let reason = 'the rigger did not answer.';
	try {
		const rigJob = await submitRig(
			http,
			baseUrl,
			handle,
			meshUrl,
			options.sleep,
			options.idempotencyKey ? `${options.idempotencyKey}-rig` : undefined,
		);
		rigged = await settle(http, baseUrl, handle, rigJob, {
			...options,
			wait: true,
			timeoutMs: remaining,
		});
	} catch (caught) {
		if (caught instanceof ForgeFailure && caught.code === 'sign_in_required')
			reason = SIGN_IN_MESSAGE;
		else if (caught instanceof Error) reason = caught.message;
	}
	// A missing account stops the run; any other rigging outcome still leaves a
	// finished mesh worth handing back, with the reason it is static.
	if (reason === SIGN_IN_MESSAGE) throw new ForgeFailure(SIGN_IN_MESSAGE, 'sign_in_required');
	if (rigged) {
		return {
			...rigged,
			rigged: true,
			prompt: request.prompt ?? null,
			previewImageUrl: mesh.previewImageUrl,
			meshUrl,
		};
	}
	return {
		...mesh,
		prompt: request.prompt ?? null,
		rigged: false,
		meshUrl,
		rigNote: `The mesh was generated but auto-rigging did not finish: ${reason} Run Model > Rig on 'glbUrl' to try again.`,
	};
}

export type RefineMode = 'auto' | 'look' | 'shape' | 'variation';

export interface RefineRequest {
	glbUrl: string;
	instruction: string;
	parentPrompt?: string;
	mode: RefineMode;
}

/**
 * Make a new version of a model from a plain-language change. three.ws decides
 * whether the change is a surface restyle (fast, keeps the mesh) or a new shape,
 * unless `mode` says which. The call waits for the new model on the server.
 */
export async function refineModel(
	http: HttpRequest,
	baseUrl: string,
	handle: string,
	request: RefineRequest,
	sleep: Clock['sleep'],
): Promise<GenerationOutput> {
	if (!/^https?:\/\//i.test(request.glbUrl)) {
		throw new ForgeFailure(
			'The model URL must be a public http(s) link to a GLB file.',
			'invalid_glb_url',
		);
	}
	const instruction = request.instruction.trim();
	if (!instruction && request.mode !== 'variation') {
		throw new ForgeFailure(
			"Describe the change in 'Instruction', for example 'make it metallic'.",
			'invalid_instruction',
		);
	}
	const body: Json = { glb_url: request.glbUrl, instruction, mode: request.mode };
	if (request.parentPrompt?.trim()) body.parent_prompt = request.parentPrompt.trim();
	const response = await sendWithBusyRetry(
		http,
		{
			method: 'POST',
			url: `${baseUrl}/api/forge-iterate`,
			headers: { 'x-forge-client': handle },
			body,
			timeout: 300000,
		},
		sleep,
	);
	const data = jsonBody(response.body);
	// The server stopped waiting but the job is alive: hand back the job ID.
	if (response.statusCode === 504 && str(data.job_id)) {
		return jobOutput(
			baseUrl,
			{
				status: 'pending',
				jobId: data.job_id as string,
				glbUrl: null,
				backend: null,
				previewImageUrl: null,
				progress: null,
				etaSeconds: null,
				raw: data,
			},
			{ changeType: str(data.kind), instruction },
		);
	}
	if (response.statusCode < 200 || response.statusCode >= 300)
		throw failureFor(response.statusCode, response.body);
	const glbUrl = str(data.glbUrl);
	if (!glbUrl)
		throw new ForgeFailure(
			'three.ws answered without the new model. Run the node again.',
			'no_model',
		);
	return doneOutput(baseUrl, glbUrl, {
		viewerUrl: str(data.viewerUrl) ?? viewerUrl(baseUrl, glbUrl),
		prompt: str(data.prompt),
		changeType: str(data.kind),
		instruction: str(data.instruction),
		seed: num(data.seed),
		creationId: str(data.creationId),
		versions: Array.isArray(data.lineage) ? data.lineage : [],
	});
}
