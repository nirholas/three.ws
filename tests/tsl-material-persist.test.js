/**
 * Scene Studio Nodes tab: a node material survives the editor's scene JSON.
 *
 * Bug: autosave (main.js) stores editor.toJSON() and the next visit rebuilds
 * the scene with THREE.ObjectLoader. A MeshStandardNodeMaterial serialised
 * itself as type "MeshStandardNodeMaterial", which ObjectLoader cannot parse,
 * so after applying a node material and reloading, the saved scene threw on
 * load instead of coming back. The fix writes a node material as a plain
 * MeshStandardMaterial carrying its graph in userData.tslGraph (so any glTF or
 * JSON reader still gets a sensible PBR material), and restoreNodeMaterials
 * recompiles those graphs into node materials once the scene is loaded.
 */
import { describe, expect, it } from 'vitest';

class StubSignal {
	constructor() {
		this._listeners = [];
		this.active = true;
	}
	add(fn) {
		this._listeners.push(fn);
	}
	remove(fn) {
		this._listeners = this._listeners.filter((f) => f !== fn);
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

const THREE = await import('three');
const { Editor } = await import('../src/scene-studio/vendor/js/Editor.js');
const { AddObjectCommand } = await import('../src/scene-studio/vendor/js/commands/AddObjectCommand.js');
const { applyGraphToObject, compileGraphMaterial, restoreNodeMaterials } = await import('../src/scene-studio/tsl-editor.js');
const { presetGraph } = await import('../src/scene-studio/tsl-presets.js');

function editorWithBox() {
	const editor = new Editor();
	editor.config.setKey('project/renderer/type', 'WebGPURenderer');
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x808080 }));
	mesh.name = 'Crate';
	editor.execute(new AddObjectCommand(editor, mesh));
	return { editor, mesh };
}

describe('node materials in the saved scene', () => {
	it('a scene holding a node material parses back with ObjectLoader', async () => {
		const { editor, mesh } = editorWithBox();
		const graph = presetGraph('glowing-stripes');
		await applyGraphToObject(editor, mesh, graph, 'Stripes');

		// editor.toJSON() stores exactly this as its `scene` (Editor.js), and
		// Editor.fromJSON parses it back with ObjectLoader.parseAsync.
		const scene = await new THREE.ObjectLoader().parseAsync(editor.scene.toJSON());
		const restored = scene.getObjectByName('Crate').material;

		expect(restored.isMeshStandardMaterial).toBe(true);
		expect(restored.name).toBe('Stripes');
		expect(restored.uuid).toBe(mesh.material.uuid);
		expect(restored.userData.tslGraph).toEqual(graph);
	});

	it('restoreNodeMaterials turns the saved graph back into a live node material', async () => {
		const { editor, mesh } = editorWithBox();
		const graph = presetGraph('brushed-metal');
		await applyGraphToObject(editor, mesh, graph, 'Brushed');

		const other = new Editor();
		other.config.setKey('project/renderer/type', 'WebGPURenderer');
		// The tail of Editor.fromJSON: parse the stored scene, then setScene.
		other.setScene(await new THREE.ObjectLoader().parseAsync(editor.scene.toJSON()));
		const crate = other.scene.getObjectByName('Crate');
		expect(crate.material.isNodeMaterial).toBeFalsy();

		expect(await restoreNodeMaterials(other)).toBe(1);
		expect(crate.material.isNodeMaterial).toBe(true);
		expect(crate.material.colorNode).toBeTruthy();
		expect(crate.material.name).toBe('Brushed');
		expect(crate.material.userData.tslGraph).toEqual(graph);
		// Restoring is loading, not an edit: nothing new lands in undo history.
		expect(other.history.undos).toHaveLength(0);
		expect(await restoreNodeMaterials(other)).toBe(0);
	});

	it('one graph that cannot compile does not stop the others from restoring', async () => {
		// Review finding 2026-12-19: the first failing texture ended the pass.
		const { editor, mesh } = editorWithBox();
		await applyGraphToObject(editor, mesh, presetGraph('brushed-metal'), 'Brushed');
		const broken = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		broken.name = 'Broken';
		const textured = presetGraph('brushed-metal');
		textured.nodes.push({ id: 'img', kind: 'texture', inputs: {}, params: { image: 'https://example.invalid/missing.png' } });
		textured.outputs.colorNode = 'img';
		broken.material.userData.tslGraph = textured;
		editor.execute(new AddObjectCommand(editor, broken));

		const other = new Editor();
		other.config.setKey('project/renderer/type', 'WebGPURenderer');
		other.setScene(await new THREE.ObjectLoader().parseAsync(editor.scene.toJSON()));
		// Put the broken one first, so it fails before the good one is reached.
		other.scene.children.reverse();
		const failures = [];
		expect(await restoreNodeMaterials(other, { onError: (object, err) => failures.push([object.name, err.message]) })).toBe(1);
		expect(other.scene.getObjectByName('Crate').material.isNodeMaterial).toBe(true);
		expect(other.scene.getObjectByName('Broken').material.isNodeMaterial).toBeFalsy();
		expect(failures.map((f) => f[0])).toEqual(['Broken']);
	});

	it('the live node material carries the same plain factors, so a GLB export keeps them', async () => {
		// GLTFExporter (Export and Share) reads color, metalness, roughness and
		// emissive, never the TSL nodes; before, brushed metal exported as
		// matte white (#ffffff, metalness 0, roughness 1).
		const material = await compileGraphMaterial(presetGraph('brushed-metal'));
		expect(material.isMeshStandardMaterial).toBe(true);
		expect(material.color.getHex()).toBe(0x8d9199);
		expect(material.metalness).toBe(1);
		const stripes = await compileGraphMaterial(presetGraph('glowing-stripes'));
		expect(stripes.emissive.getHex()).not.toBe(0x000000);
	});

	it('the plain stand-in keeps the graph constants a glTF reader can use', async () => {
		const graph = presetGraph('brushed-metal');
		const material = await compileGraphMaterial(graph);
		const out = material.toJSON();
		expect(out.type).toBe('MeshStandardMaterial');
		expect(out.uuid).toBe(material.uuid);
		// Brushed metal: Base color mixes #8d9199 and #c9ccd2, Metalness is the constant 1.
		expect(out.color).toBe(0x8d9199);
		expect(out.metalness).toBe(1);
		expect(out.userData.tslGraph).toEqual(graph);
	});
});
