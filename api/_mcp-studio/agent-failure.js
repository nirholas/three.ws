// The one failure shape every studio tool result has, whatever produced it.
//
// An agent with no person watching has to decide from the result alone: wait
// and call again, change the call, or stop and send a person somewhere. The
// studio's refusals grew up one at a time and named their reason three ways
// (failure_code from a submit, reason from a job check, status from the
// sign-in gate), or not at all (an input check, the content gate, a thrown
// handler error), and said `retryable` only when it was true. The dispatcher
// (./dispatch.js) runs every isError result through agentFailure() and every
// thrown error through thrownFailure(), so each one carries:
//
//   code         a stable snake_case id (FAILURE_CODES, or the tool's own
//                reason when it has a more specific one);
//   message      the plain sentence the tool already wrote;
//   retryable    true when the same call, unchanged, can succeed later;
//   retry_after  seconds to wait first, whenever retryable (and on the busy
//                job checks that say when to start a new generation);
//   help_url     the page a person should open: the API key page for a
//                missing account, the status page for a busy or broken
//                engine, the error reference in the docs otherwise.
//
// Every field the tool set is kept, so the ChatGPT widget (retryable on a
// check_job), the Teams bot (failure_code, reset_at) and the queue copy keep
// reading what they read. The text gains one closing line with the retry rule
// and the help link, for clients that read only text.

// code -> { retryable, wait (default retry_after s), help: 'keys'|'status'|'docs' }
const RULES = Object.freeze({
	sign_in_required: { retryable: false, help: 'keys' },
	insufficient_scope: { retryable: false, help: 'reconnect' },
	tool_not_granted: { retryable: false, help: 'reconnect' },
	busy: { retryable: true, wait: 30, help: 'status' },
	rate_limited: { retryable: true, wait: 60, help: 'docs' },
	daily_limit: { retryable: true, wait: 3600, help: 'docs' },
	timeout: { retryable: true, wait: 15, help: 'status' },
	provider_error: { retryable: true, wait: 30, help: 'status' },
	tier_unavailable: { retryable: true, wait: 60, help: 'status' },
	check_failed: { retryable: true, wait: 10, help: 'status' },
	service_unavailable: { retryable: true, wait: 5, help: 'status' },
	internal_error: { retryable: true, wait: 30, help: 'status' },
	lane_offline: { retryable: false, help: 'status' },
	not_configured: { retryable: false, help: 'status' },
	unknown_job: { retryable: false, help: 'docs' },
	generation_failed: { retryable: false, help: 'docs' },
	invalid_input: { retryable: false, help: 'docs' },
	safety_blocked: { retryable: false, help: 'docs' },
	idempotency_key_reused: { retryable: false, help: 'docs' },
	invalid_idempotency_key: { retryable: false, help: 'docs' },
	tool_error: { retryable: false, help: 'docs' },
});

/** Every code the studio's own tools answer with. */
export const FAILURE_CODES = Object.freeze(Object.keys(RULES));

// The sign-in gate names its reason in `status`; these are the statuses that
// are reasons rather than job states.
const STATUS_REASONS = new Set(['sign_in_required', 'insufficient_scope']);
const DOCS_PATH = '/docs/mcp-studio#errors';

function wholeSeconds(v) {
	const n = Number(v);
	return Number.isFinite(n) && n > 0 ? Math.ceil(n) : null;
}

function codeOf(sc) {
	const nested = sc.error && typeof sc.error === 'object' ? sc.error.code : null;
	const raw = sc.code || sc.failure_code || sc.reason || nested || (STATUS_REASONS.has(sc.status) ? sc.status : null);
	const code = typeof raw === 'string' && /^[a-z][a-z0-9_]*$/.test(raw) ? raw : 'tool_error';
	// A busy refusal that is the account's daily allowance, not a moment of load:
	// it says when the allowance resets and holds no place in line.
	if (code === 'busy' && !sc.queued && sc.reset_at && /daily/i.test(String(sc.limit || ''))) return 'daily_limit';
	return code;
}

