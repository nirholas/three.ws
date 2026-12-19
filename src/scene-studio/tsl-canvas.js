// Scene Studio: the material node canvas (Nodes tab).
//
// Two halves. The top of the file is pure graph editing (add, wire, unwire,
// delete, auto-layout), tested without a DOM in tests/tsl-canvas.test.js. The
// rest is the canvas itself: DOM node cards plus one SVG layer of wires inside
// a "world" element that pans and zooms with a single CSS transform, using the
// view math shared with Forge Workflows (src/shared/node-canvas/view.js).
//
// Nodes are real DOM, so they are focusable and labelled; every edit the
// canvas can make is also possible in the List view (tsl-list-view.js), which
// is the keyboard and screen-reader path. The canvas never mutates the graph
// it is given: each edit goes through opts.commit(nextGraph, label), which the
// panel (tsl-editor.js) turns into undo history and a live preview.

import {
	NODE_KINDS, OUTPUT_SLOTS, OUTPUT_NODE_ID, checkWire, defaultNode, resolveTypes, topoOrder, typeLabel,
} from './tsl-graph-schema.js';
import { fitView, pinchView, toWorldPoint, wirePath, zoomAround } from '../shared/node-canvas/view.js';

const GRID = 8;
export const COLUMN_GAP = 210;
const ROW_GAP = 18;
const NODE_WIDTH = 168;

// ── Pure graph editing ──────────────────────────────────────────────────

/** A fresh id for a new node of `kind`: the kind plus the lowest free number. */
export function nextNodeId(graph, kind) {
	const taken = new Set(graph.nodes.map((n) => n.id));
	for (let i = 1; ; i++) {
		const id = `${kind}${i}`;
		if (!taken.has(id)) return id;
	}
}

/** Add a node with default params at `at`. */
export function addNode(graph, kind, at = { x: 0, y: 0 }) {
	const id = nextNodeId(graph, kind);
	const node = defaultNode(kind, id, { x: snap(at.x), y: snap(at.y) });
	return { graph: { ...graph, nodes: [...graph.nodes, node] }, id };
}

/**
 * Wire `fromId`'s output into `toId`'s `slot` (toId may be OUTPUT_NODE_ID).
 * Replaces whatever was wired there. Type and loop checks come from the schema.
 * @returns {{graph:object}|{error:string}}
 */
export function connect(graph, fromId, toId, slot) {
	const check = checkWire(graph, fromId, toId, slot);
	if (!check.ok) return { error: check.reason };
	if (toId === OUTPUT_NODE_ID) return { graph: { ...graph, outputs: { ...graph.outputs, [slot]: fromId } } };
	return { graph: { ...graph, nodes: graph.nodes.map((n) => (n.id === toId ? { ...n, inputs: { ...n.inputs, [slot]: fromId } } : n)) } };
}

/** Remove the wire into `toId`'s `slot`. */
export function disconnect(graph, toId, slot) {
	if (toId === OUTPUT_NODE_ID) return { ...graph, outputs: { ...graph.outputs, [slot]: null } };
	return { ...graph, nodes: graph.nodes.map((n) => (n.id === toId ? { ...n, inputs: { ...n.inputs, [slot]: null } } : n)) };
}

/** Delete nodes and every wire that touched them. The output card cannot be deleted. */
export function deleteNodes(graph, ids) {
	const gone = new Set([...ids].filter((id) => id !== OUTPUT_NODE_ID));
	if (!gone.size) return graph;
	const clear = (ref) => (ref && gone.has(ref) ? null : ref);
	return {
		...graph,
		nodes: graph.nodes.filter((n) => !gone.has(n.id)).map((n) => ({ ...n, inputs: Object.fromEntries(Object.entries(n.inputs || {}).map(([k, v]) => [k, clear(v)])) })),
		outputs: Object.fromEntries(Object.entries(graph.outputs).map(([k, v]) => [k, clear(v)])),
	};
}

/** Set one param on one node. */
export function setParam(graph, id, key, value) {
	return { ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, params: { ...n.params, [key]: value } } : n)) };
}

