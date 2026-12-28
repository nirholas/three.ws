// Structured failures for the 3D studio tools on /api/mcp-3d.
//
// An agent calling text_to_3d or generation_status cannot read a stack trace
// and cannot ask what "rate_limited" means. Every failure these tools return
// therefore carries the same four answers, in the shape the Scene Forge tools on
// this server already use (structuredContent.code / message / retry_after):
//
//   code         a stable machine string to branch on (CODES below)
//   message      one plain sentence saying what happened and what to do
//   retryable    whether calling again can work, and retry_after: after how
//                many seconds (always present on a throttle)
//   help_url     the page a human should open when the agent cannot fix it
//
// The guard wraps each tool handler: a known failure (our own throttle, the
// image ladder's codes, the reconstruction provider's codes, a submit that ran
// out of time) becomes an isError result with that shape instead of a bare
// "Error: <text>" or a JSON-RPC error whose message is a code. Anything it does
// not recognize is rethrown untouched, so the dispatcher's sanitizer still
// guards unknown internals and input-validation errors stay JSON-RPC errors.

import { env } from '../_lib/env.js';
import { spokenWait } from '../_lib/forge-capacity.js';

// The wall-clock a submit may hold the call open. Matches the free studio
// server's unstreamed call budget (STUDIO_UNSTREAMED_CALL_BUDGET_MS): clients
// with a 60 s tool timeout get an answer, a job handle or a structured
// timeout, well before they give up.
export const SUBMIT_BUDGET_MS = 40_000;

// The part of the budget text_to_3d leaves for the provider submit after the
// reference image is drawn. A reconstruction submit answers in a second or two
// when the worker is healthy; the rest goes to the image ladder.
export const SUBMIT_RESERVE_MS = 10_000;

export const CODES = Object.freeze({
	RATE_LIMITED: 'rate_limited',
	TIMEOUT: 'timeout',
	SAFETY_BLOCKED: 'safety_blocked',
	ENGINE_UNAVAILABLE: 'engine_unavailable',
	UPSTREAM_ERROR: 'upstream_error',
	INVALID_INPUT: 'invalid_input',
	UNKNOWN_JOB: 'unknown_job',
	GENERATION_FAILED: 'generation_failed',
});

function origin() {
	return env.APP_ORIGIN || 'https://three.ws';
}

export function helpUrl(kind = 'docs') {
	if (kind === 'status') return `${origin()}/status`;
	if (kind === 'keys') return `${origin()}/dashboard/api-keys`;
	return `${origin()}/docs/mcp-3d-studio`;
}

// A failure a tool raises on purpose. The guard renders it as-is.
export class AgentToolError extends Error {
	constructor(code, message, { retryable = false, retryAfter = null, help = 'docs', extra = {} } = {}) {
		super(message);
		this.name = 'AgentToolError';
		this.agentCode = code;
		this.retryable = retryable;
		this.retryAfter = retryAfter;
		this.help = help;
		this.extra = extra;
	}
}

function seconds(value, fallback) {
	const n = Number(value);
	return Number.isFinite(n) && n > 0 ? Math.max(1, Math.ceil(n)) : fallback;
}

// The isError result an agent reads. `extra` adds tool-specific fields (a ready
// reference image, the job_id) without changing the four common answers.
export function failureResult({ code, message, retryable = false, retryAfter = null, help = 'docs', extra = {} }) {
	const wait = retryable ? seconds(retryAfter, null) : null;
	const url = helpUrl(help);
	const retryLine = retryable ? (wait ? (wait > 120 ? `Retry in about ${spokenWait(wait)}, not before.` : `Retry in ${wait} s.`) : 'Retry now.') : 'Retrying the same call will not help.';
	return {
		content: [{ type: 'text', text: `${message} ${retryLine} Help: ${url}` }],
		structuredContent: {
			error: true,
			code,
			message,
			retryable,
			...(wait ? { retry_after: wait } : {}),
			help_url: url,
			...extra,
		},
		isError: true,
	};
}

// Our own per-account limiter (enforce in tools/studio.js) raises this.
export function rateLimitError(retryAfterSeconds) {
	const wait = seconds(retryAfterSeconds, 60);
	return new AgentToolError(CODES.RATE_LIMITED, `This account has reached its rate limit for this tool. Wait ${wait} s before calling it again.`, {
		retryable: true,
		retryAfter: wait,
		help: 'docs',
	});
}

