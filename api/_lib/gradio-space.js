// One call to a public Hugging Face Space's Gradio API, for the Forge editing
// tools that run on ZeroGPU Spaces (api/_providers/hf-tools.js).
//
// Kept apart from api/_providers/huggingface.js on purpose: that module is the
// working photo-to-3D lane, and a lane that works is not re-tuned while
// building something else (CLAUDE.md, "keep the lanes that work"). This one is
// smaller because the editing tools need less: one Space per call, any output
// file type, and generator endpoints whose last useful output arrives in a
// `generating` event before `complete`.
//
// The protocol is Gradio's queue, the one gradio_client speaks:
//   GET  {space}/config                                  -> api_prefix, protocol, dependencies (api_name -> fn_index)
//   POST {space}{prefix}/queue/join  { data, fn_index, session_hash } -> { event_id }
//   GET  {space}{prefix}/queue/data?session_hash=...     -> SSE: estimation, process_starts,
//                                                           process_generating*, process_completed
// Not the shorter /call/{api} route: it reports every failure as a bare `null`
// error, so a spent ZeroGPU quota ("You have exceeded your ZeroGPU runs limit")
// could not be told from a crash. Measured on 2026-12-27 against
// diffusers/stable-diffusion-xl-inpainting: /call said null, the queue said why.
// File inputs are uploaded first (uploadToSpace); newer Gradio will not fetch a URL.

// Seconds until a ZeroGPU quota comes back, from "Try again in 3:12:00" (or
// "1 day, 0:20:00"); the same parse as huggingface.js, kept here so loading an
// editing tool does not load the photo-to-3D lane.
export function quotaResetSeconds(text) {
	const m = /try again in (?:(\d+) days?,? )?(\d+):(\d{2}):(\d{2})/i.exec(String(text || ''));
	if (!m) return null;
	const seconds = Number(m[1] || 0) * 86_400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
	return seconds > 0 ? seconds : null;
}

const GRADIO_5_PREFIX = '/gradio_api';
const ENQUEUE_TIMEOUT_MS = 60_000;

export function spaceUrl(slug) {
	return `https://${String(slug).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.hf.space`;
}

export function fileData(url, name) {
	return { path: url, url, ...(name ? { orig_name: name } : {}), meta: { _type: 'gradio.FileData' } };
}

function authHeaders(token) {
	return token ? { authorization: `Bearer ${token}` } : {};
}

export class SpaceError extends Error {
	constructor(message, { quota = false, resetSeconds = null, status = 502, space, api } = {}) {
		super(message);
		this.code = quota ? 'space_quota' : 'space_error';
		this.status = status;
		this.quota = quota;
		this.resetSeconds = resetSeconds;
		this.space = space;
		this.api = api;
	}
}

const QUOTA_TEXT = /quota|runs limit|exceeded your gpu|zerogpu/i;

const CONFIG_TTL_MS = 10 * 60_000;
const configCache = new Map(); // base -> { at, config }

async function spaceConfig(base, token, fetchImpl) {
	const hit = configCache.get(base);
	if (hit && Date.now() - hit.at < CONFIG_TTL_MS) return hit.config;
	const res = await fetchImpl(`${base}/config`, { headers: authHeaders(token), signal: AbortSignal.timeout(ENQUEUE_TIMEOUT_MS) });
	if (!res.ok) throw new SpaceError(`the Space's config answered ${res.status}`, { status: res.status === 404 ? 502 : 503 });
	const config = await res.json();
	configCache.set(base, { at: Date.now(), config });
	return config;
}

export function resetSpaceConfigCache() {
	configCache.clear();
}

// Gradio's own diff format for generator steps (sse_v2 and later): a list of
// [action, path, value] edits against the previous value of the same output.
// The same algorithm as gradio_client.utils.apply_diff.
export function applyDiff(obj, diff) {
	let target = obj === undefined ? null : structuredClone(obj);
	for (const [action, path, value] of diff) {
		if (!path.length) {
			if (action === 'replace') target = value;
			else if (action === 'append') target = target + value;
			else throw new SpaceError(`unsupported diff action ${action} at the root`);
			continue;
		}
		let current = target;
		for (const key of path.slice(0, -1)) current = current[key];
		const last = path[path.length - 1];
		if (action === 'replace') current[last] = value;
		else if (action === 'append') current[last] += value;
		else if (action === 'add') {
			if (Array.isArray(current)) current.splice(Number(last), 0, value);
			else current[last] = value;
		} else if (action === 'delete') {
			if (Array.isArray(current)) current.splice(Number(last), 1);
			else delete current[last];
		} else throw new SpaceError(`unknown diff action ${action}`);
	}
	return target;
}

