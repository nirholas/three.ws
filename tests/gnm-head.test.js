// Parity of the in-browser GNM Head model (src/gnm/*) with Google's own Python
// implementation. tests/_fixtures/gnm-head-reference.json is written by
// scripts/gnm/dump_reference.py from gnm/shape/gnm_numpy.py and
// gnm/shape/semantic_sampler.py; the model data is the committed browser pack
// public/gnm/gnm-head-v3.bin (scripts/gnm/convert.py).

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGnmAsset } from '../src/gnm/asset.js';
import { GnmHead, axisAngleToMatrix, matrixToAxisAngle, eulerDegreesToAxisAngle } from '../src/gnm/model.js';
import { GnmSampler } from '../src/gnm/sampler.js';
import { PCG64, seedSequenceState } from '../src/gnm/rng.js';

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('./_fixtures/gnm-head-reference.json', import.meta.url)), 'utf8'));

let asset;
beforeAll(async () => {
	const file = readFileSync(fileURLToPath(new URL('../public/gnm/gnm-head-v3.bin', import.meta.url)));
	asset = await parseGnmAsset(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
}, 60_000);

describe('GNM pack', () => {
	it('carries the full v3.0 model and its license', () => {
		const { header } = asset;
		expect(header.model).toMatchObject({ name: 'GNM Head', version: '3.0', license: 'Apache-2.0' });
		expect(header.counts).toEqual({ vertices: 17821, triangles: 35324, joints: 4, identity: 253, expression: 383 });
		expect(header.jointNames).toEqual(['neck', 'head', 'left_eye', 'right_eye']);
		// Quantisation stays far under a tenth of a millimetre even at |c| = 3 everywhere.
		expect(header.quantization.identity.max_vertex_error_m).toBeLessThan(1e-4);
		expect(header.quantization.expression.max_vertex_error_m).toBeLessThan(1e-4);
	});

	it('rejects a file that is not a GNM pack', async () => {
		await expect(parseGnmAsset(new Uint8Array(64).buffer)).rejects.toThrow(/bad magic/);
	});
});

describe('NumPy random stream', () => {
	it('matches SeedSequence, PCG64 and the ziggurat normal draw for draw', () => {
		for (const c of fixture.rng) {
			expect(seedSequenceState(c.seed, 8)).toEqual(c.seedSequence);
			const raw = new PCG64(c.seed);
			expect(c.rawUint64.map(() => raw.nextUint64().toString())).toEqual(c.rawUint64);
			const g = new PCG64(c.seed);
			for (const n of c.normals) expect(g.standardNormal()).toBe(n);
		}
	});
});

describe('semantic sampler', () => {
	it('reproduces the Python sampler outputs for the same seed', () => {
		const sampler = new GnmSampler(asset);
		for (const c of fixture.sampler) {
			const out = sampler[c.op](...c.args, c.seed);
			expect(out.length).toBe(c.out.length);
			let maxErr = 0;
			c.out.forEach((v, i) => (maxErr = Math.max(maxErr, Math.abs(v - out[i]))));
			expect(maxErr, `${c.op} seed ${c.seed}`).toBeLessThan(1e-5);
		}
	});

	it('refuses weights the Python sampler refuses', () => {
		const sampler = new GnmSampler(asset);
		expect(() => sampler.blendExpressions([['happy', 0]], 1)).toThrow(/cannot be 0/);
		expect(() => sampler.blendExpressions([['happy', -1]], 1)).toThrow(/negative/);
		expect(() => sampler.sampleIdentity('female', 'martian', 1)).toThrow(/Unknown ethnicity/);
	});
});

describe('forward pass', () => {
	it('matches gnm_numpy within the quantisation budget (0.1 mm)', () => {
		const head = new GnmHead(asset);
		const pick = fixture.forward.vertexIndices;
		for (const [i, c] of fixture.forward.cases.entries()) {
			const out = head.evaluate(c);
			let maxErr = 0;
			pick.forEach((vi, k) => {
				for (let a = 0; a < 3; a++) maxErr = Math.max(maxErr, Math.abs(out[vi * 3 + a] - c.vertices[k * 3 + a]));
			});
			expect(maxErr, `case ${i}`).toBeLessThan(1e-4);
		}
	});

	it('reuses cached blendshape sums without changing the result', () => {
		const head = new GnmHead(asset);
		const [a, b] = fixture.forward.cases.slice(1, 3);
		const direct = new GnmHead(asset).evaluate({ ...a, expression: b.expression });
		head.evaluate(a);
		const cached = head.evaluate({ ...a, expression: b.expression });
		expect(Array.from(cached)).toEqual(Array.from(direct));
	});

	it('builds a seam-split render topology covering every triangle', () => {
		const head = new GnmHead(asset);
		const topo = head.renderTopology();
		expect(topo.index.length).toBe(35324 * 3);
		expect(topo.groups.map((g) => `${g.component}:${g.layer}`)).toEqual([
			'skin:surface',
			'left_eye:surface',
			'left_eye:cornea',
			'right_eye:surface',
			'right_eye:cornea',
			'upper_teeth_and_gums:surface',
			'lower_teeth_and_gums:surface',
			'tongue:surface',
		]);
		const detail = (name) => head.vertexDetailNames.indexOf(name);
		expect(topo.detail.filter((d) => d === detail('irises') || d === detail('pupils')).length).toBeGreaterThan(0);
		expect(topo.groups.reduce((s, g) => s + g.count, 0)).toBe(topo.index.length);
		expect(Math.max(...topo.source)).toBe(17820);
	});
});

describe('rotation helpers', () => {
	it('round-trips axis-angle through a matrix', () => {
		for (const v of [[0.3, -0.2, 0.1], [0, 1.5, 0], [Math.PI - 1e-3, 0, 0], [0, 0, 0]]) {
			const back = matrixToAxisAngle(axisAngleToMatrix(...v));
			back.forEach((x, i) => expect(x).toBeCloseTo(v[i], 6));
		}
	});

	it('turns pure yaw into a rotation about +Y', () => {
		const [x, y, z] = eulerDegreesToAxisAngle(30, 0, 0);
		expect(x).toBeCloseTo(0, 9);
		expect(y).toBeCloseTo(Math.PI / 6, 9);
		expect(z).toBeCloseTo(0, 9);
	});
});
