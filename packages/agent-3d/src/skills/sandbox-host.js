// Sandbox host — manages the shared Web Worker that executes skill handlers.
// One worker instance is shared across all skills in a session.

// ?raw imports the worker source as a plain string — no Vite worker plugin,
// no code-split chunk, compatible with both ES and UMD lib builds.
// The worker is created at runtime as a classic-script blob: URL, inside a
// sandboxed iframe (see _openSandbox).
import _workerSrc from './sandbox-worker.js?raw';
import { escapeHtml } from '../shared/escape-html.js';
import { log } from '../shared/log.js';

const START_TIMEOUT_MS = 10_000;

// On top of the page's own policy, which the frame inherits: scripts may only be
// ones made inside the frame, so import() of a script at any address is refused.
// connect-src stays open for ctx.fetch and ctx.loadJSON. It also governs JSON and
// text modules (`with: { type: 'json' }`), so those load as ctx.fetch does: from
// any address, without cookies, readable only if the server allows any origin.
const FRAME_POLICY = [
	"default-src 'none'",
	"script-src 'unsafe-inline' 'unsafe-eval' blob:",
	'worker-src blob:',
	'connect-src * data: blob:',
].join('; ');

// Starts the worker and passes messages between it and the page.
const FRAME_SCRIPT = `
onmessage = ({ data, ports: [port] }) => {
	onmessage = null;
	try {
		const url = URL.createObjectURL(new Blob([data], { type: 'text/javascript' }));
		const worker = new Worker(url);
		worker.onmessage = (e) => port.postMessage(e.data);
		worker.onerror = (e) => port.postMessage({ type: 'crash', error: e.message });
		port.onmessage = (e) => worker.postMessage(e.data);
		port.postMessage({ type: 'ready' });
	} catch (err) {
		port.postMessage({ type: 'crash', error: err.message });
	}
};`;

/** @type {{ postMessage: Function, terminate: Function, isAlive: () => boolean } | null} */
let _worker = null;

/** @type {Map<string, Promise<void>>} skillURI → install promise */
const _installPromises = new Map();

/** @type {Map<string, { resolve: Function, reject: Function }>} */
const _installCallbacks = new Map();

/** @type {Map<number, { resolve: Function, reject: Function, mainCtx: object }>} */
const _pending = new Map();

/** @type {Map<string, any>} handleId → non-serializable object (AnimationClip, GLTF, …) */
const _handles = new Map();

let _handleCounter = 0;
let _invocationCounter = 0;

// --- Handle registry ---

function _storeHandle(obj) {
	if (obj == null) return null;
	const id = `@h:${++_handleCounter}`;
	_handles.set(id, obj);
	return id;
}

function _resolveHandle(val) {
	if (typeof val === 'string' && val.startsWith('@h:')) return _handles.get(val) ?? val;
	return val;
}

// Only the viewer gets the object behind a handle. Memory, the LLM and other
// skills could hand its contents back to the skill, so they get the string.
function _resolveArgs(method, args) {
	if (!Array.isArray(args) || !method.startsWith('viewer.')) return args;
	return args.map(_resolveHandle);
}

// The page makes the request, so it could read answers the skill cannot. It sends
// no cookies (`sandboxed`), and because a loader's error can quote the file, the
// skill learns only that loading failed.
async function _loadAsHandle(method, uri, mainCtx) {
	let asset;
	try {
		asset = await mainCtx[method]?.(uri, { sandboxed: true });
	} catch (err) {
		log.warn(`[sandbox] ctx.${method} failed:`, err);
		throw new Error(`ctx.${method} could not load the file`);
	}
	return _storeHandle(asset);
}

// --- Worker lifecycle ---

// The worker lives in an iframe sandboxed without `allow-same-origin`, which
// gives it an origin of its own. Fetch can be wrapped but `import()` is syntax,
// so this is what keeps skill code from loading anything as the page: import()
// sends cookies only to its own origin, and every address is cross-origin here.
// A request that asks for cookies could still carry SameSite=None ones, so the
// worker also makes fetch omit them and removes the socket APIs.
//
// Browsers hide a script's nonce from the page's CSS, but srcdoc is a plain
// attribute that a selector can match, so the frame sits in a closed shadow root.
function _openSandbox() {
	const { port1: port, port2 } = new MessageChannel();
	const frame = document.createElement('iframe');
	frame.setAttribute('sandbox', 'allow-scripts');
	frame.title = 'Skill sandbox';
	const holder = document.createElement('div');
	holder.setAttribute('aria-hidden', 'true');
	holder.style.display = 'none';
	holder.attachShadow({ mode: 'closed' }).append(frame);
	const nonce = document.querySelector('script[nonce]')?.nonce || '';
	frame.srcdoc =
		`<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}">` +
		`<script nonce="${escapeHtml(nonce)}">${FRAME_SCRIPT}</script>`;

	const startTimer = setTimeout(
		() => _onError(new Error('Skill sandbox did not start; the page may block inline scripts or blob: workers')),
		START_TIMEOUT_MS,
	);
	port.onmessage = (event) => {
		if (event.data.type === 'ready') clearTimeout(startTimer);
		else if (event.data.type === 'crash') _onError(new Error(`Sandbox worker crashed: ${event.data.error || 'unknown error'}`));
		else _onMessage(event);
	};
	// '*' because an origin of its own has no name to address.
	frame.addEventListener('load', () => frame.contentWindow.postMessage(_workerSrc, '*', [port2]), { once: true });
	// On <html>, so a page that swaps its <body> keeps the running skills.
	document.documentElement.append(holder);

	return {
		postMessage: (message) => port.postMessage(message),
		terminate() {
			clearTimeout(startTimer);
			port.close();
			holder.remove();
		},
		isAlive: () => frame.isConnected,
	};
}

