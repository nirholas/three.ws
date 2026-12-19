// Scene Studio material graph schema (src/scene-studio/tsl-graph-schema.js):
// validation rules, the JSON Schema a model fills, and the migration that keeps
// graphs from the first (unversioned, dropdown-editor) shape loading.

import { describe, it, expect } from 'vitest';
import Ajv from 'ajv';
import {
	GRAPH_VERSION,
	LIMITS,
	NODE_KINDS,
	OUTPUT_SLOTS,
	OUTPUT_NODE_ID,
	checkWire,
	defaultNode,
	emptyGraph,
	llmKinds,
	migrateGraph,
	resolveTypes,
	toJsonSchema,
	topoOrder,
	validateGraph,
} from '../src/scene-studio/tsl-graph-schema.js';
import { PRESETS, presetGraph } from '../src/scene-studio/tsl-presets.js';

const g = (nodes, outputs = {}) => ({ version: 2, nodes, outputs: { ...emptyGraph().outputs, ...outputs } });
const nd = (id, kind, inputs = {}, params) => {
	const base = defaultNode(kind, id);
	return { ...base, inputs: { ...base.inputs, ...inputs }, params: { ...base.params, ...(params || {}) } };
};
const codes = (res) => res.errors.map((e) => e.code);

describe('validateGraph', () => {
	it('accepts every preset', () => {
		for (const p of PRESETS) {
			const res = validateGraph(p.graph);
			expect(res, p.key).toEqual({ ok: true, errors: [] });
		}
	});

	it('rejects an unknown kind and names the known ones', () => {
		const res = validateGraph(g([{ id: 'a', kind: 'voronoiSparkle', inputs: {}, params: {} }], { colorNode: 'a' }));
		expect(codes(res)).toContain('unknown_kind');
		expect(res.errors[0].message).toMatch(/Known kinds: uv, time/);
	});

	it('rejects a type mismatch: a vector3 into roughness', () => {
		const res = validateGraph(g([nd('p', 'positionWorld')], { roughnessNode: 'p' }));
		expect(codes(res)).toEqual(['type_mismatch']);
		expect(res.errors[0].message).toMatch(/Roughness takes number, but "p" gives a vector3/);
	});

	it('rejects vectors of different sizes meeting in a math node', () => {
		const res = validateGraph(g([nd('uv', 'uv'), nd('p', 'positionWorld'), nd('sum', 'add', { a: 'uv', b: 'p' })], { colorNode: 'sum' }));
		expect(codes(res)).toContain('type_mismatch');
		expect(res.errors.find((e) => e.code === 'type_mismatch').message).toMatch(/different sizes/);
	});

	it('lets a float broadcast against a vector and a colour win over vec3', () => {
		const graph = g([nd('c', 'color'), nd('p', 'positionWorld'), nd('f', 'float'), nd('m', 'mul', { a: 'p', b: 'f' }), nd('s', 'add', { a: 'm', b: 'c' })], { colorNode: 's' });
		expect(validateGraph(graph).ok).toBe(true);
		const types = resolveTypes(graph);
		expect(types.get('m')).toBe('vec3');
		expect(types.get('s')).toBe('color');
	});

	it('rejects a missing required input but not a missing optional one', () => {
		const missing = validateGraph(g([nd('f', 'float'), nd('s', 'add', { a: 'f' })], { roughnessNode: 's' }));
		expect(codes(missing)).toEqual(['missing_input']);
		const texture = nd('t', 'texture', {}, { image: 'data:image/png;base64,iVBORw0KGgo=' });
		expect(validateGraph(g([texture], { colorNode: 't' })).ok).toBe(true);
	});

	it('rejects a cycle and names the loop', () => {
		const res = validateGraph(g([nd('a', 'oneMinus', { a: 'b' }), nd('b', 'sin', { a: 'a' })], { roughnessNode: 'a' }));
		expect(codes(res)).toEqual(['cycle']);
		expect(res.errors[0].message).toMatch(/a -> b -> a|b -> a -> b/);
	});

	it('enforces the node cap and the id format', () => {
		const many = Array.from({ length: LIMITS.maxNodes + 1 }, (_, i) => nd(`f${i}`, 'float'));
		expect(codes(validateGraph(g(many, { roughnessNode: 'f0' })))).toContain('too_many_nodes');
		expect(codes(validateGraph(g([nd('has space', 'float')])))).toContain('bad_id');
		expect(codes(validateGraph(g([nd('a', 'float'), nd('a', 'float')])))).toContain('duplicate_id');
	});

	it('checks param ranges, colours and enums', () => {
		expect(codes(validateGraph(g([nd('f', 'float', {}, { value: 5000 })], { roughnessNode: 'f' })))).toEqual(['param_range']);
		expect(codes(validateGraph(g([nd('c', 'color', {}, { hex: 'red' })], { colorNode: 'c' })))).toEqual(['bad_param']);
		expect(codes(validateGraph(g([nd('uv', 'uv'), nd('ch', 'channel', { a: 'uv' }, { component: 'q' })], { roughnessNode: 'ch' })))).toEqual(['bad_param']);
	});

	it('rejects a channel the input does not have', () => {
		const res = validateGraph(g([nd('uv', 'uv'), nd('ch', 'channel', { a: 'uv' }, { component: 'z' })], { roughnessNode: 'ch' }));
		expect(res.errors[0].message).toMatch(/vector2 has no "z" component/);
	});

	it('rejects dangling references and unknown outputs', () => {
		expect(codes(validateGraph(g([nd('s', 'sin', { a: 'ghost' })], { roughnessNode: 's' })))).toEqual(['dangling_input']);
		const res = validateGraph({ version: 2, nodes: [nd('f', 'float')], outputs: { normalNode: 'f' } });
		expect(codes(res)).toContain('unknown_output');
	});

	it('requires at least one wired output', () => {
		expect(codes(validateGraph(g([nd('f', 'float')])))).toEqual(['no_output']);
		expect(validateGraph(g([nd('f', 'float')]), { requireOutput: false }).ok).toBe(true);
	});

	it('rejects garbage without throwing', () => {
		for (const bad of [null, 42, 'graph', {}, { nodes: 'x' }]) expect(validateGraph(bad).ok).toBe(false);
	});
});