// Map one thrown error to the agent answer, or null when it is not a failure
// class this module owns (the caller rethrows it).
export function classifyToolError(err) {
	if (!err) return null;
	if (err instanceof AgentToolError) {
		return { code: err.agentCode, message: err.message, retryable: err.retryable, retryAfter: err.retryAfter, help: err.help, extra: err.extra };
	}
	const extra = err.previewImageUrl ? { preview_image_url: err.previewImageUrl } : {};
	switch (err.code) {
		case 'rate_limited':
			return {
				code: CODES.RATE_LIMITED,
				message: err.stage === 'image' || err.queued
					? 'The image engine that draws the reference picture is busy right now.'
					: 'The 3D engine is busy right now and did not accept the job.',
				retryable: true,
				retryAfter: seconds(err.retryAfter, 15),
				help: 'status',
				extra,
			};
		// Our own limit, not a busy engine: it resets at a known time, so say when.
		case 'spend_limited':
			return {
				code: CODES.RATE_LIMITED,
				message: '3D generation is at capacity for now, so no job was started.',
				retryable: true,
				retryAfter: seconds(err.retryAfter, 60),
				help: 'status',
				extra: { ...extra, reason: 'spend_limited', ...(err.resetAt ? { reset_at: err.resetAt } : {}) },
			};
		case 'safety_blocked':
			return {
				code: CODES.SAFETY_BLOCKED,
				message: 'The image engine declined to draw this prompt. Describe one ordinary object in neutral words and call text_to_3d again.',
				retryable: false,
				help: 'docs',
				extra,
			};
		case 'unconfigured':
		case 'mode_unconfigured':
		case 'generation_unconfigured':
			return {
				code: CODES.ENGINE_UNAVAILABLE,
				message: 'The 3D engine this tool needs is not available on this server right now. The free studio server (/api/mcp-studio, tool forge_free) can make the model instead.',
				retryable: false,
				help: 'status',
				extra,
			};
		case 'provider_unreachable':
		case 'provider_error':
		case 'billing':
			return {
				code: CODES.UPSTREAM_ERROR,
				message: err.previewImageUrl
					? 'The reference image is ready, but the 3D engine did not accept the job. Call image_to_3d with that image to continue without drawing it again.'
					: 'The 3D engine did not accept the job (it was unreachable or answered with an error).',
				retryable: true,
				retryAfter: 30,
				help: 'status',
				extra,
			};
		default:
			return null;
	}
}

// Wrap a tool handler so known failures come back as structured results.
export function guardHandler(handler) {
	return async function guarded(...args) {
		try {
			return await handler(...args);
		} catch (err) {
			const failure = classifyToolError(err);
			if (!failure) throw err;
			return failureResult(failure);
		}
	};
}

// Race a step against the time left in the call. The step keeps running if it
// loses (a fetch cannot always be cancelled from here); its answer is dropped.
export async function withinBudget(promise, ms, onTimeout) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(onTimeout()), Math.max(1, ms));
	});
	try {
		return await Promise.race([promise, timeout]);
	} finally {
		clearTimeout(timer);
	}
}

export function submitTimeout(budgetMs, { previewImageUrl = null } = {}) {
	const s = Math.round(budgetMs / 1000);
	return new AgentToolError(
		CODES.TIMEOUT,
		previewImageUrl
			? `The reference image is ready, but the 3D engine did not accept the job within ${s} s. Call image_to_3d with that image to continue without drawing it again, or call text_to_3d again.`
			: `The 3D engine did not accept the job within ${s} s, so no job was started.`,
		{ retryable: true, retryAfter: 10, help: 'status', extra: previewImageUrl ? { preview_image_url: previewImageUrl } : {} },
	);
}

// The provider with its submit held to the call budget. Every studio job tool
// submits through this, so a reconstruction worker that accepts the connection
// and stalls (the provider itself allows 60 s x 2 attempts) answers the agent
// with a structured timeout instead of holding the call past its client's
// timeout. status and the other methods pass through unchanged.
export function boundedSubmit(provider, budgetMs = SUBMIT_BUDGET_MS) {
	return Object.create(provider, {
		submit: {
			value: (request) => withinBudget(provider.submit(request), budgetMs, () => submitTimeout(budgetMs)),
		},
	});
}

export function imageTimeout(budgetMs) {
	return new AgentToolError(
		CODES.TIMEOUT,
		`The reference image was not drawn within ${Math.round(budgetMs / 1000)} s, so no job was started.`,
		{ retryable: true, retryAfter: 15, help: 'status' },
	);
}

export function invalidInput(message) {
	return failureResult({ code: CODES.INVALID_INPUT, message, retryable: false, help: 'docs' });
}
