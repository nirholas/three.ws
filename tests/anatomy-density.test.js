// Tests for how dense and joined up an Anatomy machine is: the joinery pass
// that runs on a newly written spec, the advice a publisher gets, the density
// rules in the writer's guide, and the example specs the skill ships.

import { readFileSync, readdirSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';

import { joinSpec, shapeBounds, specNotes, SPARSE_PARTS } from '../src/anatomy/joinery.js';
import { normalizeSpec, SHAPE_TYPES } from '../src/anatomy/spec.js';
import { parseSpecText } from '../src/anatomy/stream.js';
import { buildShape } from '../src/anatomy/shapes.js';
import { projectDesign } from '../src/anatomy/plot.js';
import { SPEC_GUIDE, machineRequest } from '../api/_lib/anatomy/guide.js';

const box = (id, name, position, size = [1, 1, 1], extra = {}) => ({ id, name, shape: { type: 'box', size }, position, ...extra });
const spec = (parts, extra = {}) => normalizeSpec({ title: 'T', parts, ...extra }).spec;
// A frame with a plate 0.5 above it: close enough to be a slip, not a design.
const frame = box('frame', 'Main frame', [0, 0, 0], [10, 1, 4]);
const loose = box('plate', 'Top plate', [0, 1.5, 0], [6, 1, 2]);

describe('shapeBounds', () => {
	const samples = {
		box: { size: [1, 2, 3] },
		cylinder: { radiusTop: 0.4, radiusBottom: 0.9, length: 2 },
		tube: { outerRadius: 1, innerRadius: 0.5, length: 2 },
		cone: { radius: 0.7, length: 2 },
		sphere: { radius: 0.8, hemisphere: true },
		capsule: { radius: 0.3, length: 2 },
		torus: { radius: 1, tube: 0.2 },
		gear: { teeth: 24, radius: 1, thickness: 0.3 },
		rotor: { blades: 24, radius: 1.2, hubRadius: 0.3, chord: 0.2, pitch: 90, twist: 0, hubLength: 0.5 },
		lathe: { profile: [[0.2, -1], [1, 0.5], [0.4, 2]] },
		extrude: { points: [[0, 0], [2, 0], [2, 1], [0, 3]], depth: 0.4 },
		spring: { radius: 0.5, wire: 0.05, turns: 6, length: 2 },
		pipe: { path: [[0, 0, 0], [1, 2, 3]], radius: 0.1 },
	};

	it('has a sample for every shape', () => {
		expect(Object.keys(samples).sort()).toEqual([...SHAPE_TYPES].sort());
	});

	for (const [type, fields] of Object.entries(samples)) {
		for (const axis of ['x', 'y', 'z']) {
			it(`matches the drawn ${type} on ${axis}`, () => {
				const shape = spec([{ id: 'a', shape: { type, axis, ...fields } }]).parts[0].shape;
				const { fill } = buildShape(shape);
				fill.computeBoundingBox();
				const got = shapeBounds(shape);
				const slack = type === 'gear' || type === 'rotor' || type === 'pipe' || type === 'spring' ? 0.12 : 0.01;
				for (const [i, k] of ['x', 'y', 'z'].entries()) {
					expect(Math.abs(got.min[i] - fill.boundingBox.min[k])).toBeLessThan(slack);
					expect(Math.abs(got.max[i] - fill.boundingBox.max[k])).toBeLessThan(slack);
				}
				fill.dispose();
			});
		}
	}
});

describe('joinSpec', () => {
	it('adds a support from the frame into a part that hangs just off it', () => {
		const before = spec([frame, loose]);
		const { spec: after, added } = joinSpec(before);
		expect(added).toHaveLength(1);
		expect(added[0]).toMatchObject({ parent: 'frame', name: 'Support', label: false });
		expect(added[0].description).toContain('three.ws added it');
		// It starts inside one part and ends inside the other.
		const [from, to] = added[0].shape.path;
		expect(from[1]).toBeLessThan(0.5);
		expect(to[1]).toBeGreaterThan(1);
		// The written parts are untouched, and nothing is loose any more.
		expect(after.parts.slice(0, 2)).toEqual(before.parts);
		expect(joinSpec(after).added).toEqual([]);
	});

	it('writes a part the normalizer accepts unchanged', () => {
		const { spec: after } = joinSpec(spec([frame, loose]));
		const again = normalizeSpec(after);
		expect(again.warnings).toEqual([]);
		expect(again.spec.parts).toEqual(after.parts);
	});

	it('lands the support in place when the part it grows from is turned and scaled', () => {
		const { spec: after, added } = joinSpec(spec([{ ...frame, rotation: [0, 90, 0], scale: [2, 1, 1] }, loose]));
		const parent = after.parts[0];
		const m = new THREE.Matrix4().compose(
			new THREE.Vector3(...parent.position),
			new THREE.Quaternion().setFromEuler(new THREE.Euler(...parent.rotation.map((d) => (d * Math.PI) / 180))),
			new THREE.Vector3(...parent.scale),
		);
		const end = new THREE.Vector3(...added[0].shape.path[1]).applyMatrix4(m);
		expect(end.y).toBeGreaterThan(1);
		expect(Math.abs(end.x)).toBeLessThan(3);
		expect(Math.abs(end.z)).toBeLessThan(1);
	});

	it('returns the same spec when everything already touches', () => {
		const s = spec([frame, box('b', 'Block', [0, 1, 0])]);
		expect(joinSpec(s).spec).toBe(s);
	});

	it.each([
		['moving', { motion: [{ type: 'spin', axis: 'y', speed: 1 }] }],
		['repeated', { repeat: { count: 3, offset: [0, 0, 0.1] } }],
		['ghost', { style: 'ghost' }],
		['far away', { position: [0, 9, 0] }],
		['a thing that is rightly apart', { name: 'Front wheel' }],
	])('leaves a part alone when it is %s', (_why, extra) => {
		expect(joinSpec(spec([frame, { ...loose, ...extra }])).added).toEqual([]);
	});

	it('leaves a part alone when a tour step moves it', () => {
		const s = spec([frame, loose], { steps: [{ title: 'a', body: 'b', moves: { plate: { position: [0, 3, 0] } } }] });
		expect(joinSpec(s).added).toEqual([]);
	});

	it('only grows supports from structure or from the part\'s own parent', () => {
		const rod = box('rod', 'Push rod', [0, 0, 0], [10, 1, 4]);
		expect(joinSpec(spec([rod, loose])).added).toEqual([]);
		expect(joinSpec(spec([rod, { ...loose, parent: 'rod' }])).added).toHaveLength(1);
	});

	it('adds a few supports at most, and none to a machine written at full density', () => {
		const many = Array.from({ length: 12 }, (_, i) => box(`p${i}`, `Panel ${i}`, [-11 + i * 2, 1.5, 0]));
		const wide = box('frame', 'Main frame', [0, 0, 0], [30, 1, 4]);
		expect(joinSpec(spec([wide, ...many])).added).toHaveLength(8);
		const filler = (n) => Array.from({ length: n }, (_, i) => box(`q${i}`, `Block ${i}`, [0, 0, 0]));
		expect(joinSpec(spec([wide, many[0], ...filler(27)])).added).toHaveLength(1);
		expect(joinSpec(spec([wide, many[0], ...filler(28)])).added).toEqual([]);
	});
});

describe('where the joinery runs', () => {
	it('joins a machine a model has just written, and says so', () => {
		const out = parseSpecText(JSON.stringify({ title: 'T', parts: [frame, loose] }));
		expect(out.spec.parts).toHaveLength(3);
		expect(out.warnings.some((w) => w.includes('three.ws added it'))).toBe(true);
	});

	it('never touches a spec that is only normalized, as saved and published ones are', () => {
		expect(spec([frame, loose]).parts).toHaveLength(2);
	});
});

describe('specNotes', () => {
	it('names loose parts and a low part count', () => {
		const notes = specNotes(spec([frame, loose]));
		expect(notes[0]).toContain('only 2 parts');
		expect(notes[1]).toContain('plate');
	});

	it('has nothing to say about a full, joined machine', () => {
		const parts = [frame, ...Array.from({ length: SPARSE_PARTS }, (_, i) => box(`b${i}`, `Block ${i}`, [0, 0.9, 0]))];
		expect(specNotes(spec(parts))).toEqual([]);
	});
});

describe('density guidance', () => {
	it('asks for a dense, joined machine in the guide and in the request', () => {
		expect(SPEC_GUIDE).toContain('## Density');
		for (const kind of ['Piston engine', 'Jet engine or gas turbine', 'Mechanical watch', 'Pump or compressor']) expect(SPEC_GUIDE).toContain(`**${kind}`);
		expect(machineRequest('a pump')).toMatch(/^Build this machine: a pump\n\n.*at least 40 parts/);
	});

	it('gives a joined example that follows its own rules', () => {
		const snippet = /shaft end, for scale:\n\n```json\n([\s\S]*?)\n```/.exec(SPEC_GUIDE)[1];
		const { spec: s, warnings } = normalizeSpec({ title: 'T', parts: JSON.parse(`[${snippet}]`) });
		expect(warnings).toEqual([]);
		expect(specNotes(s).some((n) => n.includes('touching nothing'))).toBe(false);
	});
});

describe('example specs', () => {
	const dir = new URL('../.agents/skills/anatomy/', import.meta.url);
	const files = readdirSync(dir).filter((f) => f.endsWith('.spec.json'));

	it('ships at least two, each linked from the skill', () => {
		const skill = readFileSync(new URL('SKILL.md', dir), 'utf8');
		expect(files.length).toBeGreaterThanOrEqual(2);
		for (const f of files) expect(skill).toContain(`](${f})`);
	});

	it.each(files)('%s is valid, dense, joined up and cheap enough to draw whole', (file) => {
		const text = readFileSync(new URL(file, dir), 'utf8');
		const { spec: s, warnings } = normalizeSpec(JSON.parse(text));
		expect(warnings).toEqual([]);
		expect(s.parts.length).toBeGreaterThanOrEqual(40);
		expect(specNotes(s)).toEqual([]);
		expect(joinSpec(s).added).toEqual([]);
		// The share card stops drawing at 60,000 segments and drops the rest.
		expect(projectDesign(s).segments).toBeLessThan(55_000);
		expect(s.steps.every((step) => step.focus.length > 0)).toBe(true);
		expect(text).not.toMatch(/[\u2013\u2014]/);
	});
});