// A job check on a submit that never ran (the generator refused it as busy,
// or its place in line needs the request made again): checking the same
// handle again returns the same answer, so it is not retryable, and its
// retry_after says when to start a new generation instead.
function isSettledJobAnswer(sc) {
	return Boolean(sc.job_id) && sc.status === 'failed';
}

function ruleFor(code, sc) {
	if (RULES[code]) return RULES[code];
	// A tool's own reason (a capture worker's, say): the upstream status decides.
	const http = Number(sc.http_status);
	if (http === 429 || http >= 500) return { retryable: true, wait: 30, help: 'status' };
	return { retryable: false, help: 'docs' };
}

function helpUrl(kind, sc, base) {
	if (kind === 'keys') return sc.api_keys_url || sc.sign_in_url || `${base}/dashboard/api-keys`;
	if (kind === 'reconnect') return sc.sign_in_url || `${base}/dashboard/settings#connected-apps`;
	if (kind === 'status') return `${base}/status`;
	return `${base}${DOCS_PATH}`;
}

function retryLine({ retryable, retry_after: wait }) {
	if (retryable) return wait ? `Retry: the same call can succeed in about ${wait} s.` : 'Retry: the same call can succeed shortly.';
	return 'Retry: calling again unchanged will not help.';
}

function firstText(result) {
	const block = Array.isArray(result?.content) ? result.content.find((c) => c && c.type === 'text') : null;
	return typeof block?.text === 'string' ? block.text : '';
}

/**
 * Give an isError tool result the shared failure facts. A success, or a result
 * already normalized, comes back unchanged.
 * @param {object} result a tool result
 * @param {{ base: string }} opts the deployment origin, for absolute links
 */
export function agentFailure(result, { base }) {
	if (!result || result.isError !== true) return result;
	const prior = result.structuredContent && typeof result.structuredContent === 'object' ? result.structuredContent : {};
	if (prior.code && typeof prior.retryable === 'boolean' && prior.help_url) return result;
	const text = firstText(result);
	const message = typeof prior.message === 'string' && prior.message ? prior.message : text || 'The tool call failed.';
	const code = codeOf(prior);
	const rule = ruleFor(code, prior);
	const settled = isSettledJobAnswer(prior) && (code === 'busy' || code === 'generation_failed');
	const retryable = settled ? false : typeof prior.retryable === 'boolean' ? prior.retryable : rule.retryable;
	const stated = wholeSeconds(prior.retry_after);
	const wait = stated || (retryable ? rule.wait || 10 : null);
	const help = helpUrl(rule.help, prior, base);
	// A tool that already reports its failure as an { code, message } object
	// (a capture worker's, say) keeps it; it is just as truthy as `true`.
	const sc = {
		...prior,
		error: prior.error && typeof prior.error === 'object' ? prior.error : true,
		code,
		message,
		retryable,
		...(wait ? { retry_after: wait } : {}),
		help_url: help,
	};
	const tail = [retryLine(sc), text.includes(help) ? '' : `Help: ${help}`].filter(Boolean).join(' ');
	const content = Array.isArray(result.content) && result.content.length ? [...result.content] : [{ type: 'text', text: message }];
	const at = content.findIndex((c) => c && c.type === 'text');
	const lead = at >= 0 ? content[at].text : message;
	content[at >= 0 ? at : 0] = { type: 'text', text: `${lead}\n${tail}` };
	return { ...result, content, structuredContent: sc };
}

/**
 * The failure result for an error a handler threw, from the message
 * mcp-error-sanitize.js already made safe to show.
 * @param {string} message the sanitized message
 * @param {{ base: string, userMessage?: boolean, code?: string }} opts
 */
export function thrownFailure(message, { base, userMessage = false, code = null } = {}) {
	let kind = 'tool_error';
	if (/^database temporarily unavailable/.test(message)) kind = 'service_unavailable';
	else if (/^internal error \(ref /.test(message)) kind = 'internal_error';
	else if (typeof code === 'string' && /^[a-z][a-z0-9_]*$/.test(code)) kind = code;
	else if (userMessage) kind = 'invalid_input';
	return agentFailure(
		{ content: [{ type: 'text', text: `Error: ${message}` }], structuredContent: { error: true, message, code: kind }, isError: true },
		{ base },
	);
}