// The value an output slot actually holds: null for "nothing here", and an
// update object stands for its `value` if it carries one, else for no change.
// Make-It-Animatable's generator answers {"__type__":"update"} for every slot a
// step leaves alone, which must not overwrite the file an earlier step made.
function meaningful(value) {
	if (value === null || value === undefined) return undefined;
	if (typeof value === 'object' && !Array.isArray(value) && value.__type__ === 'update') {
		return Object.hasOwn(value, 'value') && value.value !== null ? value.value : undefined;
	}
	return value;
}

const DIFF_PROTOCOLS = new Set(['sse_v2', 'sse_v2.1', 'sse_v3']);

// The queue route takes and returns a value for every input and output of the
// event handler, State components included; the /call API (and what callers
// here pass) leaves State out. Make-It-Animatable's pipeline answered "needed:
// 14, got: 13" on 2026-12-27 until its State slot was filled. These map
// between the two: a null at each State input, State slots dropped from the
// outputs so indices match the API's documented order. An API may also
// document only its leading inputs (LATO.2's /generate lists 6 of its 16
// visible ones; the rest are advanced settings): those take the defaults the
// Space's own config gives, which is what its page sends untouched.
function componentTypes(config) {
	const types = new Map();
	for (const c of Array.isArray(config?.components) ? config.components : []) types.set(c?.id, c?.type);
	return types;
}

function componentDefaults(config) {
	const defaults = new Map();
	for (const c of Array.isArray(config?.components) ? config.components : []) defaults.set(c?.id, c?.props?.value ?? null);
	return defaults;
}

export function queueInputs(dep, config, data) {
	const ids = Array.isArray(dep?.inputs) ? dep.inputs : null;
	if (!ids) return data;
	const types = componentTypes(config);
	const visible = ids.filter((id) => types.get(id) !== 'state');
	if (visible.length === ids.length && visible.length === data.length) return data;
	if (data.length > visible.length) return data;
	const defaults = componentDefaults(config);
	const rest = [...data];
	return ids.map((id) => {
		if (types.get(id) === 'state') return null;
		return rest.length ? rest.shift() : defaults.get(id);
	});
}

export function apiOutputs(dep, config, output) {
	const ids = Array.isArray(dep?.outputs) ? dep.outputs : null;
	if (!ids || output.length > ids.length) return output;
	const types = componentTypes(config);
	if (!ids.some((id) => types.get(id) === 'state')) return output;
	return ids.map((id, i) => [id, output[i]]).filter(([id]) => types.get(id) !== 'state').map(([, v]) => v);
}

/**
 * Read the queue's SSE stream until our event completes. Returns
 * { output, completed, errorText }: `output` keeps, per slot, the last
 * meaningful value any step produced, because a generator's final message may
 * carry only its closing (empty) updates.
 */