/** Move nodes (and the output card) to new positions. */
export function moveNodes(graph, positions) {
	const out = { ...graph, nodes: graph.nodes.map((n) => (positions.has(n.id) ? { ...n, ...positions.get(n.id) } : n)) };
	if (positions.has(OUTPUT_NODE_ID)) out.ui = { ...(graph.ui || {}), output: positions.get(OUTPUT_NODE_ID) };
	return out;
}

/** Height a node card needs, estimated without a DOM (used for layout before render). */
export function estimateHeight(node) {
	const def = NODE_KINDS[node.kind];
	if (!def) return 60;
	// Header, the port rows (inputs beside the one output), then the param block.
	return 40 + Math.max(def.inputs.length, 1) * 22 + (def.params.length ? 12 + def.params.length * 30 : 0);
}
const OUTPUT_HEIGHT = 34 + OUTPUT_SLOTS.length * 22;

/** True when some node (or the output card) has no position yet. */
export function needsLayout(graph) {
	return graph.nodes.some((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y)) || !graph.ui?.output;
}

/**
 * Lay the graph out left to right: each node one column right of the deepest
 * node it reads, the material output card in the last column, and nodes in a
 * column stacked in dependency order. Nodes that feed nothing still get a place.
 */
export function autoLayout(graph) {
	const byId = new Map(graph.nodes.map((n) => [n.id, n]));
	const order = topoOrder(graph);
	// Longest path from a source gives the number of columns; each node then
	// moves as far right as its consumers allow, so a constant sits next to
	// the node that reads it instead of piling up in the first column.
	const depth = new Map();
	for (const id of order) {
		const srcs = Object.values(byId.get(id).inputs || {}).filter((s) => s && depth.has(s));
		depth.set(id, srcs.length ? Math.max(...srcs.map((s) => depth.get(s))) + 1 : 0);
	}
	const consumers = new Map(order.map((id) => [id, []]));
	for (const n of graph.nodes) for (const src of Object.values(n.inputs || {})) if (src && consumers.has(src)) consumers.get(src).push(n.id);
	const outputCol = order.length ? Math.max(...depth.values()) + 1 : 0;
	for (const id of [...order].reverse()) {
		const reads = consumers.get(id);
		const feedsOutput = Object.values(graph.outputs).includes(id);
		const limit = Math.min(feedsOutput ? outputCol - 1 : Infinity, ...reads.map((c) => depth.get(c) - 1));
		if (Number.isFinite(limit)) depth.set(id, Math.max(depth.get(id), limit));
	}
	const columns = [];
	for (const id of order) (columns[depth.get(id) ?? 0] ||= []).push(id);
	// Rows: right to left, each column sorted by where its consumers sit.
	const rowOf = new Map(Object.entries(graph.outputs).filter(([, v]) => v).map(([, v], i) => [v, i]));
	const positions = new Map();
	for (let col = columns.length - 1; col >= 0; col--) {
		const ids = columns[col] || [];
		const key = (id) => {
			const ys = consumers.get(id).map((c) => positions.get(c)?.y).filter((y) => y != null);
			return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : (rowOf.get(id) ?? 0) * 1000;
		};
		ids.sort((a, b) => key(a) - key(b));
		let y = 0;
		for (const id of ids) {
			positions.set(id, { x: col * COLUMN_GAP, y });
			y += estimateHeight(byId.get(id)) + ROW_GAP;
		}
	}
	const lastCol = Math.max(0, columns.length);
	const tallest = Math.max(0, ...columns.map((ids) => (ids || []).reduce((h, id) => h + estimateHeight(byId.get(id)) + ROW_GAP, 0)));
	const out = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, ...(positions.get(n.id) || { x: 0, y: 0 }) })) };
	out.ui = { ...(graph.ui || {}), output: { x: lastCol * COLUMN_GAP, y: snap(Math.max(0, (tallest - OUTPUT_HEIGHT) / 2)) } };
	return out;
}

/** Ids of the nodes whose cards intersect a world-space box. */
export function nodesInBox(graph, box, sizes = new Map()) {
	const minX = Math.min(box.x0, box.x1), maxX = Math.max(box.x0, box.x1);
	const minY = Math.min(box.y0, box.y1), maxY = Math.max(box.y0, box.y1);
	return graph.nodes
		.filter((n) => {
			const s = sizes.get(n.id) || { w: NODE_WIDTH, h: estimateHeight(n) };
			return n.x < maxX && n.x + s.w > minX && n.y < maxY && n.y + s.h > minY;
		})
		.map((n) => n.id);
}

