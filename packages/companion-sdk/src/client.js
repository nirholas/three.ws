/*
 * The companion API client. Works in Node, browsers and Electron.
 *
 * The bridge token can post messages, receive its owner's deliveries, read the
 * feed and the contacts, answer or mark a delivery, and check sources. Rotating
 * it at three.ws/companion revokes it everywhere. A page that is already signed
 * in to three.ws can omit it and use the session cookie.
 */

const DEFAULT_API_BASE = 'https://three.ws';

// A delivery is a few kilobytes. Anything near this is not a companion stream.
const MAX_FRAME_CHARS = 1024 * 1024;

// Longest wait between attempts while the API keeps refusing the cookie stream.
const MAX_RETRY_MS = 60_000;

export class CompanionError extends Error {
	constructor(message, { status = 0, code = null, cause } = {}) {
		super(message, cause === undefined ? undefined : { cause });
		this.name = 'CompanionError';
		this.status = status;
		this.code = code;
	}
}

/**
 * @param {object} [options]
 * @param {string} [options.apiBase='https://three.ws'] where the API lives.
 * @param {string} [options.token] bridge token. Omit inside a signed-in page.
 * @param {typeof fetch} [options.fetch] override (tests, proxies, Electron).
 * @param {number} [options.retryMs=3000] reconnect delay for the stream.
 * @param {number} [options.timeoutMs=60000] limit for each request except the stream.
 */
export function createCompanionClient({
	apiBase = DEFAULT_API_BASE,
	token = null,
	fetch: fetchImpl = null,
	retryMs = 3000,
	timeoutMs = 60_000,
} = {}) {
	const base = String(apiBase).replace(/\/+$/, '');
	const bearer = token === null || token === undefined || token === '' ? null : String(token).trim();
	// Checked here because fetch quotes a header it cannot send in its own error,
	// and that text ends up in logs.
	if (bearer !== null && !/^[\x21-\x7e]+$/.test(bearer)) {
		throw new CompanionError('the bridge token is empty or contains a character no token has', { code: 'bad_token' });
	}
	const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
	if (!doFetch) {
		throw new CompanionError('no fetch implementation: pass one, or use a runtime that has it');
	}

	function headers(extra = {}) {
		return {
			accept: 'application/json',
			...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
			...extra,
		};
	}

	async function call(path, { method = 'GET', body = null } = {}) {
		let res;
		let text;
		try {
			res = await doFetch(`${base}${path}`, {
				method,
				credentials: bearer ? 'omit' : 'include',
				headers: headers(body ? { 'content-type': 'application/json' } : {}),
				...(body ? { body: JSON.stringify(body) } : {}),
				signal: AbortSignal.timeout(timeoutMs),
			});
			text = await res.text();
		} catch (cause) {
			if (cause?.name === 'TimeoutError') {
				throw new CompanionError(`no answer within ${timeoutMs} ms`, { code: 'timeout', cause });
			}
			throw new CompanionError(`could not reach the companion API (${cause?.cause?.code || cause?.message})`, {
				code: 'network_error',
				cause,
			});
		}
		let data = null;
		let parsed = !text;
		if (text) {
			try {
				data = JSON.parse(text);
				parsed = true;
			} catch {
				/* handled below */
			}
		}
		if (!res.ok) {
			// Errors arrive as { error: <code>, error_description: <sentence> }.
			throw new CompanionError(data?.error_description || data?.message || `request failed (${res.status})`, {
				status: res.status,
				code: data?.error || data?.code || null,
			});
		}
		if (!parsed) {
			throw new CompanionError('the answer was not JSON; check apiBase', { status: res.status, code: 'bad_response' });
		}
		return data;
	}

	const eventPath = (id) => `/api/companion/events/${encodeURIComponent(id)}`;

	return {
		/**
		 * Hand the companion a message. Resolves to the verdict: the score, the
		 * reason, the line, and whether it was spoken.
		 *
		 * @param {{ title:string, body?:string, sender?:string, sender_id?:string,
		 *           app?:string, url?:string, id?:string,
		 *           priority?:'high'|'normal'|'low', occurred_at?:string }} event
		 */
		async send(event) {
			if (!event?.title) throw new CompanionError('an event needs a title');
			return call('/api/companion/ingest', { method: 'POST', body: event });
		},

		/** Recent deliveries, newest first. */
		async list({ limit = 30, before = null, minImportance = 0 } = {}) {
			const params = new URLSearchParams({ limit: String(limit) });
			if (before) params.set('before', before);
			if (minImportance) params.set('min_importance', String(minImportance));
			return call(`/api/companion/events?${params}`);
		},

		/** Say that this one has been performed, so no other device repeats it. */
		async markDelivered(id) {
			return call(eventPath(id), { method: 'PATCH', body: { delivered: true } });
		},

		/**
		 * Answer a delivery through the connection it arrived on. Only deliveries
		 * with `can_reply` accept one; others are refused with `not_repliable`.
		 */
		async reply(id, text) {
			if (!String(text || '').trim()) throw new CompanionError('a reply needs some text');
			return call(`${eventPath(id)}/reply`, { method: 'POST', body: { text } });
		},

		async dismiss(id) {
			return call(eventPath(id), { method: 'PATCH', body: { dismissed: true } });
		},

		/** The owner's saved contacts. */
		async contacts() {
			return call('/api/companion/contacts');
		},

		/** Poll every connected source right now. */
		async checkNow() {
			return call('/api/companion/poll', { method: 'POST' });
		},

		/**
		 * Subscribe to live deliveries. Returns a stop function.
		 *
		 * Reconnects on its own, resuming after the last delivery it saw. It ends
		 * for good when the API refuses the credentials: onError then receives a
		 * CompanionError with status 401 or 403.
		 *
		 * @param {object} handlers
		 * @param {(delivery:object) => void} handlers.onDelivery
		 * @param {(hello:object) => void} [handlers.onOpen]
		 * @param {(err:Error) => void} [handlers.onError]
		 * @param {string} [handlers.since] ISO time to resume from.
		 */
		stream({ onDelivery, onOpen, onError, since = null } = {}) {
			if (typeof onDelivery !== 'function') throw new CompanionError('stream() needs an onDelivery handler');
			let stopped = false;
			let cleanup = () => {};
			let retryTimer = null;
			let cursor = since;
			let refusals = 0;

			const useEventSource = !bearer && typeof EventSource === 'function';

			const reconnect = (delay = retryMs) => {
				if (!stopped) retryTimer = setTimeout(connect, delay);
			};

			// A handler that throws must not end the stream or the process.
			const report = (err) => {
				try {
					onError?.(err);
				} catch (thrown) {
					console.error(thrown);
				}
			};

			// EventSource hides the status of a refused request, and closes for a
			// passing 503 just as it does for a 401. A normal request tells them apart.
			const afterRefusal = async () => {
				let refused = null;
				try {
					await call('/api/companion/events?limit=1');
				} catch (err) {
					if (err.status === 401 || err.status === 403) refused = err;
				}
				if (stopped) return;
				if (refused) stopped = true;
				else {
					reconnect(Math.max(retryMs, Math.min(MAX_RETRY_MS, retryMs * 2 ** refusals)));
					refusals += 1;
				}
				report(refused || new CompanionError('stream refused, will retry', { code: 'stream_refused' }));
			};

			const receive = (raw) => {
				const delivery = safeParse(raw);
				if (!delivery) return;
				cursor = delivery.created_at || cursor;
				onDelivery(delivery);
			};

			const connect = async () => {
				if (stopped) return;
				const url = `${base}/api/companion/stream${cursor ? `?since=${encodeURIComponent(cursor)}` : ''}`;

				if (useEventSource) {
					const source = new EventSource(url, { withCredentials: true });
					cleanup = () => source.close();
					source.addEventListener('open', () => { refusals = 0; });
					source.addEventListener('hello', (e) => onOpen?.(safeParse(e.data)));
					source.addEventListener('delivery', (e) => receive(e.data));
					source.onerror = () => {
						if (stopped) return;
						// The browser's own reconnect would reuse the first URL, and with
						// it an old `since`, so reconnect here instead. CLOSED is 2.
						const closed = source.readyState === 2;
						source.close();
						if (closed) {
							afterRefusal();
							return;
						}
						reconnect();
						report(new CompanionError('stream interrupted'));
					};
					return;
				}

				// EventSource cannot send an Authorization header, so with a token the
				// frames are read off the response body.
				const controller = new AbortController();
				cleanup = () => controller.abort();
				try {
					const res = await doFetch(url, { headers: headers({ accept: 'text/event-stream' }), signal: controller.signal });
					if (!res.ok || !res.body) {
						res.body?.cancel?.().catch(() => {});
						throw new CompanionError(`stream refused (${res.status})`, { status: res.status, code: 'stream_refused' });
					}
					for await (const frame of readSse(res.body)) {
						if (stopped) break;
						if (frame.event === 'hello') onOpen?.(safeParse(frame.data));
						else if (frame.event === 'delivery') receive(frame.data);
						else if (frame.event === 'warning') {
							report(new CompanionError(safeParse(frame.data)?.message || 'stream warning'));
						}
					}
				} catch (err) {
					if (stopped) return;
					controller.abort();
					if (err?.status === 401 || err?.status === 403) stopped = true;
					reconnect();
					report(err);
					return;
				}
				// The server closes long connections on purpose; coming back is normal.
				reconnect();
			};

			connect();
			return () => {
				stopped = true;
				clearTimeout(retryTimer);
				cleanup();
			};
		},
	};
}

