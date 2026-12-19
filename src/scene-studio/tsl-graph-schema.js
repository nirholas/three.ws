// Scene Studio material graphs: the one description of what a graph may hold.
//
// Pure (no three import), so the browser editor (tsl-editor.js, tsl-canvas.js),
// the server (api/_lib/material-graph-llm.js, the material library) and the
// tests all read the same rules. `build` functions that turn a node into a real
// TSL node live in tsl-editor.js; everything descriptive lives here: node
// kinds, typed ports, params with ranges, the material output slots, graph
// validation, the migration from the first (unversioned) graph shape, and the
// JSON Schema a language model fills when it builds a graph from a prompt.
//
// Graph document (version 2):
//   {
//     version: 2,
//     nodes: [{ id, kind, inputs: { slot: nodeId|null }, params: { key: value }, x?, y? }],
//     outputs: { colorNode, emissiveNode, roughnessNode, metalnessNode, opacityNode }, // nodeId|null
//     ui?: { output: { x, y } }   // where the Material output card sits on the canvas
//   }

export const GRAPH_VERSION = 2;

/**
 * Port value types. `color` is an RGB vector (it mixes with vec3), `texture`
 * is a sampled image (RGBA): it wires into colour and vec3 inputs as its RGB,
 * and a Channel node reads any one of its four channels.
 */
export const PORT_TYPES = Object.freeze(['float', 'vec2', 'vec3', 'color', 'texture']);
const DIM = { float: 1, vec2: 2, vec3: 3, color: 3, texture: 4 };
const VECTORS = ['vec2', 'vec3', 'color', 'texture'];
const NUMERIC = ['float', 'vec2', 'vec3', 'color', 'texture'];

export const LIMITS = Object.freeze({
	maxNodes: 48,
	maxIdLength: 40,
	maxImageChars: 1_500_000, // a data: URL of a ~1 MB image
	maxGraphChars: 2_000_000,
});

/** The node id format a model must use (also accepted from people). */
export const NODE_ID_PATTERN = '^[A-Za-z0-9_-]{1,40}$';
const NODE_ID_RE = new RegExp(NODE_ID_PATTERN);
/** Untrusted text quoted back in an error message, kept short. */
const clip = (v) => String(v).slice(0, LIMITS.maxIdLength);
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

const n = (key, label, def, min, max) => ({ key, label, type: 'number', default: def, min, max });

/**
 * Node kinds. `inputs[].types` lists the types a wire into that slot may carry;
 * `optional` slots compile without a wire. `output` is either a fixed type or
 * a rule: 'widest' (the widest numeric type among the inputs, float
 * broadcasting) or 'same:<slot>' (the type wired into that slot). `llm: false`
 * keeps a kind out of the model-facing schema (a texture needs an uploaded
 * image, which a model cannot supply).
 */
