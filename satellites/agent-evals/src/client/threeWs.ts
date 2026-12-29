/**
 * A client for the five three.ws endpoints the evals call: chat (SSE), speech recognition, speech
 * synthesis and the agent lists. It times what it sees so the runner can compute latency.
 */

import type { AgentAction, CapturedEvent } from '../core/types.ts';
import { serverSentEvents } from './sse.ts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type ErrorKind = 'http' | 'stream' | 'network' | 'timeout';

/** A call that failed. `status` is the HTTP status for `http` failures. */
export class ThreeWsError extends Error {
	readonly kind: ErrorKind;
	readonly stage: 'asr' | 'chat' | 'speak' | 'agents';
	readonly status: number | undefined;
	readonly retryAfterMs: number | undefined;
	/** Capacity refusals the client waited out before giving up on this call. */
	retries = 0;
	/** Time spent waiting between those attempts, in ms. */
	retryWaitMs = 0;

	constructor(
		kind: ErrorKind,
		stage: 'asr' | 'chat' | 'speak' | 'agents',
		message: string,
		status?: number,
		retryAfterMs?: number,
	) {
		super(message);
		this.name = 'ThreeWsError';
		this.kind = kind;
		this.stage = stage;
		this.status = status;
		this.retryAfterMs = retryAfterMs;
	}
}

export interface ChatTurn {
	role: 'user' | 'assistant';
	content: string;
}

export interface ChatRequest {
	message: string;
	history: readonly ChatTurn[];
	agentId: string;
	signal?: AbortSignal;
}

export interface ChatResult {
	/** The reply as it stands at the end: streamed chunks, or the guard's replacement. */
	text: string;
	actions: AgentAction[];
	model?: string;
	provider?: string;
	/** True when a `guard` event replaced the streamed text. */
	guarded: boolean;
	/** Stream events of the final attempt, timed. */
	events: CapturedEvent[];
	/** When the final attempt's request left. */
	tRequest: number;
	/** The first `chunk` (or `guard`) event; `done` when the reply came whole. */
	tFirstChunk: number;
	tDone: number;
	/** How many attempts were refused with 429/503 and retried. */
	retries: number;
	/** Time spent waiting between those attempts, in ms. */
	retryWaitMs: number;
}

export interface TranscribeResult {
	text: string;
	confidence?: number;
	language?: string;
	/** When the final attempt's request left, and when its answer was read. */
	tRequest: number;
	tEnd: number;
	retries: number;
	retryWaitMs: number;
}

export interface AgentSummary {
	id: string;
	name: string;
	description: string | null;
	isPublic: boolean;
}

export interface ClientOptions {
	baseUrl: string;
	apiKey: string;
	fetch?: FetchLike;
	now?: () => number;
	sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
	/** Attempts after the first when three.ws says it is at capacity. */
	maxRetries?: number;
	/** The longest single wait between attempts, in ms. */
	maxRetryWaitMs?: number;
}

const RETRY_STATUSES = new Set([429, 503, 504]);

export class ThreeWsClient {
	private readonly baseUrl: string;
	private readonly apiKey: string;
	private readonly fetchFn: FetchLike;
	private readonly now: () => number;
	private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
	private readonly maxRetries: number;
	private readonly maxRetryWaitMs: number;

	constructor(options: ClientOptions) {
		this.baseUrl = options.baseUrl.replace(/\/+$/, '');
		this.apiKey = options.apiKey;
		this.fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
		this.now = options.now ?? (() => performance.now());
		this.sleep = options.sleep ?? defaultSleep;
		this.maxRetries = options.maxRetries ?? 4;
		this.maxRetryWaitMs = options.maxRetryWaitMs ?? 30_000;
	}

	/** The most time one call can spend waiting out capacity refusals, in ms. */
	get retryBudgetMs(): number {
		return this.maxRetries * this.maxRetryWaitMs;
	}

