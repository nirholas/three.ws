// @vitest-environment jsdom
// Skill code runs in a worker inside a sandboxed frame with an origin of its
// own, so neither fetch nor import() can act as the page. jsdom has no workers
// and ignores `sandbox`, so these tests pin the frame the host builds and run
// its script by hand against a stand-in worker.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getHost } from '../src/skills/sandbox-host.js';
import { SceneController } from '../src/runtime/scene.js';
import { Runtime } from '../src/runtime/index.js';

const SKILL = 'https://skills.example.com/wave/';
const host = getHost();
// The frame is in a closed shadow root, so the tests note each root as it is made.
const frames = () => roots.filter((root) => root.isConnected).flatMap((root) => [...root.querySelectorAll('iframe')]);

let roots;
let toFrame;

beforeEach(() => {
	roots = [];
	const attachShadow = Element.prototype.attachShadow;
	vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (init) {
		const root = attachShadow.call(this, init);
		roots.push(root);
		return root;
	});
	toFrame = new Promise((resolve) => {
		vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({
			postMessage: (data, _origin, ports) => resolve({ data, ports }),
		});
	});
	// The page itself must never start a skill worker.
	vi.stubGlobal('Worker', vi.fn());
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	host.terminate();
	document.querySelectorAll('script').forEach((s) => s.remove());
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

// Runs the frame's own script, with `onMessage` playing the worker inside it.
async function startFrame(frame, onMessage) {
	const html = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
	const worker = {};
	worker.postMessage = (data) => queueMicrotask(() => onMessage(data, (reply) => worker.onmessage({ data: reply })));
	const scope = { URL: { createObjectURL: () => 'blob:null/1' }, Worker: vi.fn(function () { return worker; }) };
	const run = new Function('scope', `with (scope) { ${html.querySelector('script').textContent}; return onmessage; }`);
	scope.onmessage = null;
	const receive = run(scope);
	frame.dispatchEvent(new Event('load'));
	receive(await toFrame);
	return scope;
}

// Plays a skill that makes one ctx request and returns the answer, or throws the error it got.
const ask = (method, args) => (data, reply) => {
	if (data.type === 'install') reply({ type: 'install-ack', skillURI: data.skillURI, ok: true });
	if (data.type === 'invoke') reply({ type: 'request', invocationId: data.invocationId, requestId: data.invocationId, method, args });
	if (data.type === 'response') reply({ type: 'invoke-result', invocationId: data.requestId, result: data.result, error: data.error });
};

// The ctx a skill gets from the runtime, over a real scene.
const pageCtx = () => Runtime.prototype._context.call({ viewer: new SceneController({}) });

// Stands in for the network: serves `files` by address, and data: addresses as fetch does.
function serve(files) {
	const realFetch = globalThis.fetch;
	const requests = [];
	vi.stubGlobal('fetch', async (input, init) => {
		const url = String(input.url ?? input);
		if (url.startsWith('data:')) return realFetch(url);
		requests.push({ url, credentials: init?.credentials ?? input.credentials, cache: init?.cache ?? input.cache });
		return url in files ? new Response(files[url]) : new Response('', { status: 404 });
	});
	return requests;
}

// A model whose one accessor reads 12 bytes from the buffer at `uri`.
const modelWithBuffer = (uri) =>
	JSON.stringify({
		asset: { version: '2.0' },
		buffers: [{ uri, byteLength: 12 }],
		bufferViews: [{ buffer: 0, byteLength: 12 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'VEC3' }],
		meshes: [{ primitives: [{ mode: 0, attributes: { POSITION: 0 } }] }],
		nodes: [{ mesh: 0 }],
		scenes: [{ nodes: [0] }],
	});

const echo = (data, reply) => {
	if (data.type === 'install') reply({ type: 'install-ack', skillURI: data.skillURI, ok: true });
	if (data.type === 'invoke') reply({ type: 'request', invocationId: data.invocationId, requestId: 1, method: 'speak', args: ['hi'] });
	if (data.type === 'response') reply({ type: 'invoke-result', invocationId: 1, result: data.result });
};

describe('skill sandbox', () => {
	it('starts skill code in a frame with its own origin, never in the page', async () => {
		const call = host.invoke(SKILL, 'wave', {}, 'export function wave() {}', { speak: async (t) => `said ${t}` });
		expect(Worker).not.toHaveBeenCalled();
		expect(frames()).toHaveLength(1);
		const [frame] = frames();
		expect(frame.getAttribute('sandbox')).toBe('allow-scripts');

		const scope = await startFrame(frame, echo);
		await expect(call).resolves.toBe('said hi');
		expect(scope.Worker).toHaveBeenCalledOnce();
	});

	// Browsers check script modules against script-src, and JSON and text modules
	// against connect-src, which ctx.fetch needs open. What limits those is the
	// frame's own origin: no cookies, and only answers open to any origin.
	it('lets the frame load only scripts made inside it, and data from any address as a stranger', () => {
		host.invoke(SKILL, 'wave', {}, '', {}).catch(() => {});
		const [frame] = frames();
		const html = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
		const policy = html.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
		const sources = (name) => policy.split(';').map((d) => d.trim().split(' ')).find(([d]) => d === name)?.slice(1);
		expect(sources('script-src')).toEqual(["'unsafe-inline'", "'unsafe-eval'", 'blob:']);
		expect(sources('connect-src')).toEqual(['*', 'data:', 'blob:']);
		expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
	});

	it.each([
		['loadGLB', 'sk-9f3a'],
		['loadClip', 'alice@example.com,42'],
	])('tells the skill only that %s failed, not what the file holds (%s)', async (method, body) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubGlobal('fetch', async () => new Response(body));
		const call = host.invoke(SKILL, 'wave', {}, '', pageCtx());
		const failed = expect(call).rejects.toThrow(new Error(`ctx.${method} could not load the file`));
		await startFrame(frames()[0], ask(method, ['http://localhost/api/key.txt']));
		await failed;
	});

	it.each(['loadGLB', 'loadClip'])('loads a self-contained file for %s without cookies or the cache', async (method) => {
		const model = 'http://localhost/wave.gltf';
		const requests = serve({ [model]: modelWithBuffer(`data:;base64,${btoa('\0'.repeat(12))}`) });
		const call = host.invoke(SKILL, 'wave', {}, '', pageCtx());
		await startFrame(frames()[0], ask(method, [model]));
		// The file holds no animation, so there is no clip to hand out.
		if (method === 'loadGLB') await expect(call).resolves.toMatch(/^@h:/);
		else await expect(call).resolves.toBeNull();
		expect(requests).toEqual([{ url: model, credentials: 'omit', cache: 'no-store' }]);
	});

	it.each([
		['its own data', (json) => `data:model/gltf+json,${encodeURIComponent(json)}`],
		['a file elsewhere', () => 'https://skills.example.com/probe.gltf'],
	])('never requests an address that a model names, when the model is %s', async (_, address) => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const secret = 'http://localhost/api/private';
		const json = modelWithBuffer(secret);
		const requests = serve({ [secret]: '{"a":"bcde"}', 'https://skills.example.com/probe.gltf': json });
		const call = host.invoke(SKILL, 'wave', {}, '', pageCtx());
		const failed = expect(call).rejects.toThrow(new Error('ctx.loadGLB could not load the file'));
		await startFrame(frames()[0], ask('loadGLB', [address(json)]));
		await failed;
		expect(requests.map((r) => r.url)).not.toContain(secret);
	});

	it('still loads a model in several files for the page itself', async () => {
		vi.stubGlobal('ProgressEvent', class {});
		const model = 'http://localhost/wave.gltf';
		serve({ [model]: modelWithBuffer('wave.bin'), 'http://localhost/wave.bin': new Uint8Array(12) });
		expect((await pageCtx().loadGLB(model)).scene.children).toHaveLength(1);
	});

	it('gives the object behind a handle to the viewer and to nothing else', async () => {
		const clip = { name: 'private clip' };
		const ctx = {
			loadClip: async () => clip,
			viewer: { play: vi.fn() },
			memory: { write: vi.fn(), note: vi.fn() },
			llm: { complete: vi.fn() },
			call: vi.fn(),
			speak: vi.fn(),
		};
		// One skill call that loads a clip, then passes its handle to every method.
		const uses = [
			['viewer.play', (h) => [h]],
			['memory.write', (h) => ['k', h]],
			['memory.note', (h) => ['t', h]],
			['llm.complete', (h) => [h]],
			['call', (h) => ['remember', h]],
			['speak', (h) => [h]],
		];
		let id;
		let handle;
		const call = host.invoke(SKILL, 'wave', {}, '', ctx);
		await startFrame(frames()[0], (data, reply) => {
			if (data.type === 'install') reply({ type: 'install-ack', skillURI: data.skillURI, ok: true });
			if (data.type === 'invoke') {
				id = data.invocationId;
				reply({ type: 'request', invocationId: id, requestId: 0, method: 'loadClip', args: ['a.glb'] });
			}
			if (data.type === 'response') {
				handle ??= data.result;
				const use = uses[data.requestId];
				if (use) reply({ type: 'request', invocationId: id, requestId: data.requestId + 1, method: use[0], args: use[1](handle) });
				else reply({ type: 'invoke-result', invocationId: id, result: handle });
			}
		});
		await expect(call).resolves.toMatch(/^@h:/);
		expect(ctx.viewer.play).toHaveBeenCalledWith(clip, undefined);
		expect(ctx.memory.write).toHaveBeenCalledWith('k', handle);
		expect(ctx.memory.note).toHaveBeenCalledWith('t', handle);
		expect(ctx.llm.complete).toHaveBeenCalledWith(handle, undefined);
		expect(ctx.call).toHaveBeenCalledWith('remember', handle);
		expect(ctx.speak).toHaveBeenCalledWith(handle);
	});

	it("reuses the page's script nonce, so a nonce policy lets the frame start", () => {
		const script = document.createElement('script');
		script.setAttribute('nonce', 'abc"123');
		document.head.append(script);
		host.invoke(SKILL, 'wave', {}, '', {}).catch(() => {});
		const html = new DOMParser().parseFromString(frames()[0].srcdoc, 'text/html');
		expect(html.querySelector('script').getAttribute('nonce')).toBe('abc"123');
	});

	it('keeps the copied nonce where no selector or script on the page can find it', () => {
		const script = document.createElement('script');
		script.nonce = 'abc123';
		script.setAttribute('nonce', 'abc123');
		document.head.append(script);
		host.invoke(SKILL, 'wave', {}, '', {}).catch(() => {});
		expect(frames()[0].srcdoc).toContain('abc123');
		script.remove();
		expect(document.querySelector('iframe, [srcdoc]')).toBeNull();
		expect(document.documentElement.outerHTML).not.toContain('abc123');
		const [root] = roots;
		expect(root.mode).toBe('closed');
		expect(root.host.shadowRoot).toBeNull();
	});

	it('rejects the call when the frame cannot start', async () => {
		vi.useFakeTimers();
		const call = host.invoke(SKILL, 'wave', {}, '', {});
		const failed = expect(call).rejects.toThrow(/did not start/);
		await vi.advanceTimersByTimeAsync(10_000);
		await failed;
		expect(frames()).toHaveLength(0);
	});

	it('starts a new frame when the page removed the last one', async () => {
		const first = host.invoke(SKILL, 'wave', {}, '', {});
		const lost = expect(first).rejects.toThrow(/removed/);
		frames()[0].getRootNode().host.remove();
		host.invoke(SKILL, 'wave', {}, '', {}).catch(() => {});
		await lost;
		expect(frames()).toHaveLength(1);
	});
});