function _getWorker() {
	if (_worker && !_worker.isAlive()) _onError(new Error('Skill sandbox was removed from the page'));
	if (!_worker) _worker = _openSandbox();
	return _worker;
}

function _onError(err) {
	log.error('[sandbox] worker crashed:', err);
	_reset(err);
}

function _reset(err) {
	_worker?.terminate();
	_worker = null;
	for (const [, cb] of _installCallbacks) cb.reject(err);
	_installPromises.clear();
	_installCallbacks.clear();
	_handles.clear();
	for (const [, p] of _pending) p.reject(err);
	_pending.clear();
}

function _onMessage({ data }) {
	switch (data.type) {
		case 'install-ack': {
			const cb = _installCallbacks.get(data.skillURI);
			_installCallbacks.delete(data.skillURI);
			if (data.ok) {
				cb?.resolve();
			} else {
				_installPromises.delete(data.skillURI);
				cb?.reject(new Error(data.error || 'Install failed'));
			}
			break;
		}

		case 'request': {
			// Worker is requesting a ctx method call from the main thread
			const { invocationId, requestId, method, args } = data;
			const inv = _pending.get(invocationId);
			if (!inv) {
				_worker?.postMessage({
					type: 'response',
					requestId,
					error: 'No active invocation',
				});
				return;
			}
			_dispatchCtxRequest(method, args, inv.mainCtx).then(
				(result) =>
					_worker?.postMessage({ type: 'response', requestId, result: result ?? null }),
				(err) =>
					_worker?.postMessage({
						type: 'response',
						requestId,
						error: err.message || String(err),
					}),
			);
			break;
		}

		case 'invoke-result': {
			const { invocationId, result, error } = data;
			const inv = _pending.get(invocationId);
			if (!inv) return;
			_pending.delete(invocationId);
			if (error !== undefined) inv.reject(new Error(error));
			else inv.resolve(result);
			break;
		}
	}
}

// --- ctx dispatch ---

async function _dispatchCtxRequest(method, rawArgs, mainCtx) {
	const args = _resolveArgs(method, rawArgs);

	switch (method) {
		// viewer
		case 'viewer.play':
			return mainCtx.viewer?.play?.(args[0], args[1]);
		case 'viewer.stop':
			return mainCtx.viewer?.stop?.(args[0]);
		case 'viewer.setExpression':
			return mainCtx.viewer?.setExpression?.(args[0], args[1]);
		case 'viewer.lookAt':
			return mainCtx.viewer?.lookAt?.(args[0]);
		case 'viewer.moveTo':
			return mainCtx.viewer?.moveTo?.(args[0], args[1]);
		case 'viewer.playAnimationByHint':
			return mainCtx.viewer?.playAnimationByHint?.(args[0], args[1]);
		case 'viewer.playClipByName':
			return mainCtx.viewer?.playClipByName?.(args[0], args[1]);

		// memory
		case 'memory.read':
			return mainCtx.memory?.read?.(args[0]);
		case 'memory.write':
			return mainCtx.memory?.write?.(args[0], args[1]);
		case 'memory.note':
			return mainCtx.memory?.note?.(args[0], args[1]);
		case 'memory.recall':
			return mainCtx.memory?.recall?.(args[0]);

		// llm
		case 'llm.complete':
			return mainCtx.llm?.complete?.(args[0], args[1]);
		case 'llm.embed':
			return mainCtx.llm?.embed?.(args[0]);

		// asset loading — results stored as handles because they're non-serializable
		case 'loadClip':
		case 'loadGLB':
			return _loadAsHandle(method, args[0], mainCtx);

		// speech
		case 'speak':
			return mainCtx.speak?.(args[0]);
		case 'listen':
			return mainCtx.listen?.(args[0]);

		// cross-skill call
		case 'call':
			return mainCtx.call?.(args[0], args[1]);

		default:
			throw new Error(`Unknown ctx method: ${method}`);
	}
}

// --- Public API ---

async function _ensureInstalled(skillURI, handlersSrc) {
	const worker = _getWorker();
	if (_installPromises.has(skillURI)) return _installPromises.get(skillURI);

	const promise = new Promise((resolve, reject) => {
		_installCallbacks.set(skillURI, { resolve, reject });
	});
	_installPromises.set(skillURI, promise);
	worker.postMessage({ type: 'install', skillURI, handlersSrc });
	return promise;
}

async function _invoke(skillURI, toolName, args, handlersSrc, mainCtx) {
	await _ensureInstalled(skillURI, handlersSrc);

	const id = ++_invocationCounter;
	const worker = _getWorker();

	return new Promise((resolve, reject) => {
		_pending.set(id, { resolve, reject, mainCtx });
		worker.postMessage({
			type: 'invoke',
			invocationId: id,
			skillURI,
			toolName,
			args,
			skillBaseURI: mainCtx.skillBaseURI || skillURI,
		});
	});
}

function _terminate() {
	if (_worker) _reset(new Error('Sandbox terminated'));
}

/**
 * Returns the singleton sandbox host.
 * All skills in a session share one worker for efficient resource use.
 */
export function getHost() {
	return { invoke: _invoke, terminate: _terminate };
}