	/** Runs one request, retrying while three.ws says it is at capacity. */
	private async request(
		stage: 'asr' | 'chat' | 'speak' | 'agents',
		path: string,
		init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> },
		signal: AbortSignal | undefined,
	): Promise<{ response: Response; retries: number; retryWaitMs: number; tRequest: number }> {
		let retries = 0;
		let retryWaitMs = 0;
		for (;;) {
			const tRequest = this.now();
			let response: Response;
			try {
				response = await this.fetchFn(`${this.baseUrl}${path}`, {
					...init,
					headers: { Authorization: `Bearer ${this.apiKey}`, ...init.headers },
					signal,
				});
			} catch (err) {
				throw networkFailure(stage, err, signal);
			}
			if (response.ok) return { response, retries, retryWaitMs, tRequest };
			const failure = await httpFailure(stage, response);
			if (RETRY_STATUSES.has(response.status) && retries < this.maxRetries) {
				const wait = Math.min(failure.retryAfterMs ?? 2000 * (retries + 1), this.maxRetryWaitMs);
				const slept = this.now();
				try {
					await this.sleep(wait, signal);
				} catch (err) {
					throw networkFailure(stage, err, signal);
				}
				retryWaitMs += this.now() - slept;
				retries += 1;
				continue;
			}
			failure.retries = retries;
			failure.retryWaitMs = retryWaitMs;
			throw failure;
		}
	}

	/** Sends one message to an agent and reads its streamed reply. */
	async chat(req: ChatRequest): Promise<ChatResult> {
		const { response, retries, retryWaitMs, tRequest } = await this.request(
			'chat',
			'/api/chat',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
				body: JSON.stringify({ message: req.message, agentId: req.agentId, history: req.history }),
			},
			req.signal,
		);
		if (!response.body)
			throw new ThreeWsError('stream', 'chat', 'three.ws answered without a stream');
		const events: CapturedEvent[] = [];
		let text = '';
		let guarded = false;
		let final: string | null = null;
		let actions: AgentAction[] = [];
		let model: string | undefined;
		let provider: string | undefined;
		let tFirstChunk: number | undefined;
		let tDone: number | undefined;
		let streamError: string | undefined;
		try {
			for await (const event of serverSentEvents(response.body)) {
				const ts = this.now();
				const type = typeof event.type === 'string' ? event.type : 'unknown';
				events.push({ name: type, ts });
				if (type === 'chunk' && typeof event.text === 'string') {
					tFirstChunk ??= ts;
					text += event.text;
				} else if (type === 'guard' && typeof event.text === 'string') {
					tFirstChunk ??= ts;
					text = event.text;
					guarded = true;
				} else if (type === 'done') {
					tDone = ts;
					final = typeof event.reply === 'string' ? event.reply : text;
					actions = toActions(event.actions);
					if (typeof event.model === 'string') model = event.model;
					if (typeof event.provider === 'string') provider = event.provider;
				} else if (type === 'error') {
					streamError = errorText(event);
				}
			}
		} catch (err) {
			throw networkFailure('chat', err, req.signal);
		}
		if (tDone === undefined) {
			// A stream that ended without `done`: a reply cut short keeps what came, one that never started fails.
			if (text.trim() === '') {
				throw new ThreeWsError(
					'stream',
					'chat',
					streamError ?? 'three.ws ended the stream without a reply',
				);
			}
			tDone = events.at(-1)?.ts ?? this.now();
		}
		const reply = guarded ? text : (final ?? text);
		return {
			text: reply,
			actions,
			model,
			provider,
			guarded,
			events,
			tRequest,
			tFirstChunk: tFirstChunk ?? tDone,
			tDone,
			retries,
			retryWaitMs,
		};
	}

	/** The words in a WAV recording (16 kHz mono); empty text when nothing was said. */
	async transcribe(wav: Uint8Array, signal?: AbortSignal): Promise<TranscribeResult> {
		const { response, retries, retryWaitMs, tRequest } = await this.request(
			'asr',
			'/api/asr',
			{ method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav },
			signal,
		);
		const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
		return {
			text: typeof body.text === 'string' ? body.text.trim() : '',
			confidence: typeof body.confidence === 'number' ? body.confidence : undefined,
			language: typeof body.language === 'string' ? body.language : undefined,
			tRequest,
			tEnd: this.now(),
			retries,
			retryWaitMs,
		};
	}

	/** `text` spoken as encoded audio. */
	async speak(
		text: string,
		voice?: string,
		signal?: AbortSignal,
	): Promise<{ audio: Uint8Array; contentType: string }> {
		const { response } = await this.request(
			'speak',
			'/api/tts/speak',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(voice ? { text, voice } : { text }),
			},
			signal,
		);
		return {
			audio: new Uint8Array(await response.arrayBuffer()),
			contentType: response.headers.get('content-type') ?? '',
		};
	}

	/** The agents of the account behind the API key. */
	async listAgents(signal?: AbortSignal): Promise<AgentSummary[]> {
		const { response } = await this.request('agents', '/api/agents', { method: 'GET' }, signal);
		return parseAgents(await response.json().catch(() => ({})), false);
	}

	/** Published agents anyone can talk to. */
	async listPublicAgents(limit = 24, signal?: AbortSignal): Promise<AgentSummary[]> {
		const { response } = await this.request(
			'agents',
			`/api/agents/public?limit=${String(limit)}`,
			{ method: 'GET' },
			signal,
		);
		return parseAgents(await response.json().catch(() => ({})), true);
	}
}