export async function readQueueEvents(body, { eventId, protocol = 'sse_v3', timeoutMs }) {
	const merged = [];
	let state = null; // the generator's outputs as of the last step (diff base)
	const keep = (data) => {
		data.forEach((value, i) => {
			const v = meaningful(value);
			if (v !== undefined) merged[i] = v;
		});
	};
	const decoder = new TextDecoder('utf-8');
	let buffer = '';
	const deadline = Date.now() + timeoutMs;
	for await (const chunk of body) {
		if (Date.now() > deadline) throw new SpaceError('the Space did not finish in time', { status: 504 });
		buffer += decoder.decode(chunk, { stream: true });
		let sep;
		while ((sep = buffer.search(/\r?\n\r?\n/)) >= 0) {
			const block = buffer.slice(0, sep);
			buffer = buffer.slice(sep).replace(/^\r?\n\r?\n/, '');
			const line = block.split(/\r?\n/).find((l) => l.startsWith('data:'));
			if (!line) continue;
			let msg;
			try {
				msg = JSON.parse(line.slice(5));
			} catch {
				continue;
			}
			if (msg?.msg === 'close_stream') return { output: merged, completed: false, errorText: 'the Space closed the stream' };
			if (msg?.event_id && msg.event_id !== eventId) continue;
			if (msg?.message === 'Server stopped unexpectedly.') return { output: merged, completed: false, errorText: msg.message };
			const data = Array.isArray(msg?.output?.data) ? msg.output.data : null;
			if (msg?.msg === 'process_generating' && data) {
				if (DIFF_PROTOCOLS.has(protocol)) {
					if (state === null) state = [...data];
					else data.forEach((d, i) => (state[i] = applyDiff(state[i], d)));
					keep(state);
				} else keep(data);
			} else if (msg?.msg === 'process_completed') {
				if (msg.success === false || (msg.output?.error !== undefined && msg.output?.error !== null)) {
					const e = msg.output?.error;
					return { output: merged, completed: true, errorText: e ? String(e) : 'the Space reported an error without detail' };
				}
				if (data) keep(data);
				return { output: merged, completed: true, errorText: null };
			}
		}
	}
	return { output: merged, completed: false, errorText: null };
}

/**
 * Run `api` on `space` with `data`. Resolves { output, base, prefix }.
 * Throws SpaceError; `quota` is set when the caller's ZeroGPU quota is spent.
 */
export function newSessionHash() {
	return Math.random().toString(36).slice(2, 13);
}

// `sessionHash`: pass the same one to several calls when the Space keeps state
// per session (TRELLIS writes its files under a directory start_session makes).
export async function callSpace({ space, api, data, token = null, timeoutMs = 280_000, sessionHash: session = null, fetchImpl = globalThis.fetch }) {
	const base = spaceUrl(space);
	const fail = (message, extra = {}) => new SpaceError(message, { space, api, ...extra });
	let config;
	try {
		config = await spaceConfig(base, token, fetchImpl);
	} catch (err) {
		if (err instanceof SpaceError) throw Object.assign(err, { space, api });
		throw fail(`could not reach the Space: ${err?.message || err}`);
	}
	const prefix = typeof config?.api_prefix === 'string' ? config.api_prefix.replace(/\/+$/, '') : '';
	const deps = Array.isArray(config?.dependencies) ? config.dependencies : [];
	const index = deps.findIndex((d) => d?.api_name === api || d?.api_name === `/${api}`);
	if (index < 0) throw fail(`the Space has no "${api}" endpoint (it may have been changed)`);
	const fnIndex = Number.isInteger(deps[index].id) ? deps[index].id : index;
	const protocol = typeof config?.protocol === 'string' ? config.protocol : 'sse_v3';
	const sessionHash = session || newSessionHash();

	let res;
	try {
		res = await fetchImpl(`${base}${prefix}/queue/join`, {
			method: 'POST',
			headers: { ...authHeaders(token), 'content-type': 'application/json' },
			body: JSON.stringify({ data: queueInputs(deps[index], config, data), fn_index: fnIndex, session_hash: sessionHash, event_data: null, trigger_id: null }),
			signal: AbortSignal.timeout(ENQUEUE_TIMEOUT_MS),
		});
	} catch (err) {
		throw fail(`could not reach the Space: ${err?.message || err}`);
	}
	if (!res.ok) {
		const text = await res.text().catch(() => '');
		const quota = res.status === 402 || res.status === 429 || QUOTA_TEXT.test(text);
		throw fail(`the Space refused the job (${res.status}): ${text.slice(0, 200)}`, { quota, resetSeconds: quotaResetSeconds(text) });
	}
	const eventId = (await res.json().catch(() => ({})))?.event_id;
	if (!eventId) throw fail('the Space returned no event id');

	let stream;
	try {
		stream = await fetchImpl(`${base}${prefix}/queue/data?session_hash=${sessionHash}`, {
			headers: { ...authHeaders(token), accept: 'text/event-stream' },
			signal: AbortSignal.timeout(timeoutMs + 10_000),
		});
	} catch (err) {
		throw fail(`could not read the Space's result: ${err?.message || err}`);
	}
	if (!stream.ok || !stream.body) throw fail(`the Space's result stream answered ${stream.status}`);
	const { output, completed, errorText } = await readQueueEvents(stream.body, { eventId, protocol, timeoutMs });
	if (errorText) {
		throw fail(`the Space failed: ${errorText.slice(0, 300)}`, { quota: QUOTA_TEXT.test(errorText), resetSeconds: quotaResetSeconds(errorText) });
	}
	if (!completed && !output.length) throw fail('the Space closed the stream without a result');
	return { output: apiOutputs(deps[index], config, output), base, prefix };
}

