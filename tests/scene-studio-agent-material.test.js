/**
 * Scene Studio Agent tab: the build_material tool (work order 038, roadmap R4).
 *
 * The tool POSTs the description to /api/material-graph, compiles the graph it
 * gets back into a real MeshStandardNodeMaterial and applies it through the
 * vendored SetMaterialCommand, so Edit > Undo restores the old material. These
 * tests build a real vendored Editor (same harness as
 * scene-studio-agent-restore.test.js); only the network boundary (fetch) is
 * answered by the test, with the response shape api/material-graph.js returns.
 */
import { afterEach, describe, expect, it } from 'vitest';

class StubSignal {
	constructor() {
		this._listeners = [];
		this.active = true;
	}
	add(fn) {
		this._listeners.push(fn);
	}
	dispatch(...args) {
		if (!this.active) return;
		for (const fn of this._listeners) fn(...args);
	}
}

globalThis.window ??= {};
globalThis.window.localStorage ??= {};
globalThis.navigator ??= { language: 'en-US' };
globalThis.signals = { Signal: StubSignal };
globalThis.document ??= { createElement: () => ({ style: {}, setAttribute() {}, click() {} }) };

const events = [];
globalThis.window.dispatchEvent = (ev) => events.push(ev);

const { Editor } = await import('../src/scene-studio/vendor/js/Editor.js');
const { AddObjectCommand } = await import('../src/scene-studio/vendor/js/commands/AddObjectCommand.js');
const { SceneAgent } = await import('../src/scene-studio/agent-tab.js');
const { GRAPH_EVENT } = await import('../src/scene-studio/tsl-editor.js');
const { presetGraph } = await import('../src/scene-studio/tsl-presets.js');
const THREE = await import('three');

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	events.length = 0;
});

function answer(status, body) {
	const calls = [];
	globalThis.fetch = async (url, init) => {
		calls.push({ url, body: JSON.parse(init.body) });
		return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
	};
	return calls;
}

function setup() {
	const editor = new Editor();
	// The viewport already on the node-capable renderer; switching it from the
	// classic WebGLRenderer goes through the vendored Project panel in a real
	// page and is covered by tests/e2e/scene-studio-node-canvas.spec.js.
	editor.config.setKey('project/renderer/type', 'WebGPURenderer');
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x336699 }));
	mesh.name = 'Crate';
	editor.execute(new AddObjectCommand(editor, mesh));
	editor.select(mesh);
	return { editor, mesh, agent: new SceneAgent(editor) };
}

describe('SceneAgent build_material', () => {
	it('builds a graph, applies it to the selected mesh as one undoable edit, and shows it in the Nodes tab', async () => {
		const { editor, mesh, agent } = setup();
		const before = mesh.material;
		const graph = presetGraph('brushed-metal');
		const calls = answer(200, { graph, provider: 'free', model: 'test-model', repaired: false });

		const result = await agent.runTool('build_material', JSON.stringify({ prompt: 'brushed steel' }));

		expect(calls).toEqual([{ url: '/api/material-graph', body: { prompt: 'brushed steel' } }]);
		expect(result).toMatch(/^Applied a \d+-node material "brushed steel" to Crate\./);
		expect(mesh.material.isNodeMaterial).toBe(true);
		expect(mesh.material.userData.tslGraph.nodes).toHaveLength(graph.nodes.length);
		expect(events.map((e) => e.type)).toEqual([GRAPH_EVENT]);
		expect(events[0].detail.graph.nodes).toHaveLength(graph.nodes.length);

		editor.undo();
		expect(mesh.material).toBe(before);
	});

	it('tells the model the visitor must sign in when the server answers 401, and changes nothing', async () => {
		const { mesh, agent } = setup();
		const before = mesh.material;
		answer(401, { error: 'unauthorized', message: 'Sign in to build materials by prompt.' });

		const result = await agent.runTool('build_material', JSON.stringify({ prompt: 'wet cobblestone' }));

		expect(result).toMatch(/^Error: building materials by prompt needs a signed-in account/);
		expect(mesh.material).toBe(before);
		expect(events).toHaveLength(0);
	});

	it('refuses a non-mesh target and a missing selection before calling the server', async () => {
		const { editor, agent } = setup();
		const group = new THREE.Group();
		group.name = 'Props';
		editor.execute(new AddObjectCommand(editor, group));
		const calls = answer(200, {});

		expect(await agent.runTool('build_material', JSON.stringify({ prompt: 'gold', uuid: group.uuid }))).toBe(
			'Error: Props is a Group, not a mesh, so it has no material to replace.',
		);
		editor.select(null);
		expect(await agent.runTool('build_material', JSON.stringify({ prompt: 'gold' }))).toBe('Error: nothing is selected; pass the uuid of a mesh.');
		expect(calls).toHaveLength(0);
	});
});