// Null prototype: a kind read from a graph is untrusted, and "constructor" or
// "__proto__" must look up as unknown, not as an Object.prototype member.
export const NODE_KINDS = Object.freeze(Object.assign(Object.create(null), {
	uv: { label: 'UV', group: 'Inputs', summary: 'Surface UV coordinates (0 to 1).', inputs: [], params: [], output: 'vec2' },
	time: { label: 'Time', group: 'Inputs', summary: 'Seconds since start, for animation.', inputs: [], params: [], output: 'float' },
	positionWorld: { label: 'World position', group: 'Inputs', summary: 'Surface point in world space.', inputs: [], params: [], output: 'vec3' },
	positionLocal: { label: 'Local position', group: 'Inputs', summary: 'Surface point in object space.', inputs: [], params: [], output: 'vec3' },
	normalWorld: { label: 'World normal', group: 'Inputs', summary: 'Surface normal in world space.', inputs: [], params: [], output: 'vec3' },
	cameraPosition: { label: 'Camera position', group: 'Inputs', summary: 'Camera position in world space.', inputs: [], params: [], output: 'vec3' },
	float: { label: 'Float', group: 'Constants', summary: 'A single number.', inputs: [], params: [n('value', 'Value', 1, -1000, 1000)], output: 'float' },
	vec2: { label: 'Vector2', group: 'Constants', summary: 'Two numbers.', inputs: [], params: [n('x', 'X', 1, -1000, 1000), n('y', 'Y', 1, -1000, 1000)], output: 'vec2' },
	vec3: { label: 'Vector3', group: 'Constants', summary: 'Three numbers.', inputs: [], params: [n('x', 'X', 0, -1000, 1000), n('y', 'Y', 0, -1000, 1000), n('z', 'Z', 0, -1000, 1000)], output: 'vec3' },
	color: { label: 'Color', group: 'Constants', summary: 'An RGB colour.', inputs: [], params: [{ key: 'hex', label: 'Color', type: 'color', default: '#ffffff' }], output: 'color' },
	texture: {
		label: 'Texture', group: 'Inputs', summary: 'Samples an uploaded image.', llm: false,
		inputs: [{ key: 'uv', label: 'UV', types: ['vec2'], optional: true }],
		params: [{ key: 'image', label: 'Image', type: 'texture', default: null, required: true }],
		output: 'texture',
	},
	add: { label: 'Add', group: 'Math', summary: 'a + b', inputs: [num('a'), num('b')], params: [], output: 'widest' },
	sub: { label: 'Subtract', group: 'Math', summary: 'a - b', inputs: [num('a'), num('b')], params: [], output: 'widest' },
	mul: { label: 'Multiply', group: 'Math', summary: 'a * b', inputs: [num('a'), num('b')], params: [], output: 'widest' },
	div: { label: 'Divide', group: 'Math', summary: 'a / b', inputs: [num('a'), num('b')], params: [], output: 'widest' },
	mix: { label: 'Mix', group: 'Math', summary: 'Blends a to b by t.', inputs: [num('a'), num('b'), { key: 't', label: 't', types: ['float'] }], params: [], output: 'widest' },
	max: { label: 'Max', group: 'Math', summary: 'The larger of a and b.', inputs: [num('a'), num('b')], params: [], output: 'widest' },
	min: { label: 'Min', group: 'Math', summary: 'The smaller of a and b.', inputs: [num('a'), num('b')], params: [], output: 'widest' },
	dot: { label: 'Dot', group: 'Math', summary: 'Dot product of two vectors.', inputs: [vec('a'), vec('b')], params: [], output: 'float', sameDim: true },
	length: { label: 'Length', group: 'Math', summary: 'Length of a vector.', inputs: [vec('a')], params: [], output: 'float' },
	clamp: { label: 'Clamp', group: 'Math', summary: 'Keeps a between min and max.', inputs: [num('a')], params: [n('min', 'Min', 0, -1000, 1000), n('max', 'Max', 1, -1000, 1000)], output: 'same:a' },
	oneMinus: { label: 'One minus', group: 'Math', summary: '1 - a', inputs: [num('a')], params: [], output: 'same:a' },
	abs: { label: 'Absolute', group: 'Math', summary: '|a|', inputs: [num('a')], params: [], output: 'same:a' },
	fract: { label: 'Fraction', group: 'Math', summary: 'The part after the decimal point; repeats every 1.', inputs: [num('a')], params: [], output: 'same:a' },
	sin: { label: 'Sine', group: 'Math', summary: 'sin(a)', inputs: [num('a')], params: [], output: 'same:a' },
	cos: { label: 'Cosine', group: 'Math', summary: 'cos(a)', inputs: [num('a')], params: [], output: 'same:a' },
	pow: { label: 'Power', group: 'Math', summary: 'a to the power of exponent.', inputs: [num('a')], params: [n('exponent', 'Exponent', 2, -16, 16)], output: 'same:a' },
	smoothstep: { label: 'Smoothstep', group: 'Math', summary: 'Smooth 0 to 1 ramp of a between two edges.', inputs: [num('a')], params: [n('edge0', 'Edge 0', 0, -1000, 1000), n('edge1', 'Edge 1', 1, -1000, 1000)], output: 'same:a' },
	step: { label: 'Step', group: 'Math', summary: '0 below the edge, 1 at or above it.', inputs: [num('a')], params: [n('edge', 'Edge', 0.5, -1000, 1000)], output: 'same:a' },
	channel: {
		label: 'Channel', group: 'Math', summary: 'One component of a vector, colour or texture.',
		inputs: [vec('a')],
		params: [{ key: 'component', label: 'Component', type: 'enum', options: ['x', 'y', 'z', 'w'], default: 'x' }],
		output: 'float',
	},
	noise: {
		label: 'Noise', group: 'Patterns', summary: 'Smooth Perlin noise, 0 to 1.',
		inputs: [{ key: 'p', label: 'Position', types: ['vec2', 'vec3'] }],
		params: [n('scale', 'Scale', 4, 0.001, 1000)], output: 'float',
	},
	fractalNoise: {
		label: 'Fractal noise', group: 'Patterns', summary: 'Layered noise (fBm), roughly 0 to 1.',
		inputs: [{ key: 'p', label: 'Position', types: ['vec3'] }],
		params: [n('scale', 'Scale', 4, 0.001, 1000), n('octaves', 'Octaves', 4, 1, 8)], output: 'float',
	},
	triplanarNoise: {
		label: 'Triplanar noise', group: 'Patterns', summary: 'Noise projected from three axes and blended by the normal: no UVs needed.',
		inputs: [],
		params: [n('scale', 'Scale', 2, 0.001, 1000), n('sharpness', 'Blend sharpness', 4, 1, 16)], output: 'float',
	},
}));