// Every address an output file may be served at, most reliable first. A
// FileData's own `url` can carry a stale router prefix, so the canonical
// /file= route built from `path` goes first (see huggingface.js for the
// observation that taught this).
export function fileCandidates(node, base, prefix) {
	if (!node || typeof node !== 'object') return typeof node === 'string' && /^https:\/\//.test(node) ? [node] : [];
	const out = [];
	const path = typeof node.path === 'string' ? node.path : null;
	if (path) {
		if (/^https:\/\//i.test(path)) out.push(path);
		else {
			const rel = path.startsWith('/') ? path : `/${path}`;
			for (const route of [prefix, prefix ? '' : GRADIO_5_PREFIX]) out.push(`${base}${route}/file=${rel}`);
		}
	}
	if (typeof node.url === 'string' && /^https:\/\//i.test(node.url)) out.push(node.url);
	return [...new Set(out)];
}

/** Download the first candidate that answers, capped at maxBytes. */
export async function downloadFirst(candidates, { token = null, maxBytes = 96 * 1024 * 1024, fetchImpl = globalThis.fetch } = {}) {
	let last = null;
	for (const url of candidates) {
		try {
			const res = await fetchImpl(url, { headers: authHeaders(token), signal: AbortSignal.timeout(120_000) });
			if (!res.ok) {
				last = `${res.status} from ${new URL(url).pathname.slice(0, 60)}`;
				continue;
			}
			const declared = Number(res.headers.get('content-length') || 0);
			if (declared > maxBytes) throw new SpaceError(`the result is ${declared} bytes, over the ${maxBytes} cap`);
			const buf = Buffer.from(await res.arrayBuffer());
			if (buf.length > maxBytes) throw new SpaceError(`the result is ${buf.length} bytes, over the ${maxBytes} cap`);
			if (!buf.length) {
				last = 'an empty file';
				continue;
			}
			return buf;
		} catch (err) {
			if (err instanceof SpaceError) throw err;
			last = err?.message || String(err);
		}
	}
	throw new SpaceError(`could not download the Space's result (${last || 'no address'})`);
}

/**
 * Upload bytes into the Space and return the FileData that names them. Newer
 * Gradio releases will not fetch a remote URL handed to a file input (LATO.2's
 * Gradio 6 answered an empty error to one on 2026-12-27), so the bytes are sent
 * and the Space reads its own copy. Tries the Gradio 5+ route, then Gradio 4's.
 */
export async function uploadToSpace({ space, buffer, name, token = null, fetchImpl = globalThis.fetch }) {
	const base = spaceUrl(space);
	let last = null;
	for (const prefix of [GRADIO_5_PREFIX, '']) {
		const form = new FormData();
		form.append('files', new Blob([buffer]), name);
		let res;
		try {
			res = await fetchImpl(`${base}${prefix}/upload`, { method: 'POST', headers: authHeaders(token), body: form, signal: AbortSignal.timeout(120_000) });
		} catch (err) {
			last = err?.message || String(err);
			continue;
		}
		if (res.status === 404) continue;
		if (!res.ok) throw new SpaceError(`the Space refused the upload (${res.status})`, { space, quota: res.status === 429 });
		const paths = await res.json().catch(() => null);
		const path = Array.isArray(paths) ? paths[0] : null;
		if (typeof path !== 'string' || !path) throw new SpaceError('the Space returned no path for the upload', { space });
		return { path, orig_name: name, meta: { _type: 'gradio.FileData' } };
	}
	throw new SpaceError(`could not upload to the Space (${last || 'no upload route'})`, { space });
}