describe('checkWire', () => {
	const graph = () => g([nd('c', 'color'), nd('f', 'float'), nd('uv', 'uv'), nd('m', 'mix', { a: 'c' })]);

	it('allows a colour into base color and refuses it into roughness', () => {
		expect(checkWire(graph(), 'c', OUTPUT_NODE_ID, 'colorNode').ok).toBe(true);
		const bad = checkWire(graph(), 'c', OUTPUT_NODE_ID, 'roughnessNode');
		expect(bad.ok).toBe(false);
		expect(bad.reason).toMatch(/colour cannot go into a number input/);
	});

	it('refuses a wire that closes a loop', () => {
		const loop = g([nd('a', 'sin', { a: 'f' }), nd('b', 'oneMinus', { a: 'a' }), nd('f', 'float')]);
		expect(checkWire(loop, 'b', 'a', 'a')).toMatchObject({ ok: false, reason: 'That wire would make a loop.' });
		expect(checkWire(loop, 'a', 'a', 'a').ok).toBe(false);
	});

	it('refuses a vector2 next to a colour in the same mix', () => {
		const res = checkWire(graph(), 'uv', 'm', 'b');
		expect(res.ok).toBe(false);
		expect(res.reason).toMatch(/different sizes/);
	});
});

describe('migrateGraph (graphs from the first, unversioned list editor)', () => {
	// The list editor stored <input type=number> values as strings, kept
	// inputs keyed by slot with nulls, and never wrote a version or positions.
	const v1 = {
		nodes: [
			{ id: 'n-1', kind: 'float', params: { value: '0.4' }, inputs: {} },
			{ id: 'n-2', kind: 'color', params: { hex: '#ff8800' }, inputs: {} },
			{ id: 'n-3', kind: 'clamp', params: { min: '0', max: '' }, inputs: { a: 'n-1' } },
			{ id: 'n-4', kind: 'mix', params: {}, inputs: { a: 'n-2', b: 'deleted-node', t: 'n-3' } },
		],
		outputs: { colorNode: 'n-4', emissiveNode: null, roughnessNode: 'n-3', metalnessNode: 'gone', opacityNode: null },
	};

	it('upgrades to the current version with numbers as numbers', () => {
		const m = migrateGraph(v1);
		expect(m.version).toBe(GRAPH_VERSION);
		expect(m.nodes[0].params.value).toBe(0.4);
		expect(m.nodes[2].params).toEqual({ min: 0, max: 1 });
	});

	it('drops references to deleted nodes instead of keeping them dangling', () => {
		const m = migrateGraph(v1);
		expect(m.nodes[3].inputs).toEqual({ a: 'n-2', b: null, t: 'n-3' });
		expect(m.outputs.metalnessNode).toBeNull();
	});

	it('keeps an old graph that was complete fully valid after migration', () => {
		const complete = { nodes: v1.nodes.slice(0, 3), outputs: { roughnessNode: 'n-3' } };
		expect(validateGraph(migrateGraph(complete)).ok).toBe(true);
	});

	it('keeps positions and the output card position, and survives junk', () => {
		const m = migrateGraph({ nodes: [{ id: 'a', kind: 'uv', x: 10, y: 20 }], outputs: {}, ui: { output: { x: 400, y: 30 } } });
		expect(m.nodes[0]).toMatchObject({ x: 10, y: 20 });
		expect(m.ui.output).toEqual({ x: 400, y: 30 });
		expect(migrateGraph(null)).toEqual(emptyGraph());
	});

	it('is idempotent on current graphs', () => {
		const p = presetGraph('glowing-stripes');
		expect(migrateGraph(migrateGraph(p))).toEqual(migrateGraph(p));
	});
});

