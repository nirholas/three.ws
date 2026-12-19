// @vitest-environment jsdom
// Scene Studio Nodes tab library panel (src/scene-studio/tsl-library.js).
//
// The list endpoint leaves graphs out (each can be megabytes of texture data),
// so Load, Apply and Copy JSON fetch one material by id, once, and a failed
// fetch is said out loud instead of throwing inside a click handler. Only the
// network boundary (fetch) is answered by the test, in the shape
// api/material-library.js returns.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTslLibrary } from '../src/scene-studio/tsl-library.js';
import { presetGraph } from '../src/scene-studio/tsl-presets.js';

const ID = '6f0b2a3c-1d2e-4f50-8a9b-0c1d2e3f4a5b';
const LISTED = { id: ID, name: 'Brushed', tags: ['metal'], thumbnail: null, node_count: 9, created_at: 't', updated_at: 't' };

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	document.body.innerHTML = '';
});

function serve(routes) {
	const calls = [];
	globalThis.fetch = vi.fn(async (url) => {
		calls.push(String(url));
		const { status = 200, body } = routes(String(url));
		return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
	});
	return calls;
}

async function mount() {
	const root = document.createElement('div');
	document.body.append(root);
	const opts = {
		getGraph: () => presetGraph('glowing-stripes'),
		check: () => ({ ok: true, errors: [] }),
		loadGraph: vi.fn(),
		applyGraph: vi.fn(async () => {}),
		canApply: () => true,
		captureThumbnail: async () => null,
		notify: vi.fn(),
	};
	const lib = createTslLibrary(root, opts);
	await lib.refresh();
	return { root, opts };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('library panel', () => {
	it('loads a listed material by fetching its graph once by id', async () => {
		const graph = presetGraph('brushed-metal');
		const calls = serve((url) => (url.includes('id=') ? { body: { material: { ...LISTED, graph } } } : { body: { materials: [LISTED] } }));
		const { root, opts } = await mount();

		root.querySelector(`[data-id="${ID}"] [data-act="load"]`).click();
		await flush();
		await flush();
		expect(opts.loadGraph).toHaveBeenCalledWith(expect.objectContaining({ nodes: expect.any(Array) }), 'Load "Brushed"');
		expect(opts.loadGraph.mock.calls[0][0].nodes).toHaveLength(graph.nodes.length);

		root.querySelector(`[data-id="${ID}"] [data-act="load"]`).click();
		await flush();
		expect(calls.filter((u) => u.includes(`id=${ID}`))).toHaveLength(1);
	});

	it('says so when the graph cannot be fetched, and loads nothing', async () => {
		serve((url) => (url.includes('id=') ? { status: 404, body: { error: 'not_found', message: 'Unknown material.' } } : { body: { materials: [LISTED] } }));
		const { root, opts } = await mount();
		root.querySelector(`[data-id="${ID}"] [data-act="load"]`).click();
		await flush();
		await flush();
		expect(opts.loadGraph).not.toHaveBeenCalled();
		expect(opts.notify).toHaveBeenCalledWith('Could not load "Brushed": Unknown material.', 'error');
	});
});