function num(key) {
	return { key, label: key, types: NUMERIC };
}
function vec(key) {
	return { key, label: key, types: VECTORS };
}

/** The material slots a graph can drive, with the types each accepts. */
export const OUTPUT_SLOTS = Object.freeze([
	{ key: 'colorNode', label: 'Base color', types: ['color', 'vec3', 'texture', 'float'] },
	{ key: 'emissiveNode', label: 'Emissive', types: ['color', 'vec3', 'texture', 'float'] },
	{ key: 'roughnessNode', label: 'Roughness', types: ['float'] },
	{ key: 'metalnessNode', label: 'Metalness', types: ['float'] },
	{ key: 'opacityNode', label: 'Opacity', types: ['float'] },
]);
const OUTPUT_BY_KEY = new Map(OUTPUT_SLOTS.map((s) => [s.key, s]));

export const OUTPUT_NODE_ID = '__output';

/** Human name of a port type. */
export function typeLabel(type) {
	return { float: 'number', vec2: 'vector2', vec3: 'vector3', color: 'colour', texture: 'texture' }[type] || type;
}

/** A node with every param at its default and every input unwired. */
export function defaultNode(kind, id, at) {
	const def = NODE_KINDS[kind];
	if (!def) throw new Error(`Unknown node kind "${kind}".`);
	const node = {
		id,
		kind,
		inputs: Object.fromEntries(def.inputs.map((p) => [p.key, null])),
		params: Object.fromEntries(def.params.map((p) => [p.key, p.default])),
	};
	if (at) Object.assign(node, { x: at.x, y: at.y });
	return node;
}

export function emptyGraph() {
	return { version: GRAPH_VERSION, nodes: [], outputs: Object.fromEntries(OUTPUT_SLOTS.map((s) => [s.key, null])) };
}

// ── Types ───────────────────────────────────────────────────────────────

/** Whether a value of `from` may flow into a port that accepts `accepts`. */
export function typeAccepted(from, accepts) {
	return accepts.includes(from);
}

/**
 * The widest of the given numeric types, or an error message when two vectors
 * of different sizes meet. Float broadcasts; a texture behaves as its RGB.
 */
function widest(types) {
	let out = 'float';
	for (const raw of types) {
		const t = raw === 'texture' ? 'color' : raw;
		if (t === 'float') continue;
		if (out === 'float') {
			out = t;
			continue;
		}
		if (DIM[out] !== DIM[t]) return { error: `${typeLabel(out)} and ${typeLabel(t)} have different sizes` };
		if (t === 'color') out = 'color';
	}
	return { type: out };
}

/**
 * Resolve every node's output type. Unwired optional inputs count as absent;
 * unwired required inputs and cycles are reported by validateGraph, so here a
 * missing source simply resolves to null.
 * @returns {Map<string, string|null>}
 */
export function resolveTypes(graph) {
	const byId = new Map(graph.nodes.map((nd) => [nd.id, nd]));
	const memo = new Map();
	const visiting = new Set();
	function typeOf(id) {
		if (memo.has(id)) return memo.get(id);
		const node = byId.get(id);
		if (!node || visiting.has(id)) return null;
		const def = NODE_KINDS[node.kind];
		if (!def) return null;
		visiting.add(id);
		let out = null;
		if (def.output === 'widest') {
			const ins = def.inputs.map((p) => node.inputs?.[p.key]).filter(Boolean).map(typeOf);
			if (ins.every(Boolean)) out = widest(ins).type || null;
		} else if (def.output.startsWith('same:')) {
			const src = node.inputs?.[def.output.slice(5)];
			const t = src ? typeOf(src) : null;
			out = t === 'texture' ? 'color' : t;
		} else {
			out = def.output;
		}
		visiting.delete(id);
		memo.set(id, out);
		return out;
	}
	for (const node of graph.nodes) typeOf(node.id);
	return memo;
}