function safeParse(raw) {
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

const FRAME_END = /\r\n\r\n|\n\n|\r\r/;

/**
 * Minimal Server-Sent Events reader over a fetch body or a Node stream. Yields
 * { event, data } per frame and ignores comments and retry lines. Throws when a
 * single frame passes 1 MiB.
 */
export async function* readSse(stream) {
	const decoder = new TextDecoder();
	// Text with no frame end in it is only collected, and joined once an end
	// arrives. Searching all of it for every chunk would take quadratic time.
	let pieces = [];
	let length = 0;
	let tail = '';
	for await (const chunk of stream.getReader ? readChunks(stream.getReader()) : stream) {
		const text = decoder.decode(chunk, { stream: true });
		pieces.push(text);
		length += text.length;
		const recent = tail + text;
		tail = recent.slice(-3); // a frame end is at most 4 characters
		if (FRAME_END.test(recent)) {
			let buffer = pieces.join('');
			let end = FRAME_END.exec(buffer);
			while (end) {
				const frame = parseFrame(buffer.slice(0, end.index));
				buffer = buffer.slice(end.index + end[0].length);
				if (frame) yield frame;
				end = FRAME_END.exec(buffer);
			}
			pieces = [buffer];
			length = buffer.length;
			tail = buffer.slice(-3);
		}
		if (length > MAX_FRAME_CHARS) throw new CompanionError('stream frame too large');
	}
}

async function* readChunks(reader) {
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) return;
			yield value;
		}
	} finally {
		// Reached early when the consumer stops: let go of the connection.
		reader.cancel?.().catch(() => {});
	}
}

function parseFrame(raw) {
	let event = 'message';
	const data = [];
	for (const line of raw.split(/\r\n|\n|\r/)) {
		if (line.startsWith('event:')) event = line.slice(6).trim();
		else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
	}
	if (!data.length) return null;
	return { event, data: data.join('\n') };
}