function snap(v) {
	return Math.round((Number(v) || 0) / GRID) * GRID;
}

// ── The canvas ──────────────────────────────────────────────────────────

const el = (tag, attrs = {}, ...children) => {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v == null || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'dataset') Object.assign(node.dataset, v);
		else if (k === 'text') node.textContent = v;
		else node.setAttribute(k, v === true ? '' : v);
	}
	for (const c of children.flat()) if (c != null) node.append(c);
	return node;
};
const svgEl = (tag, attrs = {}) => {
	const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
	return node;
};

/**
 * @param {HTMLElement} root the canvas viewport element
 * @param {object} opts
 * @param {() => object} opts.getGraph
 * @param {(graph:object, label:string) => void} opts.commit
 * @param {(message:string) => void} opts.onError
 * @param {(ids:string[]) => void} [opts.onSelect]
 * @param {(id:string, file:File) => void} opts.onImage texture node picked a file
 */
export function createTslCanvas(root, opts) {
	const view = { x: 24, y: 24, z: 0.85 };
	const selection = new Set();
	const nodeEls = new Map();
	const touches = new Map();
	let drag = null;

	root.classList.add('tsl-canvas');
	root.tabIndex = 0;
	root.setAttribute('role', 'application');
	root.setAttribute('aria-roledescription', 'material node canvas');
	root.setAttribute('aria-label', 'Material node canvas. Drag from a port to wire nodes. Delete removes selected nodes. Use List view for a keyboard-only editor.');

	const world = el('div', { class: 'tsl-world' });
	const wires = svgEl('svg', { class: 'tsl-wires', width: '1', height: '1', 'aria-hidden': 'true' });
	const layer = el('div', { class: 'tsl-nodes' });
	const marquee = el('div', { class: 'tsl-marquee', hidden: true });
	const tempWire = svgEl('path', { class: 'tsl-wire is-temp' });
	world.append(wires, layer);
	root.append(world, marquee);

	function applyView() {
		world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
		root.style.setProperty('--tsl-grid', `${16 * view.z}px`);
		root.style.backgroundPosition = `${view.x}px ${view.y}px`;
		root.dataset.zoom = String(Math.round(view.z * 100));
		opts.onView?.(view.z);
	}
	const local = (ev) => {
		const r = root.getBoundingClientRect();
		return { x: ev.clientX - r.left, y: ev.clientY - r.top };
	};
	const toWorld = (ev) => toWorldPoint(view, local(ev));

	// ── Rendering ──
	function outputPos(graph) {
		return graph.ui?.output || { x: 0, y: 0 };
	}

	function portRow(nodeId, key, label, dir, types, type) {
		const title = dir === 'in' ? `${label}: takes ${types.map(typeLabel).join(' or ')}` : `Output: ${type ? typeLabel(type) : 'wire the inputs first'}`;
		return el(
			'div',
			{ class: `tsl-port is-${dir}`, dataset: { node: nodeId, port: key, dir, types: (types || []).join(',') } },
			el('span', { class: `tsl-port-dot type-${type || (types?.length === 1 ? types[0] : 'any')}`, title }),
			el('span', { class: 'tsl-port-label', text: label }),
		);
	}

	function paramField(node, p) {
		const v = node.params?.[p.key];
		const id = `tsl-${node.id}-${p.key}`;
		let input;
		if (p.type === 'number') input = el('input', { id, type: 'number', step: 'any', min: p.min, max: p.max, value: v ?? p.default });
		else if (p.type === 'color') input = el('input', { id, type: 'color', value: v || '#ffffff' });
		else if (p.type === 'enum') {
			input = el('select', { id }, p.options.map((o) => el('option', { value: o, text: o, selected: o === v })));
		} else {
			input = el('input', { id, type: 'file', accept: 'image/png,image/jpeg,image/webp' });
		}
		input.dataset.param = p.key;
		input.dataset.node = node.id;
		const status = p.type === 'texture' ? el('span', { class: 'tsl-param-note', text: v ? 'Image set' : 'No image' }) : null;
		return el('label', { class: `tsl-param is-${p.type}`, for: id }, el('span', { text: p.label }), input, status);
	}

	function buildNode(node, types) {
		// A kind this build does not know (a newer scene file, a collaborator)
		// still gets a card, so the issue list can point at it and it can be deleted.
		const known = NODE_KINDS[node.kind];
		const def = known || { label: `Unknown node "${String(node.kind).slice(0, 40)}"`, group: 'Unknown', inputs: [], params: [] };
		const type = types.get(node.id);
		const card = el(
			'div',
			{ class: `tsl-node${known ? '' : ' is-unknown'}`, tabindex: 0, role: 'group', 'aria-label': `${def.label} ${known ? 'node ' : ''}${node.id}`, dataset: { id: node.id, group: def.group } },
			el(
				'div',
				{ class: 'tsl-node-head' },
				el('span', { class: 'tsl-node-title', text: def.label }),
				el('span', { class: 'tsl-node-id', text: node.id }),
				el('button', { type: 'button', class: 'tsl-node-del', 'aria-label': `Delete ${def.label} ${known ? 'node ' : ''}${node.id}`, title: 'Delete node', text: '\u00d7' }),
			),
			el(
				'div',
				{ class: 'tsl-node-ports' },
				el('div', { class: 'tsl-node-ins' }, def.inputs.map((p) => portRow(node.id, p.key, p.label + (p.optional ? ' (optional)' : ''), 'in', p.types))),
				el('div', { class: 'tsl-node-outs' }, portRow(node.id, 'out', type ? typeLabel(type) : 'out', 'out', null, type)),
			),
			def.params.length ? el('div', { class: 'tsl-node-params' }, def.params.map((p) => paramField(node, p))) : null,
		);
		return card;
	}

	function buildOutput() {
		return el(
			'div',
			{ class: 'tsl-node is-output', tabindex: 0, role: 'group', 'aria-label': 'Material output', dataset: { id: OUTPUT_NODE_ID } },
			el('div', { class: 'tsl-node-head' }, el('span', { class: 'tsl-node-title', text: 'Material output' })),
			el('div', { class: 'tsl-node-ports' }, el('div', { class: 'tsl-node-ins' }, OUTPUT_SLOTS.map((s) => portRow(OUTPUT_NODE_ID, s.key, s.label, 'in', s.types)))),
		);
	}

	function shapeKey(node, types) {
		return `${node.kind}|${types.get(node.id) || ''}|${JSON.stringify(node.params)}`;
	}

	function render() {
		const graph = opts.getGraph();
		const types = resolveTypes(graph);
		const live = new Set([OUTPUT_NODE_ID]);
		for (const node of graph.nodes) {
			live.add(node.id);
			const key = shapeKey(node, types);
			let card = nodeEls.get(node.id);
			if (!card || card.dataset.shape !== key) {
				// A focused param input keeps its card: rebuilding it mid-typing would drop focus.
				if (card && card.contains(document.activeElement) && document.activeElement.dataset.param) {
					card.dataset.shape = key;
				} else {
					const fresh = buildNode(node, types);
					fresh.dataset.shape = key;
					if (card) card.replaceWith(fresh);
					else layer.append(fresh);
					card = fresh;
					nodeEls.set(node.id, card);
				}
			}
			card.style.transform = `translate(${node.x || 0}px, ${node.y || 0}px)`;
		}
		let out = nodeEls.get(OUTPUT_NODE_ID);
		if (!out) {
			out = buildOutput();
			layer.append(out);
			nodeEls.set(OUTPUT_NODE_ID, out);
		}
		const op = outputPos(graph);
		out.style.transform = `translate(${op.x}px, ${op.y}px)`;
		for (const [id, card] of nodeEls) {
			if (live.has(id)) continue;
			card.remove();
			nodeEls.delete(id);
			selection.delete(id);
		}
		paintSelection();
		paintWired(graph);
		drawWires();
	}

	function paintSelection() {
		for (const [id, card] of nodeEls) card.classList.toggle('is-selected', selection.has(id));
	}

	function paintWired(graph) {
		for (const row of root.querySelectorAll('.tsl-port.is-in')) {
			const ref = row.dataset.node === OUTPUT_NODE_ID ? graph.outputs[row.dataset.port] : graph.nodes.find((n) => n.id === row.dataset.node)?.inputs?.[row.dataset.port];
			row.classList.toggle('is-wired', Boolean(ref));
		}
	}

	function portCenter(nodeId, port, dir, positions) {
		const card = nodeEls.get(nodeId);
		const dot = card?.querySelector(`.tsl-port[data-dir="${dir}"][data-port="${CSS.escape(port)}"] .tsl-port-dot`);
		if (!dot) return null;
		let x = dot.offsetWidth / 2;
		let y = dot.offsetHeight / 2;
		for (let cur = dot; cur && cur !== card; cur = cur.offsetParent) {
			x += cur.offsetLeft;
			y += cur.offsetTop;
		}
		const graph = opts.getGraph();
		const pos = positions?.get(nodeId) || (nodeId === OUTPUT_NODE_ID ? outputPos(graph) : graph.nodes.find((n) => n.id === nodeId));
		return { x: (pos?.x || 0) + x, y: (pos?.y || 0) + y };
	}

	function wireList(graph) {
		const list = [];
		for (const node of graph.nodes) for (const [slot, src] of Object.entries(node.inputs || {})) if (src) list.push({ from: src, to: node.id, slot });
		for (const [slot, src] of Object.entries(graph.outputs)) if (src) list.push({ from: src, to: OUTPUT_NODE_ID, slot });
		return list;
	}

	function drawWires(positions) {
		const graph = opts.getGraph();
		const types = resolveTypes(graph);
		wires.textContent = '';
		for (const w of wireList(graph)) {
			const a = portCenter(w.from, 'out', 'out', positions);
			const b = portCenter(w.to, w.slot, 'in', positions);
			if (!a || !b) continue;
			const d = wirePath(a, b);
			const selected = selection.has(w.from) || selection.has(w.to);
			wires.append(svgEl('path', { class: `tsl-wire type-${types.get(w.from) || 'any'}${selected ? ' is-selected' : ''}`, d }));
		}
		if (drag?.kind === 'connect') wires.append(tempWire);
	}

	// ── Selection ──
	function select(ids, { additive = false } = {}) {
		if (!additive) selection.clear();
		for (const id of ids) {
			if (additive && selection.has(id)) selection.delete(id);
			else selection.add(id);
		}
		paintSelection();
		drawWires();
		opts.onSelect?.([...selection]);
	}

	function deleteSelected() {
		const ids = [...selection].filter((id) => id !== OUTPUT_NODE_ID);
		if (!ids.length) return false;
		selection.clear();
		opts.commit(deleteNodes(opts.getGraph(), ids), ids.length > 1 ? `Delete ${ids.length} nodes` : 'Delete node');
		return true;
	}

	// ── Wiring ──
	function markTargets(from) {
		const graph = opts.getGraph();
		for (const row of root.querySelectorAll('.tsl-port')) {
			row.classList.remove('is-target-ok', 'is-target-bad');
			if (row.dataset.dir === from.dir) continue;
			const res = from.dir === 'out' ? checkWire(graph, from.node, row.dataset.node, row.dataset.port) : checkWire(graph, row.dataset.node, from.node, from.port);
			row.classList.add(res.ok ? 'is-target-ok' : 'is-target-bad');
			if (!res.ok) row.title = res.reason;
		}
		root.classList.add('is-connecting');
	}
	function clearTargets() {
		for (const row of root.querySelectorAll('.is-target-ok, .is-target-bad, .is-hover')) {
			row.classList.remove('is-target-ok', 'is-target-bad', 'is-hover');
			row.removeAttribute('title');
		}
		root.classList.remove('is-connecting');
	}

	function startConnect(portRowEl, ev) {
		const graph = opts.getGraph();
		let from = { node: portRowEl.dataset.node, port: portRowEl.dataset.port, dir: portRowEl.dataset.dir };
		let base = null;
		// Grabbing a wired input lifts the wire off it: drop it on another input
		// to move it, or on empty canvas to remove it.
		if (from.dir === 'in') {
			const src = from.node === OUTPUT_NODE_ID ? graph.outputs[from.port] : graph.nodes.find((n) => n.id === from.node)?.inputs?.[from.port];
			if (src) {
				base = disconnect(graph, from.node, from.port);
				from = { node: src, port: 'out', dir: 'out' };
			}
		}
		drag = { kind: 'connect', from, base, anchor: portCenter(from.node, from.port, from.dir), pointerId: ev.pointerId };
		root.setPointerCapture?.(ev.pointerId);
		markTargets(from);
		const type = resolveTypes(graph).get(from.node);
		tempWire.setAttribute('class', `tsl-wire is-temp type-${type || 'any'}`);
		updateTemp(ev);
		drawWires();
	}

	function updateTemp(ev) {
		const p = toWorld(ev);
		const { anchor, from } = drag;
		if (!anchor) return;
		tempWire.setAttribute('d', from.dir === 'out' ? wirePath(anchor, p) : wirePath(p, anchor));
	}

	function finishConnect(d, ev) {
		const graph = d.base || opts.getGraph();
		const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.tsl-port');
		if (target && root.contains(target) && target.dataset.dir !== d.from.dir) {
			const [fromId, toId, slot] = d.from.dir === 'out' ? [d.from.node, target.dataset.node, target.dataset.port] : [target.dataset.node, d.from.node, d.from.port];
			const res = connect(graph, fromId, toId, slot);
			if (res.error) {
				opts.onError(res.error);
				drawWires();
				return;
			}
			opts.commit(res.graph, 'Wire nodes');
			return;
		}
		if (d.base) {
			opts.commit(d.base, 'Remove wire');
			return;
		}
		drawWires();
	}

	// ── Pointer ──
	root.addEventListener('pointerdown', (ev) => {
		if (ev.button !== 0 && ev.pointerType === 'mouse') return;
		if (ev.pointerType === 'touch') {
			if (touches.size >= 2) return;
			touches.set(ev.pointerId, local(ev));
			if (touches.size === 2) {
				ev.preventDefault();
				if (drag?.kind === 'connect') clearTargets();
				drag = { kind: 'pinch', from: [...touches.values()], view: { ...view } };
				render();
				return;
			}
		}
		const dot = ev.target.closest('.tsl-port-dot');
		const card = ev.target.closest('.tsl-node');
		if (dot) {
			ev.preventDefault();
			startConnect(dot.closest('.tsl-port'), ev);
			return;
		}
		if (ev.target.closest('button, input, select, label')) return;
		if (card) {
			const id = card.dataset.id;
			if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
				select([id], { additive: true });
				return;
			}
			if (!selection.has(id)) select([id]);
			const graph = opts.getGraph();
			const origin = new Map();
			for (const sid of selection) {
				const pos = sid === OUTPUT_NODE_ID ? outputPos(graph) : graph.nodes.find((n) => n.id === sid);
				if (pos) origin.set(sid, { x: pos.x || 0, y: pos.y || 0 });
			}
			drag = { kind: 'move', start: toWorld(ev), origin, moved: false, positions: null, pointerId: ev.pointerId };
			root.setPointerCapture?.(ev.pointerId);
			return;
		}
		root.focus({ preventScroll: true });
		if (ev.shiftKey && ev.pointerType !== 'touch') {
			const p = toWorld(ev);
			drag = { kind: 'box', x0: p.x, y0: p.y, start: local(ev), additive: ev.metaKey || ev.ctrlKey, pointerId: ev.pointerId };
			marquee.hidden = false;
			root.setPointerCapture?.(ev.pointerId);
			paintMarquee(local(ev));
			return;
		}
		if (selection.size) select([]);
		drag = { kind: 'pan', startX: ev.clientX, startY: ev.clientY, vx: view.x, vy: view.y, pointerId: ev.pointerId };
		root.setPointerCapture?.(ev.pointerId);
		root.classList.add('is-panning');
	});

	function paintMarquee(now) {
		const s = drag.start;
		Object.assign(marquee.style, { left: `${Math.min(s.x, now.x)}px`, top: `${Math.min(s.y, now.y)}px`, width: `${Math.abs(now.x - s.x)}px`, height: `${Math.abs(now.y - s.y)}px` });
	}

	root.addEventListener('pointermove', (ev) => {
		if (touches.has(ev.pointerId)) touches.set(ev.pointerId, local(ev));
		if (drag?.kind === 'pinch') {
			if (touches.size < 2) return;
			Object.assign(view, pinchView(drag.view, drag.from, [...touches.values()]));
			applyView();
			return;
		}
		if (!drag || ev.pointerId !== drag.pointerId) return;
		if (drag.kind === 'pan') {
			view.x = drag.vx + ev.clientX - drag.startX;
			view.y = drag.vy + ev.clientY - drag.startY;
			applyView();
		} else if (drag.kind === 'move') {
			const p = toWorld(ev);
			const dx = p.x - drag.start.x;
			const dy = p.y - drag.start.y;
			if (!drag.moved && Math.hypot(dx, dy) < 3) return;
			drag.moved = true;
			const positions = new Map();
			for (const [id, o] of drag.origin) {
				const pos = { x: snap(o.x + dx), y: snap(o.y + dy) };
				positions.set(id, pos);
				const card = nodeEls.get(id);
				if (card) card.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
			}
			drag.positions = positions;
			root.classList.add('is-dragging');
			drawWires(positions);
		} else if (drag.kind === 'connect') {
			updateTemp(ev);
			for (const row of root.querySelectorAll('.tsl-port.is-hover')) row.classList.remove('is-hover');
			document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.tsl-port')?.classList.add('is-hover');
		} else if (drag.kind === 'box') {
			paintMarquee(local(ev));
		}
	});

	function endDrag(ev) {
		const wasTouch = touches.delete(ev.pointerId);
		if (drag?.kind === 'pinch') {
			if (wasTouch) drag = null;
			return;
		}
		if (!drag || ev.pointerId !== drag.pointerId) return;
		const d = drag;
		drag = null;
		try {
			root.releasePointerCapture?.(ev.pointerId);
		} catch {
			// The browser already released the capture.
		}
		root.classList.remove('is-panning', 'is-dragging');
		if (d.kind === 'move' && d.moved && d.positions) {
			opts.commit(moveNodes(opts.getGraph(), d.positions), d.origin.size > 1 ? 'Move nodes' : 'Move node');
		} else if (d.kind === 'connect') {
			clearTargets();
			finishConnect(d, ev);
		} else if (d.kind === 'box') {
			marquee.hidden = true;
			const p = toWorld(ev);
			const sizes = new Map([...nodeEls].map(([id, c]) => [id, { w: c.offsetWidth, h: c.offsetHeight }]));
			select(nodesInBox(opts.getGraph(), { x0: d.x0, y0: d.y0, x1: p.x, y1: p.y }, sizes), { additive: d.additive });
		}
	}
	root.addEventListener('pointerup', endDrag);
	root.addEventListener('pointercancel', (ev) => {
		if (drag?.kind === 'connect') clearTargets();
		marquee.hidden = true;
		endDrag(ev);
		render();
	});
	window.addEventListener('pointerup', (ev) => touches.delete(ev.pointerId));

	root.addEventListener(
		'wheel',
		(ev) => {
			if (ev.target.closest('input, select')) return;
			ev.preventDefault();
			if (ev.ctrlKey || ev.metaKey) {
				Object.assign(view, zoomAround(view, Math.exp(-ev.deltaY * 0.0025), local(ev)));
			} else {
				view.x -= ev.deltaX;
				view.y -= ev.deltaY;
			}
			applyView();
		},
		{ passive: false },
	);

	// ── Params and delete buttons on the cards ──
	root.addEventListener('click', (ev) => {
		const del = ev.target.closest('.tsl-node-del');
		if (!del) return;
		const id = del.closest('.tsl-node').dataset.id;
		selection.clear();
		opts.commit(deleteNodes(opts.getGraph(), [id]), 'Delete node');
	});
	root.addEventListener('change', (ev) => {
		const input = ev.target;
		if (!input.dataset?.param) return;
		const { node: id, param: key } = input.dataset;
		if (input.type === 'file') {
			const file = input.files?.[0];
			if (file) opts.onImage(id, file);
			return;
		}
		const value = input.type === 'number' ? Number(input.value) : input.value;
		if (input.type === 'number' && !Number.isFinite(value)) return;
		opts.commit(setParam(opts.getGraph(), id, key, value), 'Edit value');
	});

	// ── Keyboard ──
	root.addEventListener('keydown', (ev) => {
		if (ev.target.closest('input, select, textarea')) return;
		const step = ev.shiftKey ? GRID * 4 : GRID;
		if (ev.key === 'Delete' || ev.key === 'Backspace') {
			if (deleteSelected()) ev.preventDefault();
		} else if (ev.key.startsWith('Arrow') && selection.size) {
			ev.preventDefault();
			const dx = ev.key === 'ArrowLeft' ? -step : ev.key === 'ArrowRight' ? step : 0;
			const dy = ev.key === 'ArrowUp' ? -step : ev.key === 'ArrowDown' ? step : 0;
			const graph = opts.getGraph();
			const positions = new Map();
			for (const id of selection) {
				const pos = id === OUTPUT_NODE_ID ? outputPos(graph) : graph.nodes.find((n) => n.id === id);
				if (pos) positions.set(id, { x: (pos.x || 0) + dx, y: (pos.y || 0) + dy });
			}
			opts.commit(moveNodes(graph, positions), 'Move node');
		} else if ((ev.key === 'a' || ev.key === 'A') && (ev.metaKey || ev.ctrlKey)) {
			ev.preventDefault();
			select(opts.getGraph().nodes.map((n) => n.id));
		} else if (ev.key === 'Escape') {
			select([]);
		} else if (ev.key === 'f' || ev.key === 'F') {
			fit();
		}
	});
	root.addEventListener('focusin', (ev) => {
		const card = ev.target.closest?.('.tsl-node');
		if (card && ev.target === card && !selection.has(card.dataset.id)) select([card.dataset.id]);
	});

	function fit() {
		const graph = opts.getGraph();
		const r = root.getBoundingClientRect();
		if (!r.width) return;
		const op = outputPos(graph);
		let minX = op.x, minY = op.y, maxX = op.x + NODE_WIDTH, maxY = op.y + OUTPUT_HEIGHT;
		for (const n of graph.nodes) {
			const card = nodeEls.get(n.id);
			minX = Math.min(minX, n.x || 0);
			minY = Math.min(minY, n.y || 0);
			maxX = Math.max(maxX, (n.x || 0) + (card?.offsetWidth || NODE_WIDTH));
			maxY = Math.max(maxY, (n.y || 0) + (card?.offsetHeight || estimateHeight(n)));
		}
		Object.assign(view, fitView({ minX, minY, maxX, maxY }, r, { pad: 24, maxZoom: 1 }));
		applyView();
	}

	/** World point at the visible centre, nudged so repeated adds do not stack. */
	function centerPoint() {
		const r = root.getBoundingClientRect();
		const p = toWorldPoint(view, { x: r.width / 2 - 80, y: r.height / 2 - 40 });
		const graph = opts.getGraph();
		while (graph.nodes.some((n) => Math.abs((n.x || 0) - p.x) < 16 && Math.abs((n.y || 0) - p.y) < 16)) {
			p.x += 24;
			p.y += 24;
		}
		return p;
	}

	applyView();

	return {
		render,
		fit,
		zoomIn: () => {
			const r = root.getBoundingClientRect();
			Object.assign(view, zoomAround(view, 1.2, { x: r.width / 2, y: r.height / 2 }));
			applyView();
		},
		zoomOut: () => {
			const r = root.getBoundingClientRect();
			Object.assign(view, zoomAround(view, 1 / 1.2, { x: r.width / 2, y: r.height / 2 }));
			applyView();
		},
		centerPoint,
		select,
		deleteSelected,
		get selection() {
			return [...selection];
		},
		focusNode(id) {
			const card = nodeEls.get(id);
			if (!card) return;
			select([id]);
			card.focus({ preventScroll: true });
		},
		/** Mark the nodes a validation error names, with the message as a tooltip. */
		setIssues(errors) {
			const byNode = new Map();
			for (const e of errors || []) if (e.nodeId && !byNode.has(e.nodeId)) byNode.set(e.nodeId, e.message);
			for (const [id, card] of nodeEls) {
				const msg = byNode.get(id);
				card.classList.toggle('has-error', Boolean(msg));
				if (msg) card.title = msg;
				else card.removeAttribute('title');
			}
		},
	};
}
