// Stand-ins so the browser parts run in Node: a real 2D canvas from
// @napi-rs/canvas, and a renderer that only records what it was asked to do.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as napi from '@napi-rs/canvas';
import { SPECIES, buildParts, countTriangles, disposeParts, measureParts, trimCache, buildTree, buildGrass, buildFlower, buildFern, buildMushroom, buildCactus, buildSucculent, buildRock } from '../src/index.js';

export const byId = (id) => SPECIES.find((s) => s.id === id);

const BUILDERS = { tree: buildTree, bush: buildTree, palm: buildTree, grass: buildGrass, flower: buildFlower, fern: buildFern, mushroom: buildMushroom, cactus: buildCactus, succulent: buildSucculent, rock: buildRock };

/** [name, geometry] pairs of one species. */
export function geometriesOf(params, seed = 's', options) {
	return Object.entries(BUILDERS[params.kind](params, seed, options)).filter(([, g]) => g?.isBufferGeometry);
}

/** Calls fn(a, b, c) with the vertex indices of each triangle. */
export function eachTriangle(geometry, fn) {
	const { index } = geometry;
	const count = index ? index.count : geometry.attributes.position.count;
	for (let i = 0; i < count; i += 3) fn(...[i, i + 1, i + 2].map((k) => (index ? index.getX(k) : k)));
}

/** How many triangles are wound against their own vertex normals. */
export function backwardTriangles(geometry) {
	const { position, normal } = geometry.attributes;
	const v = (attr, i) => new THREE.Vector3().fromBufferAttribute(attr, i);
	let bad = 0;
	let total = 0;
	eachTriangle(geometry, (a, b, c) => {
		const face = v(position, b).sub(v(position, a)).cross(v(position, c).sub(v(position, a)));
		if (face.length() < 1e-12) return;
		total++;
		if (face.dot(v(normal, a).add(v(normal, b)).add(v(normal, c))) < 0) bad++;
	});
	return { bad, total };
}

/**
 * The rims of holes: every edge with a triangle on one side only, with its
 * height `y`. Vertices at the same place count as one.
 */
export function openEdges(geometry) {
	const { position } = geometry.attributes;
	const key = (i) => [position.getX(i), position.getY(i), position.getZ(i)].map((v) => Math.round(v * 2000)).join();
	const edges = new Map();
	eachTriangle(geometry, (...tri) => {
		for (let k = 0; k < 3; k++) {
			const [a, b] = [tri[k], tri[(k + 1) % 3]];
			if (key(a) === key(b)) continue;
			const edge = [key(a), key(b)].sort().join('|');
			edges.set(edge, { count: (edges.get(edge)?.count ?? 0) + 1, y: position.getY(a) });
		}
	});
	return [...edges.values()].filter((e) => e.count === 1);
}

/** Mean red, green and blue of the opaque texels of a texture, 0 to 255. */
export function meanColor(texture) {
	const { data } = texture.image;
	const sum = [0, 0, 0];
	let n = 0;
	for (let i = 0; i < data.length; i += 4) {
		if (data[i + 3] < 250) continue;
		for (let k = 0; k < 3; k++) sum[k] += data[i + k];
		n++;
	}
	return sum.map((v) => v / n);
}

/** Puts a canvas, Path2D and FileReader on globalThis; returns an undo. */
export function installCanvas() {
	const names = ['document', 'Path2D', 'HTMLCanvasElement', 'ImageData', 'FileReader'];
	const before = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
	const values = {
		document: { createElement: () => napi.createCanvas(1, 1) },
		Path2D: napi.Path2D,
		HTMLCanvasElement: napi.createCanvas(1, 1).constructor,
		ImageData: napi.ImageData,
		FileReader: class {
			readAsArrayBuffer(blob) {
				blob.arrayBuffer().then((buffer) => {
					this.result = buffer;
					this.onloadend?.();
				});
			}
		},
	};
	for (const name of names) Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
	return () => {
		names.forEach((name, i) => (before[i] ? Object.defineProperty(globalThis, name, before[i]) : delete globalThis[name]));
	};
}

/** A renderer that fills every target with one RGBA colour and calls `onRender`. */
export function fakeRenderer({ onRender = () => {}, maxTextureSize = 8192, pixel = [128, 128, 128, 128] } = {}) {
	const state = { target: null, color: new THREE.Color(0x123456), alpha: 0.5 };
	return {
		state,
		capabilities: { maxTextureSize },
		toneMapping: THREE.ACESFilmicToneMapping,
		getRenderTarget: () => state.target,
		setRenderTarget: (t) => (state.target = t),
		getClearColor: (c) => c.copy(state.color),
		getClearAlpha: () => state.alpha,
		setClearColor(color, alpha) {
			state.color.set(color);
			state.alpha = alpha;
		},
		clear() {},
		render: onRender,
		readRenderTargetPixels: (target, x, y, w, h, out) => out.forEach((_, i) => (out[i] = pixel[i % 4])),
	};
}

const seasons = ['spring', 'summer', 'autumn', 'winter'];

/** One test per preset. Painting them is slow, so two files share the work. */
export function testPresets(presets) {
	const undo = installCanvas();
	after(undo);
	for (const [i, { id, params }] of presets.entries()) {
		test(`${id} becomes textured parts, no dearer at the low level`, () => {
			const e = { params, seed: 's' };
			const season = seasons[i % 4];
			const parts = buildParts(e, { season });
			const low = buildParts(e, { season, detail: 0.5 });
			const m = measureParts(parts);
			assert.ok(m.height > 0.01 && m.radius > 0.01);
			assert.ok(countTriangles(low) <= countTriangles(parts));
			assert.deepEqual(low.map((p) => p.material), parts.map((p) => p.material), 'both levels share their materials');
			if (params.kind === 'building') assert.deepEqual(parts.map((p) => p.name), ['walls', 'roof', 'glass', 'trim']);
			disposeParts([...parts, ...low]);
			trimCache(new Set(), 0);
		});
	}
}
