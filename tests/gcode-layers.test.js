import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LINE_KINDS, readGcode, splitInside } from '../src/gcode-layers.js';

const kind = (name) => LINE_KINDS.indexOf(name);
const FILE = `;TYPE:Custom
G28
M83
G1 X0 Y0 Z0.2
G1 X100 E10 ; purge line
;LAYER_CHANGE
;Z:0.2
;HEIGHT:0.2
G1 X10 Y10 F9000
;TYPE:Outer wall
;WIDTH:0.42
G1 X30 E1
G1 Y20 E.5
G1 X30 Y20 E-.8
;TYPE:Support
G1 X90 E1
;LAYER_CHANGE
;Z:0.4
G1 X30 Y20 Z.4
;TYPE:Sparse infill
G3 X10 Y20 I-10 J0 E1
;TYPE:Custom
G1 X0 Y0 E5
`;

describe('reading a printer file into layers', () => {
	const read = readGcode(FILE);
	const line = (n) => [...read.lines.slice(n * 8, n * 8 + 8)].map((v) => Math.round(v * 100) / 100);

	it('keeps only lines that lay plastic, and not the purge line or the end code', () => {
		expect(line(0)).toEqual([10, 10, 0.2, 30, 10, 0.2, 0.42, 0.2]);
		expect(line(1)).toEqual([30, 10, 0.2, 30, 20, 0.2, 0.42, 0.2]);
		expect([...read.kinds.slice(0, 3)]).toEqual([kind('outer'), kind('outer'), kind('support')]);
	});

	it('knows where each layer ends and how high it is', () => {
		expect(read.layers).toEqual([{ z: 0.2, end: 3 }, { z: 0.4, end: read.count }]);
	});

	it('draws an arc on its circle and lands on its end', () => {
		const arc = Array.from({ length: read.count - 3 }, (_, n) => line(n + 3));
		expect(arc.length).toBeGreaterThan(20);
		for (const [, , , x, y] of arc) expect(Math.hypot(x - 20, y - 20)).toBeCloseTo(10, 1);
		expect(Math.max(...arc.map((l) => l[4]))).toBeCloseTo(30, 0); // counterclockwise goes over the top
		expect(arc.at(-1).slice(3, 5)).toEqual([10, 20]);
	});

	it('measures the model without its supports', () => {
		expect(read.box.min.map((n) => Math.round(n * 10) / 10)).toEqual([10, 10, 0.2]);
		expect(read.box.max.map((n) => Math.round(n * 10) / 10)).toEqual([30, 20, 0.2]);
	});

	it('parts the hidden inside from the outside, layer by layer', () => {
		const { outside, inside } = splitInside(read);
		expect(outside.ends).toEqual([3, 3]);
		expect(inside.ends).toEqual([0, read.count - 3]);
		expect([...outside.lines.slice(0, 24)]).toEqual([...read.lines.slice(0, 24)]);
		expect(new Set(inside.kinds)).toEqual(new Set([kind('infill')]));
	});

	it('reads absolute extrusion, and a file with nothing in it', () => {
		const abs = readGcode(';LAYER_CHANGE\n;TYPE:Outer wall\nM82\nG92 E0\nG1 X10 E1\nG1 X20 E1\nG1 X30 E2\n');
		expect(abs.count).toBe(2); // the middle move pushes nothing
		expect(readGcode('')).toMatchObject({ count: 0, layers: [], box: null });
	});
});

describe('marking what needs support', () => {
	it('marks the underside of a table, not its feet on the bed', async () => {
		globalThis.window ??= globalThis;
		const { paintOverhangs } = await import('../src/print-preview.js');
		const top = new THREE.BoxGeometry(20, 20, 2).toNonIndexed().translate(0, 0, 11);
		const leg = new THREE.BoxGeometry(4, 4, 10).toNonIndexed().translate(0, 0, 5);
		expect(paintOverhangs(top)).toBeCloseTo(400, 3);
		expect(paintOverhangs(leg)).toBe(0);
	});
});