/** Can a wire run from node `fromId` into `toId`'s `slot` (or an output slot when toId is OUTPUT_NODE_ID)? */
export function checkWire(graph, fromId, toId, slot) {
	if (fromId === toId) return { ok: false, reason: 'A node cannot feed itself.' };
	const from = graph.nodes.find((nd) => nd.id === fromId);
	if (!from) return { ok: false, reason: 'That node no longer exists.' };
	const fromType = resolveTypes(graph).get(fromId);
	let accepts;
	if (toId === OUTPUT_NODE_ID) {
		const out = OUTPUT_BY_KEY.get(slot);
		if (!out) return { ok: false, reason: `Unknown material slot "${slot}".` };
		accepts = out.types;
	} else {
		const to = graph.nodes.find((nd) => nd.id === toId);
		if (!to) return { ok: false, reason: 'That node no longer exists.' };
		const port = NODE_KINDS[to.kind]?.inputs.find((p) => p.key === slot);
		if (!port) return { ok: false, reason: `"${slot}" is not an input of ${NODE_KINDS[to.kind]?.label || to.kind}.` };
		accepts = port.types;
		if (reaches(graph, toId, fromId)) return { ok: false, reason: 'That wire would make a loop.' };
	}
	if (!fromType) return { ok: false, reason: `${NODE_KINDS[from.kind].label} has no output type yet: wire its inputs first.` };
	if (!typeAccepted(fromType, accepts)) {
		return { ok: false, reason: `A ${typeLabel(fromType)} cannot go into a ${accepts.map(typeLabel).join(' or ')} input.` };
	}
	if (toId !== OUTPUT_NODE_ID) {
		const trial = { ...graph, nodes: graph.nodes.map((nd) => (nd.id === toId ? { ...nd, inputs: { ...nd.inputs, [slot]: fromId } } : nd)) };
		const problem = nodeTypeProblem(trial, trial.nodes.find((nd) => nd.id === toId), resolveTypes(trial));
		if (problem) return { ok: false, reason: problem };
	}
	return { ok: true, type: fromType };
}

/** True when `startId` reaches `targetId` by following its inputs downstream-to-upstream. */
function reaches(graph, startId, targetId) {
	const byId = new Map(graph.nodes.map((nd) => [nd.id, nd]));
	const seen = new Set();
	const stack = [targetId];
	// Walk upstream from the would-be source: if the destination is already
	// one of its inputs (directly or not), the new wire closes a loop.
	while (stack.length) {
		const id = stack.pop();
		if (id === startId) return true;
		if (seen.has(id)) continue;
		seen.add(id);
		const node = byId.get(id);
		for (const src of Object.values(node?.inputs || {})) if (src) stack.push(src);
	}
	return false;
}

/** Size and component rules that depend on what is wired into a node. */
function nodeTypeProblem(graph, node, types) {
	const def = NODE_KINDS[node.kind];
	const wired = def.inputs.filter((p) => node.inputs?.[p.key]).map((p) => ({ port: p, type: types.get(node.inputs[p.key]) }));
	if (wired.some((w) => !w.type)) return null;
	if (def.output === 'widest') {
		const res = widest(wired.map((w) => w.type));
		if (res.error) return `${def.label}: ${res.error}.`;
	}
	if (def.sameDim && wired.length === 2) {
		const [a, b] = wired.map((w) => DIM[w.type === 'texture' ? 'color' : w.type]);
		if (a !== b) return `${def.label}: both inputs need the same size.`;
	}
	if (node.kind === 'channel' && wired.length) {
		const size = DIM[wired[0].type];
		const index = ['x', 'y', 'z', 'w'].indexOf(node.params?.component);
		if (index >= size) return `Channel: a ${typeLabel(wired[0].type)} has no "${node.params.component}" component.`;
	}
	return null;
}

// ── Migration ───────────────────────────────────────────────────────────

/**
 * Bring any graph this editor ever produced up to the current version. The
 * first shape (before versions) held the same nodes and outputs, but the list
 * editor stored number params as the strings its inputs produced and could
 * leave a reference to a deleted node behind. Unknown kinds are kept so
 * validation can name them; everything else is normalised.
 */
