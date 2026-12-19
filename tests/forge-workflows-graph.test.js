// Forge Workflows graph core: preflight, topological scheduling, For Each
// expansion, connection rules, signatures and the portable JSON format.

import { describe, expect, it } from 'vitest';
import {
	WORKFLOW_KIND,
	blockingIssues,
	buildPlan,
	canConnect,
	connect,
	parseWorkflow,
	preflight,
	pruneInvalidEdges,
	removeNodes,
	serializeWorkflow,
	stepSignature,
	topoSort,
} from '../src/forge-workflows/graph.js';
import { NODE_TYPES, nodeUnavailable } from '../src/forge-workflows/node-types.js';
import { TEMPLATES, instantiateTemplate } from '../src/forge-workflows/templates.js';

const T = NODE_TYPES;
const img = (n) => ({ url: `https://three.ws/forge-uploads/test-${n}.png`, name: `photo-${n}.png` });

function wf(nodes, edges = []) {
	return {
		kind: WORKFLOW_KIND,
		version: 1,
		name: 'Test',
		nodes: nodes.map(([id, type, x = 0, y = 0, params = {}]) => ({ id, type, x, y, params: { ...defaults(type), ...params } })),
		edges: edges.map(([from, fromPort, to, toPort], i) => ({ id: `e${i}`, from: { node: from, port: fromPort }, to: { node: to, port: toPort } })),
	};
}

function defaults(type) {
	const out = {};
	for (const p of T[type].params || []) if (p.default !== undefined) out[p.id] = JSON.parse(JSON.stringify(p.default));
	return out;
}

const keys = (issues) => issues.map((i) => i.key);

