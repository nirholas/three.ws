// @vitest-environment jsdom
// src/forge-tools-loader.js keeps the Forge's model tools off the page's first
// load. The tools hear about a model only through `forge:model-ready`, so the
// loader must replay a model (and a "Refine locally" press) that arrived before
// the tools did, exactly once, and recover from a failed download.

import { describe, expect, it, vi } from 'vitest';
import { FAILED_TOOLS_MESSAGE, startForgeTools } from '../src/forge-tools-loader.js';

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

// A stand-in for the real tools module: records what a tool would hear once it
// has been imported, which is when its listeners exist.
function fakeTools(doc = document) {
	const heard = [];
	const install = () => {
		doc.addEventListener('forge:model-ready', (e) => heard.push(['model', e.detail.glbUrl]));
		doc.addEventListener('forge:refine-here', () => heard.push(['refine-here']));
	};
	return { heard, install };
}

const fire = (type, detail) => document.dispatchEvent(new CustomEvent(type, { detail }));
const idleWin = () => ({ requestIdleCallback: vi.fn(), addEventListener: vi.fn(), setTimeout: vi.fn() });

describe('forge tools loader', () => {
	it('loads the tools once the page is idle after load', async () => {
		const win = idleWin();
		const tools = fakeTools();
		const load = vi.fn(async () => tools.install());
		startForgeTools({ doc: document, win, load });
		expect(load).not.toHaveBeenCalled();
		await win.requestIdleCallback.mock.calls[0][0]();
		expect(load).toHaveBeenCalledTimes(1);
		fire('forge:model-ready', { glbUrl: 'https://three.ws/a.glb' });
		expect(tools.heard).toEqual([['model', 'https://three.ws/a.glb']]);
	});

	it('a model that arrives first starts the load and reaches every tool once', async () => {
		const win = idleWin();
		const tools = fakeTools();
		const gate = deferred();
		const load = vi.fn(() => gate.promise.then(tools.install));
		startForgeTools({ doc: document, win, load });
		fire('forge:model-ready', { glbUrl: 'https://three.ws/first.glb' });
		fire('forge:model-ready', { glbUrl: 'https://three.ws/second.glb' });
		fire('forge:refine-here');
		await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
		gate.resolve();
		await vi.waitFor(() => expect(tools.heard.length).toBe(2));
		// Only the latest model matters: the tools show what is on screen.
		expect(tools.heard).toEqual([['model', 'https://three.ws/second.glb'], ['refine-here']]);
		// Later events go straight to the tools, with no second replay.
		fire('forge:model-ready', { glbUrl: 'https://three.ws/third.glb' });
		expect(tools.heard).toEqual([
			['model', 'https://three.ws/second.glb'],
			['refine-here'],
			['model', 'https://three.ws/third.glb'],
		]);
		// The idle callback after that is a no-op.
		await win.requestIdleCallback.mock.calls[0][0]();
		expect(load).toHaveBeenCalledTimes(1);
	});

	it('a failed download after a model says so, and the next model retries', async () => {
		const win = idleWin();
		const tools = fakeTools();
		let fail = true;
		const load = vi.fn(async () => {
			if (fail) throw new TypeError('Failed to fetch dynamically imported module');
			tools.install();
		});
		document.body.innerHTML = '';
		startForgeTools({ doc: document, win, load });
		fire('forge:model-ready', { glbUrl: 'https://three.ws/a.glb' });
		// announcePolite writes on the next animation frame.
		await vi.waitFor(() => expect(document.body.textContent).toContain(FAILED_TOOLS_MESSAGE), { timeout: 5000 });
		expect(tools.heard).toEqual([]);

		fail = false;
		fire('forge:model-ready', { glbUrl: 'https://three.ws/b.glb' });
		await vi.waitFor(() => expect(tools.heard).toEqual([['model', 'https://three.ws/b.glb']]), { timeout: 5000 });
		expect(load).toHaveBeenCalledTimes(2);
	});

	it('a failed background load stays quiet and leaves the next model to retry', async () => {
		const win = idleWin();
		const tools = fakeTools();
		let fail = true;
		const load = vi.fn(async () => {
			if (fail) throw new TypeError('Failed to fetch dynamically imported module');
			tools.install();
		});
		document.body.innerHTML = '';
		startForgeTools({ doc: document, win, load });
		await win.requestIdleCallback.mock.calls[0][0]();
		await new Promise((r) => setTimeout(r, 20));
		expect(document.body.textContent).not.toContain(FAILED_TOOLS_MESSAGE);
		fail = false;
		fire('forge:model-ready', { glbUrl: 'https://three.ws/c.glb' });
		await vi.waitFor(() => expect(tools.heard).toEqual([['model', 'https://three.ws/c.glb']]));
	});
});