describe('toJsonSchema', () => {
	const schema = toJsonSchema();
	const ajv = new Ajv({ strict: false, allErrors: true });
	const check = ajv.compile(schema);
	const forModel = (graph) => ({ nodes: graph.nodes.map(({ id, kind, inputs, params }) => ({ id, kind, inputs, params })), outputs: graph.outputs });

	it('accepts every preset as a model would write it', () => {
		for (const p of PRESETS) expect(check(forModel(p.graph)), JSON.stringify(check.errors)).toBe(true);
	});

	it('has one alternative per model-usable kind and leaves the texture out', () => {
		const variants = schema.properties.nodes.items.anyOf;
		expect(variants.map((v) => v.properties.kind.const)).toEqual(llmKinds());
		expect(llmKinds()).not.toContain('texture');
	});

	it('meets the strict structured-output rules: every object closed, every property required', () => {
		const walk = (s, path) => {
			if (Array.isArray(s)) return s.forEach((x, i) => walk(x, `${path}[${i}]`));
			if (!s || typeof s !== 'object') return;
			if (s.type === 'object' && s.properties) {
				expect(s.additionalProperties, path).toBe(false);
				expect([...s.required].sort(), path).toEqual(Object.keys(s.properties).sort());
			}
			for (const v of [s.anyOf, s.items, ...Object.values(s.properties || {})]) if (v) walk(v, path);
			for (const key of ['anyOf', 'oneOf', 'allOf', 'enum']) if (s[key]) expect(s[key].length, `${path}.${key}`).toBeGreaterThan(0);
		};
		walk(schema, 'root');
	});

	it('rejects a param outside its range and an extra field', () => {
		const bad = forModel(presetGraph('brushed-metal'));
		bad.nodes[1].params.y = 99999;
		expect(check(bad)).toBe(false);
		const extra = forModel(presetGraph('brushed-metal'));
		extra.nodes[0].colour = 'red';
		expect(check(extra)).toBe(false);
	});

	it('lists every output slot', () => {
		expect(Object.keys(schema.properties.outputs.properties)).toEqual(OUTPUT_SLOTS.map((s) => s.key));
	});
});

describe('topoOrder', () => {
	it('puts every input before the node that reads it', () => {
		const graph = presetGraph('triplanar-ground');
		const order = topoOrder(graph);
		const at = new Map(order.map((id, i) => [id, i]));
		for (const node of graph.nodes) for (const src of Object.values(node.inputs)) if (src) expect(at.get(src)).toBeLessThan(at.get(node.id));
		expect(order).toHaveLength(graph.nodes.length);
	});
});

describe('node kinds', () => {
	it('every kind has a label, a group and a known output rule', () => {
		for (const [key, def] of Object.entries(NODE_KINDS)) {
			expect(def.label, key).toBeTruthy();
			expect(def.group, key).toBeTruthy();
			expect(/^(float|vec2|vec3|color|texture|widest|same:[a-z]+)$/.test(def.output), key).toBe(true);
		}
	});
});

// Review findings, 2026-12-19: kind names that live on Object.prototype, the
// reserved output id, and error text that echoed unbounded input.
describe('hostile graph input', () => {
	it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('treats kind "%s" as unknown instead of throwing', (kind) => {
		const raw = { version: 2, nodes: [{ id: 'a', kind }], outputs: { colorNode: 'a' } };
		expect(() => migrateGraph(raw)).not.toThrow();
		const res = validateGraph(raw);
		expect(res.ok).toBe(false);
		expect(res.errors.map((e) => e.code)).toContain('unknown_kind');
		expect(NODE_KINDS[kind]).toBeUndefined();
	});

	it('reserves the output card id', () => {
		const res = validateGraph({ version: 2, nodes: [{ id: OUTPUT_NODE_ID, kind: 'color', inputs: {}, params: { hex: '#ff0000' } }], outputs: { colorNode: OUTPUT_NODE_ID } });
		expect(res.ok).toBe(false);
		expect(res.errors[0].code).toBe('reserved_id');
	});

	it('keeps error messages short when the input is huge', () => {
		const kind = 'x'.repeat(20_000);
		const res = validateGraph({ version: 2, nodes: [{ id: 'a', kind }, { id: 'b', kind: 'oneMinus', inputs: { a: 'y'.repeat(20_000) } }], outputs: {} });
		for (const e of res.errors) expect(e.message.length, e.code).toBeLessThan(1200);
	});
});
