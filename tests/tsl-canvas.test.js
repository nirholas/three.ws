// @vitest-environment jsdom
// Scene Studio material node canvas (src/scene-studio/tsl-canvas.js): the pure
// graph edits behind every drag (wire with live type checks, unwire, delete,
// auto-layout, box select), and a DOM render of a real preset.

import { describe, it, expect, vi } from 'vitest';
import {
	addNode, connect, disconnect, deleteNodes, autoLayout, needsLayout, nodesInBox, nextNodeId, setParam, moveNodes,
	estimateHeight, createTslCanvas, COLUMN_GAP,
} from '../src/scene-studio/tsl-canvas.js';
import { OUTPUT_NODE_ID, emptyGraph, validateGraph } from '../src/scene-studio/tsl-graph-schema.js';
import { presetGraph } from '../src/scene-studio/tsl-presets.js';

function build(...kinds) {
	let graph = emptyGraph();
	const ids = [];
	for (const kind of kinds) {
		const res = addNode(graph, kind, { x: 0, y: 0 });
		graph = res.graph;
		ids.push(res.id);
	}
	return { graph, ids };
}

describe('wiring with live type checks', () => {
	it('wires a colour into base color', () => {
		const { graph, ids: [c] } = build('color');
		const res = connect(graph, c, OUTPUT_NODE_ID, 'colorNode');
		expect(res.error).toBeUndefined();
		expect(res.graph.outputs.colorNode).toBe(c);
		expect(validateGraph(res.graph).ok).toBe(true);
	});

	it('refuses a colour into metalness with the reason a person can act on', () => {
		const { graph, ids: [c] } = build('color');
		expect(connect(graph, c, OUTPUT_NODE_ID, 'metalnessNode')).toEqual({ error: 'A colour cannot go into a number input.' });
	});

	it('accepts a world position into noise and refuses a float there', () => {
		const { graph, ids: [p, f, noise] } = build('positionWorld', 'float', 'noise');
		expect(connect(graph, p, noise, 'p').graph).toBeTruthy();
		expect(connect(graph, f, noise, 'p').error).toMatch(/number cannot go into a vector2 or vector3 input/);
	});

	it('refuses a wire that would loop', () => {
		let { graph, ids: [a, b] } = build('sin', 'oneMinus');
		const f = addNode(graph, 'float');
		graph = connect(f.graph, f.id, a, 'a').graph;
		graph = connect(graph, a, b, 'a').graph;
		expect(connect(graph, b, a, 'a').error).toBe('That wire would make a loop.');
	});

	it('replaces the wire already in a slot and removes it on disconnect', () => {
		let { graph, ids: [f1, f2, s] } = build('float', 'float', 'sin');
		graph = connect(graph, f1, s, 'a').graph;
		graph = connect(graph, f2, s, 'a').graph;
		expect(graph.nodes.find((n) => n.id === s).inputs.a).toBe(f2);
		graph = disconnect(graph, s, 'a');
		expect(graph.nodes.find((n) => n.id === s).inputs.a).toBeNull();
		graph = connect(graph, f1, OUTPUT_NODE_ID, 'roughnessNode').graph;
		expect(disconnect(graph, OUTPUT_NODE_ID, 'roughnessNode').outputs.roughnessNode).toBeNull();
	});
});

describe('delete', () => {
	it('removes the nodes and every wire that touched them', () => {
		const graph = presetGraph('brushed-metal');
		const next = deleteNodes(graph, ['streaks']);
		expect(next.nodes.some((n) => n.id === 'streaks')).toBe(false);
		expect(next.nodes.find((n) => n.id === 'base').inputs.t).toBeNull();
		expect(next.nodes.find((n) => n.id === 'roughVar').inputs.a).toBeNull();
		expect(next.nodes).toHaveLength(graph.nodes.length - 1);
	});

	it('clears outputs that pointed at a deleted node and never deletes the output card', () => {
		const graph = presetGraph('brushed-metal');
		const next = deleteNodes(graph, ['metal', OUTPUT_NODE_ID]);
		expect(next.outputs.metalnessNode).toBeNull();
		expect(next.outputs.colorNode).toBe('base');
		expect(deleteNodes(graph, [OUTPUT_NODE_ID])).toBe(graph);
	});
});

describe('auto-layout', () => {
	it('places every node one column right of the deepest node it reads', () => {
		const graph = autoLayout(presetGraph('glowing-stripes'));
		const at = new Map(graph.nodes.map((n) => [n.id, n]));
		for (const n of graph.nodes) {
			for (const src of Object.values(n.inputs)) if (src) expect(at.get(src).x).toBeLessThan(n.x);
		}
		expect(at.get('uv').x).toBe(0);
		expect(at.get('v').x).toBe(COLUMN_GAP);
	});

	it('puts the material output card right of everything and clears needsLayout', () => {
		const raw = presetGraph('triplanar-ground');
		expect(needsLayout(raw)).toBe(true);
		const graph = autoLayout(raw);
		expect(needsLayout(graph)).toBe(false);
		const maxX = Math.max(...graph.nodes.map((n) => n.x));
		expect(graph.ui.output.x).toBeGreaterThan(maxX);
	});

	it('stacks nodes in one column without overlap', () => {
		const graph = autoLayout(presetGraph('brushed-metal'));
		const byCol = new Map();
		for (const n of graph.nodes) (byCol.get(n.x) || byCol.set(n.x, []).get(n.x)).push(n);
		for (const col of byCol.values()) {
			col.sort((a, b) => a.y - b.y);
			for (let i = 1; i < col.length; i++) expect(col[i].y).toBeGreaterThanOrEqual(col[i - 1].y + estimateHeight(col[i - 1]));
		}
	});

	it('puts a constant in the column just left of the node that reads it', () => {
		const graph = autoLayout(presetGraph('brushed-metal'));
		const at = new Map(graph.nodes.map((n) => [n.id, n]));
		expect(at.get('roughAmount').x).toBe(at.get('roughVar').x - COLUMN_GAP);
		expect(at.get('metal').x).toBe(graph.ui.output.x - COLUMN_GAP);
	});

	it('lays out an empty graph with just the output card', () => {
		expect(autoLayout(emptyGraph()).ui.output).toEqual({ x: 0, y: 0 });
	});
});