describe('preflight', () => {
	it('reports an empty canvas and nothing else', () => {
		const issues = preflight(wf([]), T);
		expect(keys(issues)).toEqual(['empty']);
	});

	it('passes a complete text to rig to export chain', () => {
		const w = wf(
			[
				['p', 'prompt', 0, 0, { text: 'a brass lantern' }],
				['g', 'generate', 200],
				['r', 'rig', 400],
				['x', 'export', 600],
			],
			[
				['p', 'text', 'g', 'prompt'],
				['g', 'mesh', 'r', 'mesh'],
				['r', 'mesh', 'x', 'mesh'],
			],
		);
		expect(blockingIssues(preflight(w, T))).toEqual([]);
	});

	it('flags a missing required input once, naming the port', () => {
		const w = wf([['g', 'generate'], ['x', 'export']], [['g', 'mesh', 'x', 'mesh']]);
		const issues = preflight(w, T);
		const missing = issues.filter((i) => i.key.includes(':missing:'));
		expect(missing).toHaveLength(1);
		expect(missing[0]).toMatchObject({ nodeId: 'g', level: 'error' });
		expect(missing[0].message).toMatch(/Prompt/);
	});

	it('treats the optional hint port on image generation as optional', () => {
		const w = wf(
			[
				['i', 'image', 0, 0, { images: [img(1)] }],
				['g', 'generate', 200, 0, { mode: 'image' }],
				['v', 'preview', 400],
			],
			[
				['i', 'image', 'g', 'image'],
				['g', 'mesh', 'v', 'mesh'],
			],
		);
		expect(blockingIssues(preflight(w, T))).toEqual([]);
	});

	it('runs node validators: empty prompt, missing photo, bad GLB link', () => {
		const w = wf([
			['p', 'prompt'],
			['i', 'image'],
			['m', 'loadMesh', 0, 0, { url: 'http://insecure.example/model.glb' }],
		]);
		const msgs = preflight(w, T).map((i) => i.message).join('\n');
		expect(msgs).toMatch(/write a prompt/);
		expect(msgs).toMatch(/upload a photo/);
		expect(msgs).toMatch(/https:\/\//);
	});

	it('flags a type mismatch on an imported edge', () => {
		const w = wf(
			[
				['i', 'image', 0, 0, { images: [img(1)] }],
				['r', 'rig'],
			],
			[['i', 'image', 'r', 'mesh']],
		);
		expect(keys(preflight(w, T))).toContain('e0:type');
	});

	it('detects a cycle', () => {
		const w = wf(
			[
				['a', 'remesh'],
				['b', 'rig'],
			],
			[
				['a', 'mesh', 'b', 'mesh'],
				['b', 'mesh', 'a', 'mesh'],
			],
		);
		expect(keys(preflight(w, T))).toContain('cycle');
	});

	it('warns (does not block) when a For Each has nothing after it', () => {
		const w = wf([['f', 'forEach', 0, 0, { images: [img(1)] }]]);
		const issues = preflight(w, T);
		expect(issues.find((i) => i.key === 'f:empty-body')?.level).toBe('warning');
		expect(blockingIssues(issues)).toEqual([]);
	});

	it('rejects a nested For Each and a node fed by two loops', () => {
		const nested = wf(
			[
				['f1', 'forEach', 0, 0, { mode: 'text', prompts: 'a\nb' }],
				['f2', 'forEach', 0, 0, { mode: 'text', prompts: 'c' }],
				['g', 'generate'],
			],
			[
				['f1', 'item', 'g', 'prompt'],
				['f2', 'item', 'g', 'prompt'],
			],
		);
		expect(keys(preflight(nested, T))).toContain('g:two-loops');
	});

	it('uses live context: an unconfigured engine blocks, a down engine warns', () => {
		const catalog = { backends: [{ id: 'eng-a', label: 'Engine A', configured: false }, { id: 'eng-b', label: 'Engine B', configured: true, user_images: true }] };
		const make = (engine) =>
			wf(
				[
					['p', 'prompt', 0, 0, { text: 'chair' }],
					['g', 'generate', 200, 0, { engine }],
				],
				[['p', 'text', 'g', 'prompt']],
			);
		expect(blockingIssues(preflight(make('eng-a'), T, { catalog })).map((i) => i.nodeId)).toContain('g');
		const down = preflight(make('eng-b'), T, { catalog, health: { 'eng-b': { status: 'down' } } });
		expect(blockingIssues(down)).toEqual([]);
		expect(down.some((i) => i.level === 'warning' && /down/.test(i.message))).toBe(true);
	});

	it('runs a triangle Repair-and-simplify or Simplify-only Remesh without the remesh worker, and names what the rest need', () => {
		// api/forge-remesh.js optimizes a GLB in process for triangle full and
		// simplify; only quads, low-poly, repair and convert go to workers/remesh.
		const tools = { remesh: { label: 'Optimize and Game-Ready export', available: false } };
		const chain = (params) =>
			wf(
				[
					['l', 'loadMesh', 0, 0, { url: 'https://three.ws/avatars/fox.glb' }],
					['s', 'remesh', 200, 0, params],
					['v', 'preview', 400, 0],
				],
				[
					['l', 'mesh', 's', 'mesh'],
					['s', 'mesh', 'v', 'mesh'],
				],
			);
		const ctx = { catalog: { backends: [], tools } };
		expect(blockingIssues(preflight(chain({ mode: 'triangle', operation: 'full' }), T, ctx))).toEqual([]);
		expect(blockingIssues(preflight(chain({ mode: 'triangle', operation: 'simplify' }), T, ctx))).toEqual([]);
		for (const [params, needs] of [
			[{ mode: 'quad' }, 'Quads'],
			[{ mode: 'lowpoly' }, 'Low-poly'],
			[{ mode: 'triangle', operation: 'repair' }, 'Repair only'],
			[{ mode: 'triangle', operation: 'convert' }, 'Convert only'],
		]) {
			const blocking = blockingIssues(preflight(chain(params), T, ctx));
			expect(blocking.map((i) => i.nodeId), needs).toEqual(['s']);
			expect(blocking[0].message, needs).toBe(`Remesh: ${needs} needs the remesh worker, which three.ws does not have right now. Pick Triangles with Repair and simplify or Simplify only, which run without it.`);
		}
		// The palette offers Remesh, since its default settings run.
		expect(nodeUnavailable(T.remesh, ctx)).toBe(false);
		expect(nodeUnavailable(T.gameready, ctx)).toBe(true);
	});

	it('blocks a step whose editing tool the server says it cannot run, before any generation is spent', () => {
		// The live catalog's tools map (api/_lib/forge-tool-availability.js), as
		// production answered it on 2026-12-08: no rig, remesh, segment or stylize worker.
		const tools = {
			rig: { label: 'Auto-rig', available: false },
			remesh: { label: 'Optimize and Game-Ready export', available: false },
			segment: { label: 'Segment into parts', available: false },
			stylize: { label: 'Stylize', available: false },
		};
		const chain = (step) =>
			wf(
				[
					['p', 'prompt', 0, 0, { text: 'a knight' }],
					['g', 'generate', 200, 0],
					['s', step, 400, 0],
					['v', 'preview', 600, 0],
				],
				[
					['p', 'text', 'g', 'prompt'],
					['g', 'mesh', 's', 'mesh'],
					['s', 'mesh', 'v', 'mesh'],
				],
			);
		// Remesh with its default settings runs without the worker (next test).
		for (const step of ['rig', 'segment', 'stylize', 'gameready']) {
			const blocking = blockingIssues(preflight(chain(step), T, { catalog: { backends: [], tools } }));
			expect(blocking.map((i) => i.nodeId), step).toEqual(['s']);
			expect(blocking[0].message, step).toMatch(/cannot run on three\.ws right now/);
			expect(blocking[0].message, step).toMatch(/Remove this step/);
			// The node card drops the "Label: " prefix (editor.js paintIssues), so the
			// part it keeps must still say the step cannot run.
			expect(blocking[0].message.replace(/^[^:]+:\s*/, ''), step).toMatch(/^this step cannot run on three\.ws right now/);
		}
		// An available tool, an unknown tool and a catalog that did not load all stay runnable.
		expect(blockingIssues(preflight(chain('rig'), T, { catalog: { backends: [], tools: { rig: { available: true } } } }))).toEqual([]);
		expect(blockingIssues(preflight(chain('rig'), T, { catalog: { backends: [], tools: {} } }))).toEqual([]);
		expect(blockingIssues(preflight(chain('rig'), T, { catalog: null }))).toEqual([]);
	});

	it('blocks a Modly engine until Modly is connected with a downloaded model', () => {
		const w = wf(
			[
				['i', 'image', 0, 0, { images: [img(1)] }],
				['g', 'generate', 200, 0, { mode: 'image', engine: 'modly', modlyModel: 'm1' }],
			],
			[['i', 'image', 'g', 'image']],
		);
		expect(blockingIssues(preflight(w, T, {})).length).toBe(1);
		expect(blockingIssues(preflight(w, T, { modly: { models: [{ id: 'm1', name: 'M1', downloaded: false }] } })).length).toBe(1);
		expect(blockingIssues(preflight(w, T, { modly: { models: [{ id: 'm1', name: 'M1', downloaded: true }] } }))).toEqual([]);
	});

	it('every template passes preflight once its inputs are filled', () => {
		for (const t of TEMPLATES) {
			const w = instantiateTemplate(t.id);
			for (const n of w.nodes) {
				if (n.type === 'image') n.params.images = [img(1)];
				if (n.type === 'forEach') n.params.images = [img(1), img(2)];
			}
			expect(blockingIssues(preflight(w, T, { signedIn: true })), t.id).toEqual([]);
		}
	});
});

describe('topoSort', () => {
	it('orders dependencies first and breaks ties by canvas position', () => {
		const w = wf(
			[
				['x', 'export', 600, 200],
				['v', 'preview', 600, 0],
				['g', 'generate', 200],
				['p', 'prompt', 0],
			],
			[
				['p', 'text', 'g', 'prompt'],
				['g', 'mesh', 'v', 'mesh'],
				['g', 'mesh', 'x', 'mesh'],
			],
		);
		expect(topoSort(w)).toEqual({ order: ['p', 'g', 'v', 'x'], cycle: [] });
	});

	it('returns the nodes it could not place when there is a cycle', () => {
		const w = wf(
			[
				['p', 'prompt'],
				['a', 'remesh'],
				['b', 'rig'],
			],
			[
				['a', 'mesh', 'b', 'mesh'],
				['b', 'mesh', 'a', 'mesh'],
			],
		);
		const { order, cycle } = topoSort(w);
		expect(order).toEqual(['p']);
		expect(cycle.sort()).toEqual(['a', 'b']);
	});
});

describe('buildPlan and For Each expansion', () => {
	const batch = () =>
		wf(
			[
				['f', 'forEach', 0, 0, { mode: 'text', prompts: 'chair\ntable\n\nlamp' }],
				['g', 'generate', 200],
				['v', 'preview', 400, 0],
				['s', 'save', 400, 200],
			],
			[
				['f', 'item', 'g', 'prompt'],
				['g', 'mesh', 'v', 'mesh'],
				['g', 'mesh', 's', 'mesh'],
			],
		);

	it('replays the loop body once per item, skipping blank prompt lines', () => {
		const { steps } = buildPlan(batch(), T);
		expect(steps.map((s) => `${s.nodeId}${s.iter}`)).toEqual(['f0', 'g0', 'v0', 's0', 'f1', 'g1', 'v1', 's1', 'f2', 'g2', 'v2', 's2']);
	});

	it('runs a shared non-loop input before the loop block', () => {
		const w = wf(
			[
				['f', 'forEach', 0, 0, { images: [img(1), img(2)] }],
				['hint', 'prompt', 0, 300, { text: 'clean studio lighting' }],
				['g', 'generate', 200, 0, { mode: 'image' }],
			],
			[
				['f', 'item', 'g', 'image'],
				['hint', 'text', 'g', 'prompt'],
			],
		);
		const { steps, owner } = buildPlan(w, T);
		expect(steps[0]).toEqual({ nodeId: 'hint', iter: null });
		expect(steps.slice(1).map((s) => `${s.nodeId}${s.iter}`)).toEqual(['f0', 'g0', 'f1', 'g1']);
		expect(owner.get('g')).toBe('f');
		expect(owner.has('hint')).toBe(false);
	});

	it('emits no body steps for a loop with zero items', () => {
		const w = wf(
			[
				['f', 'forEach', 0, 0, { mode: 'text', prompts: '' }],
				['g', 'generate', 200],
			],
			[['f', 'item', 'g', 'prompt']],
		);
		expect(buildPlan(w, T).steps).toEqual([]);
	});
});

describe('connection rules', () => {
	const base = () =>
		wf([
			['p', 'prompt', 0, 0, { text: 'x' }],
			['i', 'image', 0, 200, { images: [img(1)] }],
			['g', 'generate', 200],
			['r', 'rig', 400],
		]);

	it('rejects mismatched types with a readable reason', () => {
		const res = canConnect(base(), T, { node: 'i', port: 'image' }, { node: 'r', port: 'mesh' });
		expect(res.ok).toBe(false);
		expect(res.reason).toMatch(/takes a 3D model, not an image/);
	});

	it('rejects self links and cycles', () => {
		let w = base();
		w = connect(w, T, { node: 'g', port: 'mesh' }, { node: 'r', port: 'mesh' }).workflow;
		expect(canConnect(w, T, { node: 'r', port: 'mesh' }, { node: 'r', port: 'mesh' }).ok).toBe(false);
		const loop = wf(
			[
				['a', 'remesh'],
				['b', 'rig'],
			],
			[['a', 'mesh', 'b', 'mesh']],
		);
		expect(canConnect(loop, T, { node: 'b', port: 'mesh' }, { node: 'a', port: 'mesh' }).reason).toMatch(/For Each/);
	});

	it('replaces an existing link into the same input', () => {
		let w = base();
		w = connect(w, T, { node: 'p', port: 'text' }, { node: 'g', port: 'prompt' }).workflow;
		const p2 = { id: 'p2', type: 'prompt', x: 0, y: 400, params: { text: 'y' } };
		w = { ...w, nodes: [...w.nodes, p2] };
		w = connect(w, T, { node: 'p2', port: 'text' }, { node: 'g', port: 'prompt' }).workflow;
		const into = w.edges.filter((e) => e.to.node === 'g' && e.to.port === 'prompt');
		expect(into).toHaveLength(1);
		expect(into[0].from.node).toBe('p2');
	});

	it('prunes links whose port changed type after a param edit', () => {
		let w = base();
		w = connect(w, T, { node: 'p', port: 'text' }, { node: 'g', port: 'prompt' }).workflow;
		w = connect(w, T, { node: 'i', port: 'image' }, { node: 'g', port: 'prompt' }).workflow;
		expect(w.edges).toHaveLength(1);
		const imageMode = { ...w, nodes: w.nodes.map((n) => (n.id === 'g' ? { ...n, params: { ...n.params, mode: 'image' } } : n)) };
		const linked = connect(imageMode, T, { node: 'i', port: 'image' }, { node: 'g', port: 'image' }).workflow;
		expect(pruneInvalidEdges(linked, T).edges).toHaveLength(2);
		const backToText = { ...linked, nodes: linked.nodes.map((n) => (n.id === 'g' ? { ...n, params: { ...n.params, mode: 'text' } } : n)) };
		expect(pruneInvalidEdges(backToText, T).edges.map((e) => e.to.port)).toEqual(['prompt']);
	});

	it('removing nodes removes their links', () => {
		let w = base();
		w = connect(w, T, { node: 'p', port: 'text' }, { node: 'g', port: 'prompt' }).workflow;
		w = connect(w, T, { node: 'g', port: 'mesh' }, { node: 'r', port: 'mesh' }).workflow;
		expect(removeNodes(w, ['g']).edges).toEqual([]);
	});
});

describe('stepSignature', () => {
	const chain = (text, filename = 'a') =>
		wf(
			[
				['p', 'prompt', 0, 0, { text }],
				['g', 'generate', 200],
				['x', 'export', 400, 0, { filename }],
			],
			[
				['p', 'text', 'g', 'prompt'],
				['g', 'mesh', 'x', 'mesh'],
			],
		);
	const sig = (w, id, iter = null) => stepSignature(w, T, id, iter, buildPlan(w, T));

	it('changes downstream when an upstream param changes', () => {
		expect(sig(chain('chair'), 'g')).not.toBe(sig(chain('table'), 'g'));
		expect(sig(chain('chair'), 'x')).not.toBe(sig(chain('table'), 'x'));
	});

	it('ignores params marked signatureExclude', () => {
		expect(sig(chain('chair', 'one'), 'x')).toBe(sig(chain('chair', 'two'), 'x'));
	});

	it('differs per loop item', () => {
		const w = wf(
			[
				['f', 'forEach', 0, 0, { mode: 'text', prompts: 'chair\ntable' }],
				['g', 'generate', 200],
			],
			[['f', 'item', 'g', 'prompt']],
		);
		expect(sig(w, 'g', 0)).not.toBe(sig(w, 'g', 1));
	});
});

describe('serialization', () => {
	it('round-trips a template through JSON', () => {
		const w = instantiateTemplate('text-rig-export');
		const back = parseWorkflow(serializeWorkflow(w, T), T);
		expect(back.nodes).toEqual(w.nodes.map((n) => ({ ...n, x: Math.round(n.x), y: Math.round(n.y) })));
		expect(back.edges).toEqual(w.edges);
		expect(back.name).toBe(w.name);
	});

	it('gives every template instance fresh ids', () => {
		const a = instantiateTemplate('batch-save');
		const b = instantiateTemplate('batch-save');
		const ids = new Set(a.nodes.map((n) => n.id));
		expect(b.nodes.some((n) => ids.has(n.id))).toBe(false);
	});

	it('rejects files that are not workflows with a readable error', () => {
		expect(() => parseWorkflow('{nope', T)).toThrow(/not valid JSON/);
		expect(() => parseWorkflow({ kind: 'other' }, T)).toThrow(/not a Forge workflow/);
		expect(() => parseWorkflow({ kind: WORKFLOW_KIND, version: 99, nodes: [], edges: [] }, T)).toThrow(/newer version/);
		expect(() => parseWorkflow({ kind: WORKFLOW_KIND, version: 1, nodes: [{ id: 'a', type: 'teleport' }], edges: [] }, T)).toThrow(/unknown type/);
		expect(() => parseWorkflow({ kind: WORKFLOW_KIND, version: 1, nodes: [{ id: 'a', type: 'constructor' }], edges: [] }, T)).toThrow(/unknown type/);
		expect(() => parseWorkflow({ kind: WORKFLOW_KIND, version: 1, nodes: [{ id: 'a', type: 'toString' }], edges: [] }, T)).toThrow(/unknown type/);
		expect(() => parseWorkflow({ kind: WORKFLOW_KIND, version: 1, nodes: [{ id: 'a', type: 'rig' }, { id: 'a', type: 'rig' }], edges: [] }, T)).toThrow(/duplicate id/);
	});

	it('fills defaults and drops links to missing nodes on import', () => {
		const w = parseWorkflow(
			{
				kind: WORKFLOW_KIND,
				version: 1,
				name: '  ',
				nodes: [{ id: 'g', type: 'generate', x: 'left' }],
				edges: [{ id: 'e', from: { node: 'ghost', port: 'text' }, to: { node: 'g', port: 'prompt' } }],
			},
			T,
		);
		expect(w.name).toBe('Imported workflow');
		expect(w.nodes[0]).toMatchObject({ x: 0, y: 0, params: { mode: 'text', engine: 'auto', tier: 'draft' } });
		expect(w.edges).toEqual([]);
	});

	it('replaces an oversized or non-string link id from a file with a fresh short one', () => {
		const file = JSON.stringify({
			kind: WORKFLOW_KIND,
			version: 1,
			nodes: [
				{ id: 'p', type: 'prompt', params: { text: 'a robot' } },
				{ id: 'g', type: 'generate', params: {} },
				{ id: 'q', type: 'prompt', params: { text: 'b' } },
				{ id: 'h', type: 'generate', params: {} },
			],
			edges: [
				{ id: 'e'.repeat(5000), from: { node: 'p', port: 'text' }, to: { node: 'g', port: 'prompt' } },
				{ id: { evil: true }, from: { node: 'q', port: 'text' }, to: { node: 'h', port: 'prompt' } },
			],
		});
		const w = parseWorkflow(file, T);
		expect(w.edges).toHaveLength(2);
		for (const e of w.edges) {
			expect(typeof e.id).toBe('string');
			expect(e.id.length).toBeLessThanOrEqual(80);
		}
	});

	it('drops unexpected fields from an imported file instead of carrying them into a run', () => {
		const hostile = JSON.stringify({
			kind: WORKFLOW_KIND,
			version: 1,
			name: 'x'.repeat(500),
			script: 'alert(1)',
			nodes: [
				{
					id: 'g',
					type: 'generate',
					x: 1e308,
					y: -Infinity,
					onRun: 'fetch("https://evil.example")',
					params: {
						mode: 'teleport',
						tier: 'ultra',
						engine: 'x'.repeat(5000),
						backend: 'paid_lane',
						__proto__: { polluted: true },
						constructor: { prototype: { polluted: true } },
					},
				},
				{ id: 'r', type: 'remesh', params: { targetFaces: '99999999', textureSize: 'huge', extra: [1, 2, 3] } },
				{ id: 'p', type: 'prompt', params: { text: 'y'.repeat(5000) } },
				{ id: 'i', type: 'image', params: { images: [{ url: 'javascript:alert(1)', name: 'a' }, { url: 'https://three.ws/a.png', name: 7, extra: 1 }, 'nope'] } },
				{ id: 'x', type: 'export', params: { autoDownload: 'yes', filename: { evil: true } } },
			],
			edges: [{ id: 'e', from: { node: 'p', port: 'text', evil: 1 }, to: { node: 'g', port: 'prompt' }, handler: 'x' }],
		});
		const w = parseWorkflow(hostile, T);
		expect(Object.keys(w).sort()).toEqual(['edges', 'kind', 'name', 'nodes', 'version']);
		expect(w.name.length).toBeLessThanOrEqual(120);
		for (const n of w.nodes) {
			expect(Object.keys(n).sort()).toEqual(['id', 'params', 'type', 'x', 'y']);
			const declared = new Set(T[n.type].params.map((p) => p.id));
			for (const k of Object.keys(n.params)) expect(declared.has(k)).toBe(true);
			expect(Math.abs(n.x)).toBeLessThanOrEqual(100000);
			expect(Math.abs(n.y)).toBeLessThanOrEqual(100000);
		}
		const g = w.nodes.find((n) => n.id === 'g').params;
		expect(g.mode).toBe('text');
		expect(g.tier).toBe('draft');
		expect(g.engine).toBe('auto');
		expect(g).not.toHaveProperty('backend');
		expect({}.polluted).toBeUndefined();
		expect(Object.prototype.hasOwnProperty.call(g, '__proto__')).toBe(false);

		const r = w.nodes.find((n) => n.id === 'r').params;
		expect(r.targetFaces).toBe(500000);
		expect(r.textureSize).toBe(defaults('remesh').textureSize);
		expect(r).not.toHaveProperty('extra');

		expect(w.nodes.find((n) => n.id === 'p').params.text.length).toBe(1000);
		expect(w.nodes.find((n) => n.id === 'i').params.images).toEqual([{ url: 'https://three.ws/a.png', name: 'photo' }]);
		const x = w.nodes.find((n) => n.id === 'x').params;
		expect(x.autoDownload).toBe(true);
		expect(x.filename).toBe(defaults('export').filename);
		expect(w.edges).toEqual([{ id: 'e', from: { node: 'p', port: 'text' }, to: { node: 'g', port: 'prompt' } }]);
	});

	it('keeps every value a real template saved, so sanitizing never changes a legitimate file', () => {
		for (const t of TEMPLATES) {
			const w = instantiateTemplate(t.id);
			const back = parseWorkflow(serializeWorkflow(w, T), T);
			expect(back.nodes.map((n) => n.params)).toEqual(w.nodes.map((n) => n.params));
		}
	});
});

describe('execution order', () => {
	it('every template orders each link source before its target', () => {
		for (const t of TEMPLATES) {
			const w = instantiateTemplate(t.id);
			const { order, cycle } = topoSort(w);
			expect(cycle).toEqual([]);
			expect(order).toHaveLength(w.nodes.length);
			const at = new Map(order.map((id, i) => [id, i]));
			for (const e of w.edges) expect(at.get(e.from.node)).toBeLessThan(at.get(e.to.node));
		}
	});

	it('orders a diamond so the join runs after both branches', () => {
		const w = wf(
			[
				['p', 'prompt', 0, 0, { text: 'a' }],
				['g', 'generate', 100, 0],
				['r', 'rig', 200, -100],
				['m', 'remesh', 200, 100],
				['v', 'preview', 300, -100],
				['x', 'export', 300, 100],
			],
			[
				['p', 'text', 'g', 'prompt'],
				['g', 'mesh', 'r', 'mesh'],
				['g', 'mesh', 'm', 'mesh'],
				['r', 'mesh', 'v', 'mesh'],
				['m', 'mesh', 'x', 'mesh'],
			],
		);
		expect(topoSort(w).order).toEqual(['p', 'g', 'r', 'm', 'v', 'x']);
	});
});

describe('Image nodes: port typing, preflight and the mask', () => {
	const chain = () =>
		wf(
			[
				['p', 'prompt', 0, 0, { text: 'a brass lantern' }],
				['t', 'textToImage', 200],
				['u', 'upscale', 400],
				['g', 'generate', 600, 0, { mode: 'image' }],
				['v', 'preview', 800],
			],
			[
				['p', 'text', 't', 'prompt'],
				['t', 'image', 'u', 'image'],
				['u', 'image', 'g', 'image'],
				['g', 'mesh', 'v', 'mesh'],
			],
		);

	it('wires text to Text to image, image steps to each other, and an image into Generate 3D', () => {
		expect(blockingIssues(preflight(chain(), T))).toEqual([]);
		const w = chain();
		expect(canConnect(w, T, { node: 'p', port: 'text' }, { node: 'u', port: 'image' }).reason).toMatch(/takes an image, not text/);
		expect(canConnect(w, T, { node: 'g', port: 'mesh' }, { node: 'u', port: 'image' }).ok).toBe(false);
		expect(canConnect(w, T, { node: 't', port: 'image' }, { node: 'p', port: 'text' }).ok).toBe(false);
	});

	it('gives every Image node an image output and the inputs it documents', () => {
		const ports = (type) => [(T[type].inputs || []).map((p) => `${p.id}:${p.type}${p.optional ? '?' : ''}`), T[type].outputs.map((p) => `${p.id}:${p.type}`)];
		expect(ports('textToImage')).toEqual([['prompt:text'], ['image:image']]);
		expect(ports('editImage')).toEqual([['image:image', 'prompt:text'], ['image:image']]);
		expect(ports('inpaint')).toEqual([['image:image', 'prompt:text'], ['image:image']]);
		expect(ports('upscale')).toEqual([['image:image'], ['image:image']]);
		expect(ports('guidedImage')).toEqual([['guide:image', 'image:image?', 'prompt:text'], ['image:image']]);
	});

	it('needs the Guide and the prompt on Guided image, but not the Subject', () => {
		const w = wf([['p', 'prompt', 0, 0, { text: 'knight' }], ['i', 'image', 0, 200, { images: [img(1)] }], ['q', 'guidedImage', 200]], [['p', 'text', 'q', 'prompt']]);
		const issues = blockingIssues(preflight(w, T)).map((i) => i.message);
		expect(issues).toEqual(['Guided image needs an image connected to Guide.']);
		const wired = connect(w, T, { node: 'i', port: 'image' }, { node: 'q', port: 'guide' }).workflow;
		expect(blockingIssues(preflight(wired, T))).toEqual([]);
	});

	it('blocks the Grok nodes with a Grok sentence when Grok does not serve the caller', () => {
		const w = wf([['p', 'prompt', 0, 0, { text: 'red cap' }], ['i', 'image', 0, 200, { images: [img(1)] }], ['e', 'editImage', 200], ['u', 'upscale', 200, 200]], [
			['p', 'text', 'e', 'prompt'],
			['i', 'image', 'e', 'image'],
			['i', 'image', 'u', 'image'],
		]);
		const catalog = { tools: { grok_image: { label: 'Grok image editing', available: false } } };
		const issues = blockingIssues(preflight(w, T, { catalog }));
		expect(issues.map((i) => i.nodeId)).toEqual(['e']);
		expect(issues[0].message).toMatch(/^Edit image: this step runs on Grok with your own xAI key\. Save one under Provider keys at \/dashboard\/account/);
		expect(issues[0].message).not.toMatch(/worker/);
		expect(blockingIssues(preflight(w, T, { catalog: { tools: { grok_image: { available: true } } } }))).toEqual([]);
	});

	it('asks for a painted mask on Inpaint, and screens the stored mask on import', () => {
		const w = wf([['p', 'prompt', 0, 0, { text: 'red cap' }], ['i', 'image', 0, 200, { images: [img(1)] }], ['n', 'inpaint', 200]], [
			['p', 'text', 'n', 'prompt'],
			['i', 'image', 'n', 'image'],
		]);
		expect(blockingIssues(preflight(w, T)).map((i) => i.message)).toEqual([expect.stringMatching(/^Inpaint: paint the area to change/)]);

		const mask = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
		const file = (value) => JSON.stringify({ ...w, nodes: w.nodes.map((n) => (n.id === 'n' ? { ...n, params: { mask: value } } : n)) });
		expect(parseWorkflow(file(mask), T).nodes.find((n) => n.id === 'n').params.mask).toBe(mask);
		for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', `data:image/png;base64,${'A'.repeat(700_001)}`, { x: 1 }]) {
			expect(parseWorkflow(file(bad), T).nodes.find((n) => n.id === 'n').params.mask).toBe('');
		}
	});

	it('includes the words-to-model template, runnable as it comes', () => {
		const t = instantiateTemplate('text-image-model');
		expect(t.nodes.map((n) => n.type)).toEqual(['prompt', 'textToImage', 'upscale', 'generate', 'preview']);
		expect(blockingIssues(preflight(t, T))).toEqual([]);
	});
});