export function migrateGraph(raw) {
	if (!raw || typeof raw !== 'object') return emptyGraph();
	const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
	const ids = new Set(nodes.map((nd) => nd?.id).filter((id) => typeof id === 'string'));
	const out = {
		version: GRAPH_VERSION,
		nodes: nodes.filter((nd) => nd && typeof nd === 'object').map((nd) => migrateNode(nd, ids)),
		outputs: Object.fromEntries(OUTPUT_SLOTS.map((s) => {
			const ref = raw.outputs?.[s.key];
			return [s.key, typeof ref === 'string' && ids.has(ref) ? ref : null];
		})),
	};
	const pos = raw.ui?.output;
	if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) out.ui = { output: { x: pos.x, y: pos.y } };
	return out;
}

function migrateNode(nd, ids) {
	const def = NODE_KINDS[nd.kind];
	const node = { id: String(nd.id ?? ''), kind: String(nd.kind ?? '') };
	if (!def) {
		node.inputs = { ...(nd.inputs || {}) };
		node.params = { ...(nd.params || {}) };
	} else {
		node.inputs = Object.fromEntries(def.inputs.map((p) => {
			const ref = nd.inputs?.[p.key];
			return [p.key, typeof ref === 'string' && ids.has(ref) ? ref : null];
		}));
		node.params = Object.fromEntries(def.params.map((p) => [p.key, migrateParam(p, nd.params?.[p.key])]));
	}
	if (Number.isFinite(nd.x) && Number.isFinite(nd.y)) Object.assign(node, { x: nd.x, y: nd.y });
	return node;
}

function migrateParam(p, v) {
	if (v === undefined || v === null || v === '') return p.default;
	if (p.type === 'number') {
		const num = Number(v);
		return Number.isFinite(num) ? num : p.default;
	}
	return v;
}

// ── Validation ──────────────────────────────────────────────────────────

/**
 * Check a graph against every rule the compiler and the material rely on.
 * Does not migrate: run migrateGraph first for documents of unknown age.
 * @returns {{ ok: boolean, errors: Array<{ code: string, message: string, nodeId?: string }> }}
 */
