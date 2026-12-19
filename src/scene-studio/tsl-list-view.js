// Scene Studio Nodes tab: the List view of a material graph.
//
// The keyboard and screen-reader path to every graph the canvas can build:
// one card per node with a <select> per input (listing only the nodes whose
// type fits, with the type named), native fields for params, and a select per
// material output. Edits go through the same commit() and the same pure graph
// operations as the canvas (tsl-canvas.js), so the two views never disagree.

import { NODE_KINDS, OUTPUT_SLOTS, OUTPUT_NODE_ID, checkWire, resolveTypes, typeLabel } from './tsl-graph-schema.js';
import { connect, disconnect, deleteNodes, setParam } from './tsl-canvas.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * @param {HTMLElement} root
 * @param {{ getGraph: () => object, commit: (g:object, label:string) => void, onError: (m:string) => void, onImage: (id:string, file:File) => void }} opts
 */
export function createTslListView(root, opts) {
	root.classList.add('tsl-list');

	function sourceOptions(graph, types, toId, slot, current) {
		const opt = ['<option value="">Not wired</option>'];
		for (const n of graph.nodes) {
			if (n.id === toId) continue;
			const fits = checkWire(graph, n.id, toId, slot).ok || n.id === current;
			if (!fits) continue;
			const t = types.get(n.id);
			opt.push(`<option value="${esc(n.id)}"${n.id === current ? ' selected' : ''}>${esc(n.id)} (${esc(NODE_KINDS[n.kind]?.label || n.kind)}${t ? `, ${typeLabel(t)}` : ''})</option>`);
		}
		return opt.join('');
	}

	function paramHtml(node, p) {
		const id = `tsl-list-${esc(node.id)}-${p.key}`;
		const v = node.params?.[p.key];
		let field;
		if (p.type === 'number') field = `<input id="${id}" type="number" step="any" min="${p.min}" max="${p.max}" value="${esc(v ?? p.default)}">`;
		else if (p.type === 'color') field = `<input id="${id}" type="color" value="${esc(v || '#ffffff')}">`;
		else if (p.type === 'enum') field = `<select id="${id}">${p.options.map((o) => `<option${o === v ? ' selected' : ''}>${o}</option>`).join('')}</select>`;
		else field = `<input id="${id}" type="file" accept="image/png,image/jpeg,image/webp"><span class="tsl-param-note">${v ? 'Image set' : 'No image'}</span>`;
		return `<label class="tsl-list-field" for="${id}" data-param="${p.key}" data-node="${esc(node.id)}"><span>${esc(p.label)}</span>${field}</label>`;
	}

	function render() {
		const graph = opts.getGraph();
		const types = resolveTypes(graph);
		const focusedId = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
		const nodes = graph.nodes
			.map((node) => {
				const def = NODE_KINDS[node.kind];
				if (!def) return '';
				const t = types.get(node.id);
				const ins = def.inputs
					.map((p) => {
						const id = `tsl-list-${esc(node.id)}-in-${p.key}`;
						return `<label class="tsl-list-field" for="${id}" data-input="${p.key}" data-node="${esc(node.id)}"><span>${esc(p.label)}${p.optional ? ' (optional)' : ''} <em>${p.types.map(typeLabel).join(' or ')}</em></span><select id="${id}">${sourceOptions(graph, types, node.id, p.key, node.inputs?.[p.key])}</select></label>`;
					})
					.join('');
				return `<li class="tsl-list-node" data-id="${esc(node.id)}">
					<div class="tsl-list-head"><strong>${esc(def.label)}</strong> <code>${esc(node.id)}</code><span class="tsl-list-type">${t ? typeLabel(t) : 'wire inputs'}</span>
						<button type="button" class="tsl-btn tsl-btn-icon tsl-list-del" aria-label="Delete ${esc(def.label)} node ${esc(node.id)}">\u00d7</button></div>
					<div class="tsl-list-body">${ins}${def.params.map((p) => paramHtml(node, p)).join('')}</div>
				</li>`;
			})
			.join('');
		const outs = OUTPUT_SLOTS.map((s) => {
			const id = `tsl-list-out-${s.key}`;
			return `<label class="tsl-list-field" for="${id}" data-output="${s.key}"><span>${s.label} <em>${s.types.map(typeLabel).join(' or ')}</em></span><select id="${id}">${sourceOptions(graph, types, OUTPUT_NODE_ID, s.key, graph.outputs[s.key])}</select></label>`;
		}).join('');
		root.innerHTML = `
			<ol class="tsl-list-nodes" aria-label="Nodes">${nodes || '<li class="tsl-list-empty">No nodes yet. Add one above, pick a preset, or describe a material.</li>'}</ol>
			<fieldset class="tsl-list-outputs"><legend>Material output</legend>${outs}</fieldset>`;
		if (focusedId) document.getElementById(focusedId)?.focus();
	}

	root.addEventListener('change', (ev) => {
		const field = ev.target.closest('.tsl-list-field');
		if (!field) return;
		const graph = opts.getGraph();
		const input = ev.target;
		if (field.dataset.output) {
			const slot = field.dataset.output;
			if (!input.value) return opts.commit(disconnect(graph, OUTPUT_NODE_ID, slot), 'Unwire output');
			const res = connect(graph, input.value, OUTPUT_NODE_ID, slot);
			return res.error ? (opts.onError(res.error), render()) : opts.commit(res.graph, 'Wire output');
		}
		const nodeId = field.dataset.node;
		if (field.dataset.input) {
			const slot = field.dataset.input;
			if (!input.value) return opts.commit(disconnect(graph, nodeId, slot), 'Unwire input');
			const res = connect(graph, input.value, nodeId, slot);
			return res.error ? (opts.onError(res.error), render()) : opts.commit(res.graph, 'Wire nodes');
		}
		if (field.dataset.param) {
			if (input.type === 'file') {
				const file = input.files?.[0];
				if (file) opts.onImage(nodeId, file);
				return;
			}
			const value = input.type === 'number' ? Number(input.value) : input.value;
			if (input.type === 'number' && !Number.isFinite(value)) return;
			opts.commit(setParam(graph, nodeId, field.dataset.param, value), 'Edit value');
		}
	});

	root.addEventListener('click', (ev) => {
		const del = ev.target.closest('.tsl-list-del');
		if (!del) return;
		const id = del.closest('.tsl-list-node').dataset.id;
		const items = [...root.querySelectorAll('.tsl-list-node')];
		const at = items.findIndex((li) => li.dataset.id === id);
		const nextId = (items[at + 1] || items[at - 1])?.dataset.id;
		opts.commit(deleteNodes(opts.getGraph(), [id]), 'Delete node');
		// commit() re-renders this list, so find the neighbour again to keep focus in place.
		const target = nextId ? root.querySelector(`.tsl-list-node[data-id="${CSS.escape(nextId)}"] .tsl-list-del`) : root.querySelector('.tsl-list-outputs select');
		target?.focus();
	});

	return { render };
}