function parseAgents(body: unknown, isPublic: boolean): AgentSummary[] {
	const list = (body as { agents?: unknown }).agents;
	if (!Array.isArray(list)) return [];
	return list.flatMap((item: unknown) => {
		if (typeof item !== 'object' || item === null) return [];
		const { id, name, description } = item as Record<string, unknown>;
		if (typeof id !== 'string' || id === '') return [];
		return [
			{
				id,
				name: typeof name === 'string' && name !== '' ? name : id,
				description: typeof description === 'string' ? description : null,
				isPublic,
			},
		];
	});
}

function toActions(value: unknown): AgentAction[] {
	if (!Array.isArray(value)) return [];
	return value.filter(
		(item: unknown): item is AgentAction =>
			typeof item === 'object' &&
			item !== null &&
			typeof (item as { type?: unknown }).type === 'string' &&
			(item as { type: string }).type !== '',
	);
}

function errorText(event: Record<string, unknown>): string {
	for (const key of ['message', 'error', 'error_description']) {
		const value = event[key];
		if (typeof value === 'string' && value !== '') return value;
	}
	return 'three.ws reported an error while streaming the reply';
}

async function httpFailure(
	stage: 'asr' | 'chat' | 'speak' | 'agents',
	response: Response,
): Promise<ThreeWsError> {
	const body: unknown = await response.json().catch(() => undefined);
	let message = `three.ws answered ${String(response.status)}`;
	let retryAfterMs: number | undefined;
	if (typeof body === 'object' && body !== null) {
		const record = body as Record<string, unknown>;
		const detail = [record.error_description, record.error, record.message].find(
			(v): v is string => typeof v === 'string' && v !== '',
		);
		if (detail) message = `${message}: ${detail}`;
		if (typeof record.retry_after === 'number' && record.retry_after >= 0) {
			retryAfterMs = record.retry_after * 1000;
		}
	}
	const header = Number(response.headers.get('retry-after'));
	if (retryAfterMs === undefined && Number.isFinite(header) && header > 0)
		retryAfterMs = header * 1000;
	return new ThreeWsError('http', stage, message, response.status, retryAfterMs);
}

function networkFailure(
	stage: 'asr' | 'chat' | 'speak' | 'agents',
	err: unknown,
	signal: AbortSignal | undefined,
): ThreeWsError {
	if (err instanceof ThreeWsError) return err;
	const name = err instanceof Error ? err.name : '';
	if (signal?.aborted || name === 'AbortError' || name === 'TimeoutError') {
		return new ThreeWsError('timeout', stage, `the ${stage} call was aborted before it finished`);
	}
	const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
	const message = err instanceof Error ? err.message : String(err);
	return new ThreeWsError('network', stage, `${message}${cause}`);
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DOMException('aborted', 'AbortError'));
			return;
		}
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				reject(new DOMException('aborted', 'AbortError'));
			},
			{ once: true },
		);
	});
}