export function validateGraph(graph, { requireOutput = true } = {}) {
	const errors = [];
	const err = (code, message, nodeId) => errors.push(typeof nodeId === 'string' && nodeId.length <= LIMITS.maxIdLength ? { code, message, nodeId } : { code, message });

	if (!graph || typeof graph !== 'object' || !Array.isArray(graph.nodes)) {
		return { ok: false, errors: [{ code: 'bad_shape', message: 'A graph needs a "nodes" array and an "outputs" object.' }] };
	}
	if (!graph.outputs || typeof graph.outputs !== 'object') err('bad_shape', 'A graph needs an "outputs" object.');
	if (graph.nodes.length > LIMITS.maxNodes) err('too_many_nodes', `A graph holds at most ${LIMITS.maxNodes} nodes; this one has ${graph.nodes.length}.`);
	let chars = 0;
	try {
		chars = JSON.stringify(graph).length;
	} catch {
		err('bad_shape', 'The graph is not plain JSON.');
	}
	if (chars > LIMITS.maxGraphChars) err('too_large', 'The graph is too large to save (images included). Use smaller texture images.');

	const ids = new Set();
	for (const node of graph.nodes) {
		if (!node || typeof node !== 'object') {
			err('bad_node', 'Every node must be an object.');
			continue;
		}
		if (typeof node.id !== 'string' || !NODE_ID_RE.test(node.id)) err('bad_id', `Node id "${String(node.id).slice(0, 60)}" must be 1 to ${LIMITS.maxIdLength} letters, digits, "_" or "-".`, node.id);
		else if (node.id === OUTPUT_NODE_ID) err('reserved_id', `"${OUTPUT_NODE_ID}" is the Material output card's id; give the node another id.`, node.id);
		else if (ids.has(node.id)) err('duplicate_id', `Two nodes share the id "${node.id}".`, node.id);
		ids.add(node.id);
	}
	if (errors.length) return { ok: false, errors };

	for (const node of graph.nodes) {
		const def = NODE_KINDS[node.kind];
		if (!def) {
			err('unknown_kind', `Node "${node.id}" has an unknown kind "${clip(node.kind)}". Known kinds: ${Object.keys(NODE_KINDS).join(', ')}.`, node.id);
			continue;
		}
		const inputs = node.inputs && typeof node.inputs === 'object' ? node.inputs : {};
		const params = node.params && typeof node.params === 'object' ? node.params : {};
		for (const key of Object.keys(inputs)) {
			if (!def.inputs.some((p) => p.key === key)) err('unknown_input', `${def.label} node "${node.id}" has no input "${clip(key)}".`, node.id);
		}
		for (const port of def.inputs) {
			const ref = inputs[port.key];
			if (ref == null) {
				if (!port.optional) err('missing_input', `${def.label} node "${node.id}" needs its "${port.key}" input wired.`, node.id);
			} else if (typeof ref !== 'string' || !ids.has(ref)) {
				err('dangling_input', `${def.label} node "${node.id}" input "${port.key}" points at a node that does not exist ("${clip(ref)}").`, node.id);
			}
		}
		for (const key of Object.keys(params)) {
			if (!def.params.some((p) => p.key === key)) err('unknown_param', `${def.label} node "${node.id}" has no parameter "${clip(key)}".`, node.id);
		}
		for (const p of def.params) paramProblem(def, node, p, params[p.key], err);
	}
	if (errors.length) return { ok: false, errors };

	const cycle = findCycle(graph);
	if (cycle) return { ok: false, errors: [{ code: 'cycle', message: `The graph loops back on itself through ${cycle.join(' -> ')}.`, nodeId: cycle[0] }] };

	const types = resolveTypes(graph);
	for (const node of graph.nodes) {
		const def = NODE_KINDS[node.kind];
		for (const port of def.inputs) {
			const src = node.inputs?.[port.key];
			if (!src) continue;
			const t = types.get(src);
			if (t && !typeAccepted(t, port.types)) {
				err('type_mismatch', `${def.label} node "${node.id}" input "${port.key}" takes ${port.types.map(typeLabel).join(' or ')}, but "${src}" gives a ${typeLabel(t)}.`, node.id);
			}
		}
		const problem = nodeTypeProblem(graph, node, types);
		if (problem) err('type_mismatch', `${problem} (node "${node.id}")`, node.id);
	}

	let wiredOutputs = 0;
	for (const [key, ref] of Object.entries(graph.outputs || {})) {
		const slot = OUTPUT_BY_KEY.get(key);
		if (!slot) {
			err('unknown_output', `"${key}" is not a material output. Use ${OUTPUT_SLOTS.map((s) => s.key).join(', ')}.`);
			continue;
		}
		if (ref == null) continue;
		if (typeof ref !== 'string' || !ids.has(ref)) {
			err('dangling_output', `Material output ${slot.label} points at a node that does not exist ("${clip(ref)}").`);
			continue;
		}
		wiredOutputs++;
		const t = types.get(ref);
		if (t && !typeAccepted(t, slot.types)) err('type_mismatch', `${slot.label} takes ${slot.types.map(typeLabel).join(' or ')}, but "${ref}" gives a ${typeLabel(t)}.`, ref);
		if (!t && !errors.length) err('type_mismatch', `${slot.label} is wired to "${ref}", whose type cannot be worked out.`, ref);
	}
	if (requireOutput && !wiredOutputs && !errors.length) err('no_output', 'Wire at least one material output (Base color, Emissive, Roughness, Metalness or Opacity).');
	return { ok: errors.length === 0, errors };
}

function paramProblem(def, node, p, v, err) {
	const where = `${def.label} node "${node.id}" parameter "${p.key}"`;
	if (p.type === 'number') {
		if (typeof v !== 'number' || !Number.isFinite(v)) return err('bad_param', `${where} must be a number.`, node.id);
		if (v < p.min || v > p.max) err('param_range', `${where} must be between ${p.min} and ${p.max}; got ${v}.`, node.id);
	} else if (p.type === 'color') {
		if (typeof v !== 'string' || !HEX_RE.test(v)) err('bad_param', `${where} must be a colour like "#ff8800".`, node.id);
	} else if (p.type === 'enum') {
		if (!p.options.includes(v)) err('bad_param', `${where} must be one of ${p.options.join(', ')}.`, node.id);
	} else if (p.type === 'texture') {
		if (v == null || v === '') {
			if (p.required) err('missing_param', `${def.label} node "${node.id}" needs an image.`, node.id);
		} else if (typeof v !== 'string' || !/^(data:image\/(png|jpeg|webp|gif);base64,|https:\/\/)/.test(v)) {
			err('bad_param', `${where} must be an uploaded image or an https image URL.`, node.id);
		} else if (v.length > LIMITS.maxImageChars) {
			err('param_range', `${where} is larger than 1 MB. Use a smaller image.`, node.id);
		}
	}
}

