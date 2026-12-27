// A client for a hosted MCP server three.ws runs on another origin
// (motion.three.ws, 3d-toolkit.three.ws), for the sources that proxy one into
// the unified registry (api/_mcpall/sources-3d.js).
//
// tools/list never comes here: a proxied source lists the committed snapshot of
// the upstream catalog (data/mcp-remote/<id>.json), so a slow or down upstream
// can never break tools/list on /mcp or /mcp/3d. Only tools/call reaches the
// upstream, and every way it can fail turns into a tool error result the model
// can read, never a thrown protocol error:
//
//   - each call has a deadline (an upstream that hangs is cut off, the caller
//     is told the service did not answer in time);
//   - a circuit breaker opens after `failureThreshold` consecutive transport
//     failures (network error, timeout, HTTP 5xx, an unreadable body) and fails
//     calls fast with a retry time for `cooldownMs`; after that calls go
//     through again, and the first failure reopens it at once. A tool that
//     answers with isError, or an HTTP 4xx, is a working upstream and resets it;
//   - Streamable HTTP sessions are opened lazily, shared by every caller, and
//     reopened once when the upstream forgets one (HTTP 404, or a 400 that names
//     the session), since a call refused for its session never ran;
//   - an upstream that answers stateless (no mcp-session-id) is called without
//     one.
//
// The upstream sees three.ws as one client: an optional server-side API key
// (Bearer) raises its limits, and nothing about the end user is forwarded.

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = Object.freeze({ name: 'three.ws-mcp-proxy', version: '1.0.0' });

/** A transport failure: counts toward the breaker. */
class UpstreamError extends Error {
	constructor(kind, message, { status = null, retryAfter = null } = {}) {
		super(message);
		this.kind = kind;
		this.status = status;
		this.retryAfter = retryAfter;
	}
}

/** The upstream answered, but the session it was sent with is gone. */
class SessionLost extends Error {}

function errorResult(text, structured) {
	return { content: [{ type: 'text', text }], structuredContent: { ok: false, ...structured }, isError: true };
}

/** Parse one JSON-RPC response for `id` out of a JSON or SSE body. */
export function parseRpcBody(text, contentType, id) {
	if (!String(contentType || '').includes('text/event-stream')) {
		const msg = JSON.parse(text);
		if (Array.isArray(msg)) return msg.find((m) => m?.id === id) || null;
		return msg;
	}
	for (const block of String(text).split(/\r?\n\r?\n/)) {
		const data = block
			.split(/\r?\n/)
			.filter((l) => l.startsWith('data:'))
			.map((l) => l.slice(5).replace(/^ /, ''))
			.join('\n');
		if (!data) continue;
		let msg;
		try {
			msg = JSON.parse(data);
		} catch {
			continue;
		}
		// Progress and log notifications ride the same stream; only the answer to
		// this request ends it.
		if (msg && msg.id === id && (msg.result !== undefined || msg.error !== undefined)) return msg;
	}
	return null;
}

/**
 * @param {object} opts
 * @param {string} opts.label           how the service is named to a user ("the motion service")
 * @param {() => string} opts.url       the upstream MCP endpoint, read per call so env changes apply
 * @param {() => string} [opts.apiKey]  optional server-side key, sent as a Bearer
 * @param {number} [opts.timeoutMs]     per-call deadline
 * @param {number} [opts.initTimeoutMs] deadline for opening a session
 * @param {number} [opts.failureThreshold]
 * @param {number} [opts.cooldownMs]
 * @param {number} [opts.sessionTtlMs]  reopen a session older than this
 * @param {typeof fetch} [opts.fetch]
 * @param {() => number} [opts.now]
 */