describe('box select and small edits', () => {
	it('selects the nodes a box touches', () => {
		const graph = autoLayout(presetGraph('brushed-metal'));
		const ids = nodesInBox(graph, { x0: -10, y0: -10, x1: 60, y1: 2000 });
		expect(ids.sort()).toEqual(graph.nodes.filter((n) => n.x === 0).map((n) => n.id).sort());
		expect(nodesInBox(graph, { x0: 5000, y0: 5000, x1: 5100, y1: 5100 })).toEqual([]);
	});

	it('names new nodes by kind and lowest free number', () => {
		let { graph } = build('float', 'float');
		expect(nextNodeId(graph, 'float')).toBe('float3');
		graph = deleteNodes(graph, ['float1']);
		expect(nextNodeId(graph, 'float')).toBe('float1');
	});

	it('edits a param and moves the output card', () => {
		const graph = setParam(presetGraph('brushed-metal'), 'metal', 'value', 0.5);
		expect(graph.nodes.find((n) => n.id === 'metal').params.value).toBe(0.5);
		expect(moveNodes(graph, new Map([[OUTPUT_NODE_ID, { x: 40, y: 8 }]])).ui.output).toEqual({ x: 40, y: 8 });
	});
});

describe('canvas DOM', () => {
	function mount(graph) {
		const root = document.createElement('div');
		document.body.append(root);
		let current = graph;
		const commit = vi.fn((next) => {
			current = next;
			canvas.render();
		});
		const canvas = createTslCanvas(root, { getGraph: () => current, commit, onError: vi.fn(), onImage: vi.fn() });
		canvas.render();
		return { root, canvas, commit, get graph() { return current; } };
	}

	it('renders one card per node plus the output card, and one wire per connection', () => {
		const graph = autoLayout(presetGraph('glowing-stripes'));
		const { root } = mount(graph);
		expect(root.querySelectorAll('.tsl-node')).toHaveLength(graph.nodes.length + 1);
		const wireCount = graph.nodes.reduce((n, nd) => n + Object.values(nd.inputs).filter(Boolean).length, 0) + Object.values(graph.outputs).filter(Boolean).length;
		expect(root.querySelectorAll('.tsl-wire')).toHaveLength(wireCount);
		expect(root.querySelector('[data-id="__output"]').getAttribute('aria-label')).toBe('Material output');
	});

	it('draws a node of an unknown kind as a deletable card instead of throwing', () => {
		// Review finding 2026-12-19: a graph from a scene file or a collaborator
		// can name a kind this build does not know; migrateGraph keeps it so
		// the validator can say so, and the canvas used to throw on it, every
		// visit, because the draft saved it.
		const graph = autoLayout(presetGraph('brushed-metal'));
		graph.nodes.push({ id: 'odd', kind: 'hologram', inputs: { a: 'metal' }, params: { glow: 3 }, x: 0, y: 400 });
		graph.nodes.push({ id: 'proto', kind: 'constructor', inputs: {}, params: {}, x: 0, y: 500 });
		const t = mount(graph);
		const card = t.root.querySelector('[data-id="odd"]');
		expect(card.getAttribute('aria-label')).toBe('Unknown node "hologram" odd');
		expect(t.root.querySelector('[data-id="proto"]')).not.toBeNull();
		card.querySelector('.tsl-node-del').click();
		expect(t.graph.nodes.map((n) => n.id)).not.toContain('odd');
	});

	it('Delete removes the selected nodes through commit', () => {
		const t = mount(autoLayout(presetGraph('brushed-metal')));
		t.canvas.select(['streaks', 'metal']);
		t.root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
		expect(t.commit).toHaveBeenCalledWith(expect.any(Object), 'Delete 2 nodes');
		expect(t.graph.nodes.map((n) => n.id)).not.toContain('streaks');
		expect(t.root.querySelector('[data-id="streaks"]')).toBeNull();
	});

	it('editing a number field commits the new value', () => {
		const t = mount(autoLayout(presetGraph('brushed-metal')));
		const input = t.root.querySelector('input[data-node="metal"][data-param="value"]');
		input.value = '0.25';
		input.dispatchEvent(new Event('change', { bubbles: true }));
		expect(t.graph.nodes.find((n) => n.id === 'metal').params.value).toBe(0.25);
	});
});