/** The node ids along one cycle, or null. */
function findCycle(graph) {
	const byId = new Map(graph.nodes.map((nd) => [nd.id, nd]));
	const state = new Map(); // 1 visiting, 2 done
	const path = [];
	function visit(id) {
		if (state.get(id) === 2) return null;
		if (state.get(id) === 1) return path.slice(path.indexOf(id)).concat(id);
		state.set(id, 1);
		path.push(id);
		for (const src of Object.values(byId.get(id)?.inputs || {})) {
			if (!src || !byId.has(src)) continue;
			const found = visit(src);
			if (found) return found;
		}
		path.pop();
		state.set(id, 2);
		return null;
	}
	for (const node of graph.nodes) {
		const found = visit(node.id);
		if (found) return found;
	}
	return null;
}

/** Node ids in dependency order (inputs before the nodes that read them). Assumes no cycle. */
export function topoOrder(graph) {
	const byId = new Map(graph.nodes.map((nd) => [nd.id, nd]));
	const done = new Set();
	const order = [];
	function visit(id) {
		if (done.has(id) || !byId.has(id)) return;
		done.add(id);
		for (const src of Object.values(byId.get(id).inputs || {})) if (src) visit(src);
		order.push(id);
	}
	for (const node of graph.nodes) visit(node.id);
	return order;
}

// ── JSON Schema for model output ────────────────────────────────────────

/** Node kinds a language model may use. */
export function llmKinds() {
	return Object.keys(NODE_KINDS).filter((k) => NODE_KINDS[k].llm !== false);
}

function paramSchema(p) {
	if (p.type === 'number') return { type: 'number', minimum: p.min, maximum: p.max, description: p.label };
	if (p.type === 'color') return { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Hex colour, e.g. #c0c4cc' };
	if (p.type === 'enum') return { type: 'string', enum: [...p.options], description: p.label };
	return { type: 'string' };
}

/**
 * The JSON Schema a model fills to build a graph. One alternative per node
 * kind (anyOf), each listing exactly that kind's inputs and params, so strict
 * structured output (the xAI Responses API with strict: true) can only produce
 * well-formed nodes. Wiring and types are checked afterwards by validateGraph.
 */
export function toJsonSchema() {
	const ref = { type: ['string', 'null'], description: 'Id of the node wired in, or null.' };
	const variants = llmKinds().map((kind) => {
		const def = NODE_KINDS[kind];
		const inputProps = Object.fromEntries(def.inputs.map((p) => [p.key, { ...ref, description: `${p.label}: takes ${p.types.map(typeLabel).join(' or ')}${p.optional ? ' (optional)' : ''}.` }]));
		const paramProps = Object.fromEntries(def.params.map((p) => [p.key, paramSchema(p)]));
		return {
			type: 'object',
			description: `${def.label}: ${def.summary} Output: ${typeof def.output === 'string' && PORT_TYPES.includes(def.output) ? typeLabel(def.output) : 'same type as its inputs'}.`,
			additionalProperties: false,
			required: ['id', 'kind', 'inputs', 'params'],
			properties: {
				id: { type: 'string', pattern: NODE_ID_PATTERN },
				kind: { type: 'string', const: kind },
				inputs: { type: 'object', additionalProperties: false, required: def.inputs.map((p) => p.key), properties: inputProps },
				params: { type: 'object', additionalProperties: false, required: def.params.map((p) => p.key), properties: paramProps },
			},
		};
	});
	return {
		type: 'object',
		additionalProperties: false,
		required: ['nodes', 'outputs'],
		properties: {
			nodes: { type: 'array', minItems: 1, maxItems: LIMITS.maxNodes, items: { anyOf: variants } },
			outputs: {
				type: 'object',
				additionalProperties: false,
				required: OUTPUT_SLOTS.map((s) => s.key),
				properties: Object.fromEntries(OUTPUT_SLOTS.map((s) => [s.key, { ...ref, description: `${s.label}: takes ${s.types.map(typeLabel).join(' or ')}.` }])),
			},
		},
	};
}