export function createRemoteMcp({
	label,
	url,
	apiKey = () => '',
	timeoutMs = 45_000,
	initTimeoutMs = 10_000,
	failureThreshold = 3,
	cooldownMs = 30_000,
	sessionTtlMs = 10 * 60_000,
	fetch: fetchImpl = (...a) => globalThis.fetch(...a),
	now = () => Date.now(),
} = {}) {
	let nextId = 1;
	let session = null; // { id: string|null, protocolVersion, openedAt }
	let opening = null;
	const breaker = { failures: 0, openUntil: 0, trial: false };

	function headers(extra = {}) {
		const key = (apiKey() || '').trim();
		return {
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			'user-agent': `${CLIENT_INFO.name}/${CLIENT_INFO.version}`,
			...(key ? { authorization: `Bearer ${key}` } : {}),
			...extra,
		};
	}

	async function post(body, { sessionId, deadlineMs, signal }) {
		const ctrl = new AbortController();
		const timer = setTimeout(() => ctrl.abort(), deadlineMs);
		const onAbort = () => ctrl.abort();
		signal?.addEventListener?.('abort', onAbort, { once: true });
		const extra = { 'mcp-protocol-version': session?.protocolVersion || PROTOCOL_VERSION };
		if (sessionId) extra['mcp-session-id'] = sessionId;
		let res;
		let text;
		try {
			res = await fetchImpl(url(), { method: 'POST', headers: headers(extra), body: JSON.stringify(body), signal: ctrl.signal });
			text = await res.text();
		} catch (err) {
			if (ctrl.signal.aborted && !signal?.aborted) {
				throw new UpstreamError('timeout', `${label} did not answer within ${Math.round(deadlineMs / 1000)} s`);
			}
			throw new UpstreamError('network', `${label} could not be reached (${err?.cause?.code || err?.code || err?.message || 'network error'})`);
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener?.('abort', onAbort);
		}
		return { res, text };
	}

	async function open() {
		const id = nextId++;
		const { res, text } = await post(
			{ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO } },
			{ sessionId: null, deadlineMs: initTimeoutMs },
		);
		if (!res.ok) throw httpError(res, text);
		let msg;
		try {
			msg = parseRpcBody(text, res.headers.get('content-type'), id);
		} catch {
			msg = null;
		}
		if (!msg?.result) throw new UpstreamError('protocol', `${label} answered initialize with no result`);
		const opened = {
			id: res.headers.get('mcp-session-id') || null,
			protocolVersion: msg.result.protocolVersion || PROTOCOL_VERSION,
			serverInfo: msg.result.serverInfo || null,
			openedAt: now(),
		};
		session = opened;
		// The spec's second step; its answer (202, no body) carries nothing we need.
		await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { sessionId: opened.id, deadlineMs: initTimeoutMs }).catch(() => {});
		return opened;
	}

	async function currentSession() {
		if (session && now() - session.openedAt < sessionTtlMs) return session;
		if (!opening) {
			opening = open().finally(() => {
				opening = null;
			});
		}
		return opening;
	}

	function httpError(res, text) {
		const retryAfter = Number(res.headers.get('retry-after')) || null;
		let detail = '';
		try {
			const body = JSON.parse(text);
			detail = body?.error?.message || body?.error_description || body?.message || '';
		} catch {
			detail = '';
		}
		if (res.status === 429) return Object.assign(new Error(`${label} is rate limiting three.ws${retryAfter ? `; retry in ${retryAfter} s` : ''}`), { kind: 'rate_limited', retryAfter });
		if (res.status >= 500) return new UpstreamError('http', `${label} failed with HTTP ${res.status}`, { status: res.status, retryAfter });
		if (res.status === 401 || res.status === 403) {
			return Object.assign(new Error(`${label} refused three.ws's credentials (HTTP ${res.status})`), { kind: 'auth', status: res.status });
		}
		return Object.assign(new Error(`${label} refused the request (HTTP ${res.status}${detail ? `: ${detail}` : ''})`), { kind: 'refused', status: res.status });
	}

	async function rpcCall(method, params, { signal, deadlineMs }) {
		const s = await currentSession();
		const id = nextId++;
		const { res, text } = await post({ jsonrpc: '2.0', id, method, params }, { sessionId: s.id, deadlineMs, signal });
		if (s.id && (res.status === 404 || (res.status === 400 && /session/i.test(text)))) throw new SessionLost();
		if (!res.ok) throw httpError(res, text);
		let msg;
		try {
			msg = parseRpcBody(text, res.headers.get('content-type'), id);
		} catch {
			msg = null;
		}
		if (!msg) throw new UpstreamError('protocol', `${label} sent an answer three.ws could not read`);
		return msg;
	}

	function breakerState() {
		const t = now();
		if (breaker.openUntil > t) return { open: true, retryAfter: Math.max(1, Math.ceil((breaker.openUntil - t) / 1000)) };
		return { open: false, retryAfter: 0 };
	}

	function recordFailure() {
		breaker.failures += 1;
		if (breaker.trial || breaker.failures >= failureThreshold) {
			breaker.openUntil = now() + cooldownMs;
			breaker.trial = false;
			session = null;
		}
	}

	function recordSuccess() {
		breaker.failures = 0;
		breaker.openUntil = 0;
		breaker.trial = false;
	}

	/**
	 * Call one upstream tool. Always resolves to an MCP tool result.
	 * @param {string} name the upstream's own tool name
	 * @param {object} args
	 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [opts]
	 */
	async function callTool(name, args, { signal, timeoutMs: callTimeout } = {}) {
		const state = breakerState();
		if (state.open) {
			return errorResult(`${label} is unavailable right now after repeated failures; three.ws will try it again in ${state.retryAfter} s. Nothing was started.`, {
				reason: 'upstream_unavailable',
				retryable: true,
				retry_after: state.retryAfter,
			});
		}
		if (breaker.failures >= failureThreshold || breaker.openUntil) breaker.trial = true;
		const deadlineMs = callTimeout || timeoutMs;
		try {
			let msg;
			try {
				msg = await rpcCall('tools/call', { name, arguments: args || {} }, { signal, deadlineMs });
			} catch (err) {
				if (!(err instanceof SessionLost)) throw err;
				session = null;
				msg = await rpcCall('tools/call', { name, arguments: args || {} }, { signal, deadlineMs });
			}
			recordSuccess();
			if (msg.error) {
				return errorResult(`${label} refused the call: ${msg.error.message || 'error'}`, { reason: 'upstream_refused', code: msg.error.code ?? null });
			}
			const result = msg.result;
			if (!result || !Array.isArray(result.content)) return errorResult(`${label} returned an empty result.`, { reason: 'upstream_empty' });
			return result;
		} catch (err) {
			if (err instanceof SessionLost) {
				recordFailure();
				return errorResult(`${label} kept losing the session; try again shortly.`, { reason: 'upstream_session', retryable: true });
			}
			if (err instanceof UpstreamError) {
				recordFailure();
				const reason = err.kind === 'timeout' ? 'upstream_timeout' : 'upstream_unavailable';
				return errorResult(`${err.message}. Try again shortly.`, { reason, retryable: true, ...(err.retryAfter ? { retry_after: err.retryAfter } : {}) });
			}
			// The upstream answered (a 4xx): it is up, so the breaker resets.
			recordSuccess();
			if (err?.kind === 'rate_limited') {
				return errorResult(`${err.message}.`, { reason: 'rate_limited', retryable: true, ...(err.retryAfter ? { retry_after: err.retryAfter } : {}) });
			}
			if (err?.kind === 'auth' || err?.kind === 'refused') {
				return errorResult(`${err.message}.`, { reason: err.kind === 'auth' ? 'upstream_auth' : 'upstream_refused', status: err.status ?? null });
			}
			throw err;
		}
	}

	/**
	 * The upstream's live tools/list, for the snapshot script
	 * (scripts/sync-remote-mcp-tools.mjs). Never called while serving: it throws
	 * on any failure and leaves the breaker alone.
	 * @returns {Promise<{ tools: object[], serverInfo: object|null }>}
	 */
	async function listTools() {
		session = null;
		const s = await currentSession();
		const tools = [];
		let cursor;
		do {
			const msg = await rpcCall('tools/list', cursor ? { cursor } : {}, { deadlineMs: timeoutMs });
			if (msg.error) throw new Error(`${label} tools/list: ${msg.error.message}`);
			tools.push(...(msg.result?.tools || []));
			cursor = msg.result?.nextCursor;
		} while (cursor);
		return { tools, serverInfo: s.serverInfo || null };
	}

	return {
		callTool,
		listTools,
		/** Test and health hooks. */
		state: () => ({ ...breaker, session: session ? { id: session.id, protocolVersion: session.protocolVersion } : null, ...breakerState() }),
		reset() {
			session = null;
			opening = null;
			breaker.failures = 0;
			breaker.openUntil = 0;
			breaker.trial = false;
		},
	};
}
