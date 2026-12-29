import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ENV, MATERIAL_FAMILIES, buildParts, generatePbr, mapToPng, materialSampler, paintBark, paintFoliageCard, paintFrondCard, paintSpotCard, pbrMaterial, seamlessFromPixels, terrainMaterial, updateSunView } from '../src/index.js';
import { barkMaterial, leafMaterial } from '../src/materials.js';
import { heightToNormal } from '../src/textures.js';
import { byId, installCanvas } from './helpers.js';

const canvasTest = (name, fn) =>
	test(name, async (t) => {
		const undo = installCanvas();
		try {
			await fn(t);
		} finally {
			undo();
		}
	});

test('every family repeats exactly in both directions, also with odd settings', () => {
	const points = [
		[0.013, 0.021],
		[0.31, 0.77],
		[0.5, 0.5],
		[0.93, 0.08],
	];
	for (const family of MATERIAL_FAMILIES) {
		const variants = [family.defaults];
		for (const ctrl of family.schema) {
			if (ctrl.type !== 'range') continue;
			for (const at of [0, 0.37, 0.71, 1]) variants.push({ ...family.defaults, [ctrl.key]: ctrl.min + (ctrl.max - ctrl.min) * at });
		}
		for (const params of variants) {
			const sample = materialSampler(family.id, params, 't');
			const flat = (u, v) => sample(u, v).flat();
			for (const [u, v] of points) {
				const here = flat(u, v);
				for (const [du, dv] of [
					[1, 0],
					[0, 1],
					[-2, 0],
					[0, -2],
				]) {
					flat(u + du, v + dv).forEach((value, i) => assert.ok(Math.abs(value - here[i]) < 1e-6, `${family.id} ${JSON.stringify(params)} at ${u}, ${v}`));
				}
			}
		}
	}
});

test('generated maps have the right size and unit normals facing out', () => {
	const size = 64;
	for (const { id, defaults } of MATERIAL_FAMILIES) {
		const maps = generatePbr(id, defaults, 'test', size);
		for (const k of ['albedo', 'normal', 'roughness', 'ao', 'height']) assert.equal(maps[k].length, size * size * 4, `${id}.${k}`);
		for (let i = 0; i < maps.normal.length; i += 4) {
			const [x, y, z] = [0, 1, 2].map((k) => maps.normal[i + k] / 127.5 - 1);
			assert.ok(Math.hypot(x, y, z) > 0.95 && z > 0, id);
		}
	}
	const m = pbrMaterial(generatePbr('bricks', {}, 'a', 16), { tiling: 3 });
	assert.equal(m.map.repeat.x, 3);
	assert.equal(m.map.colorSpace, THREE.SRGBColorSpace);
	assert.equal(m.normalMap.colorSpace, THREE.NoColorSpace);
});

test('concrete form lines are grooves', () => {
	const { defaults } = MATERIAL_FAMILIES.find((f) => f.id === 'concrete');
	const height = (rows, u, v) => materialSampler('concrete', { ...defaults, rows }, 'f')(u, v)[0];
	for (const u of [0.1, 0.42, 0.83]) {
		assert.ok(height(4, u, 0.25) < height(0, u, 0.25) - 0.01, 'lower on a line');
		assert.equal(height(4, u, 0.125), height(0, u, 0.125), 'unchanged between lines');
	}
});

test('bad families and sizes are refused', () => {
	assert.throws(() => generatePbr('lava', {}), RangeError);
	for (const size of [0, 3, 1.5, 1e9, NaN]) assert.throws(() => generatePbr('bricks', {}, 's', size), RangeError);
	const photo = new Uint8ClampedArray(16 * 16 * 4);
	assert.throws(() => seamlessFromPixels(photo, 16, 16, { size: 33 }), RangeError);
	assert.throws(() => seamlessFromPixels(photo, 4000, 4000), RangeError);
});

test('a photo becomes a tile whose opposite edges match', () => {
	const w = 96;
	const h = 80;
	const rgba = new Uint8ClampedArray(w * h * 4);
	// A hard gradient both ways: the worst case for a seam.
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set([(x / w) * 255, (y / h) * 255, 40, 255], (y * w + x) * 4);
	const size = 64;
	const { albedo } = seamlessFromPixels(rgba, w, h, { size, blend: 0.25 });
	let across = 0;
	let down = 0;
	for (let i = 0; i < size; i++) {
		across += Math.abs(albedo[(i * size + size - 1) * 4] - albedo[i * size * 4]) / size;
		down += Math.abs(albedo[((size - 1) * size + i) * 4 + 1] - albedo[i * 4 + 1]) / size;
	}
	assert.ok(across < 12 && down < 12, `${across}, ${down}`);
});

test('bark needs no canvas and tiles', () => {
	const size = 256;
	for (const type of ['furrowed', 'plated', 'smooth', 'birch', 'cherry', 'fibrous', 'palm', 'cactus', 'stem', 'flesh']) {
		const { map, normalMap } = paintBark(type, '#705040', 's', size);
		assert.equal(map.image.data.length, size * size * 4, type);
		assert.equal(map.wrapT, THREE.RepeatWrapping);
		const { data } = map.image;
		const line = (at) => Array.from({ length: size * 4 }, (_, i) => data[at(i >> 2) * 4 + (i % 4)]);
		for (const [name, lineAt] of [
			['rows', (y) => line((x) => y * size + x)],
			['columns', (x) => line((y) => y * size + x)],
		]) {
			const diff = (a, b) => lineAt(a).reduce((s, v, i) => s + Math.abs(v - lineAt(b)[i]), 0);
			// The step across the seam is like the steps next to it.
			const beside = Math.max(diff(size - 2, size - 1), diff(0, 1));
			assert.ok(diff(size - 1, 0) <= beside * 2, `${type}: ${name}`);
		}
		assert.ok(normalMap.image.data.some((v) => v !== normalMap.image.data[0]));
	}
	assert.throws(() => paintSpotCard('#ffffff', 's'), /browser canvas/);
});

test('a normal map leans away from a step in height', () => {
	const data = new Uint8Array(8 * 8 * 4);
	for (let y = 0; y < 8; y++) for (let x = 4; x < 8; x++) data[(y * 8 + x) * 4] = 255;
	const n = heightToNormal({ data, width: 8, height: 8 }, 2);
	const flat = n.data ?? n;
	assert.ok(flat[(3 * 8 + 4) * 4] < 100, 'x points away from the higher side');
	assert.ok(flat[(3 * 8 + 1) * 4 + 2] > 250, 'flat ground points straight up');
	// Higher in the lower half of the picture, so the slope faces up, along +v.
	data.fill(0);
	data.fill(255, 4 * 8 * 4);
	const { data: down } = heightToNormal({ data, width: 8, height: 8 }, 2);
	assert.ok(down[(4 * 8 + 3) * 4 + 1] > 155, 'y points away from the higher side, up in the picture');
});

/** The columns that hold opaque pixels in the lowest and highest third of a card. */
function opaqueSpan(texture) {
	const { data, width, height } = texture.image;
	let left = width;
	let right = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (data[(y * width + x) * 4 + 3] < 128) continue;
			left = Math.min(left, x);
			right = Math.max(right, x);
		}
	}
	return { left: left / width, right: right / width };
}

canvasTest('leaf and frond cards paint a cut-out with a normal map', () => {
	for (const layout of ['single', 'cluster', 'twig', 'spray', 'needles']) {
		const card = paintFoliageCard({ layout, profile: 'oak', count: 5, leafColor: '#4a6f2a', stemColor: '#6a4a2a', seed: 's', season: 'summer' });
		const alpha = card.map.image.data.filter((_, i) => i % 4 === 3);
		assert.ok(alpha.some((a) => a > 250) && alpha.some((a) => a === 0), layout);
		assert.equal(card.normalMap.image.data.length, card.map.image.data.length);
	}
	const frond = paintFrondCard({ kind: 'fern', profile: 'pinna', leafColor: '#5a8a2e', season: 'autumn', seed: 's', count: 18 });
	assert.ok(frond.map.image.data.some((v, i) => i % 4 === 3 && v > 250));
});

canvasTest('a painted leaf has the colour it was given', () => {
	for (const leafColor of ['#2a4a2c', '#f2b8c9', '#4a6f2a']) {
		const { map } = paintFoliageCard({ layout: 'single', profile: 'elliptic', leafColor, stemColor: leafColor, colorVariance: 0, seed: 's', season: 'summer' });
		const { data } = map.image;
		const sum = [0, 0, 0];
		let n = 0;
		for (let i = 0; i < data.length; i += 4) {
			if (data[i + 3] < 250) continue;
			for (let k = 0; k < 3; k++) sum[k] += data[i + k];
			n++;
		}
		const want = [1, 3, 5].map((k) => parseInt(leafColor.slice(k, k + 2), 16));
		sum.forEach((v, k) => assert.ok(Math.abs(v / n - want[k]) < 30, `${leafColor}: painted ${sum.map((c) => Math.round(c / n))}`));
	}
});

canvasTest('no black hides in the transparent part of a card, where mipmaps would find it', () => {
	const { map } = paintFoliageCard({ layout: 'needles', leafColor: '#2a4a2c', stemColor: '#6a4a2a', seed: 's', season: 'summer' });
	const { data } = map.image;
	let black = 0;
	for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 20) black++;
	// The canvas rounds the colour of its faintest edge texels, some to black.
	assert.ok(black < (data.length / 4) * 0.002, `${black} black texels`);
});

canvasTest('a cluster of one leaf stands upright', () => {
	for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
		const { map } = paintFoliageCard({ layout: 'cluster', profile: 'elliptic', count: 1, leafColor: '#4a6f2a', stemColor: '#6a4a2a', seed, season: 'summer' });
		const { left, right } = opaqueSpan(map);
		assert.ok(Math.abs((left + right) / 2 - 0.5) < 0.08, `${seed}: ${left} to ${right}`);
	}
});

canvasTest('a custom picture replaces the leaf and shapes its normal map without ctx.filter', () => {
	const picture = document.createElement('canvas');
	picture.width = picture.height = 32;
	const ctx = picture.getContext('2d');
	ctx.fillStyle = '#ff0000';
	ctx.fillRect(8, 0, 16, 32);
	ctx.fillStyle = '#400000';
	ctx.fillRect(14, 0, 4, 32);
	Object.defineProperty(Object.getPrototypeOf(ctx), 'filter', { configurable: true, get: () => 'none', set: () => assert.fail('ctx.filter is not available in Safari') });
	const { map, normalMap } = paintFoliageCard({ layout: 'single', profile: 'oak', leafColor: '#00ff00', stemColor: '#6a4a2a', seed: 's', season: 'summer', image: picture });
	const opaque = [];
	for (let i = 0; i < map.image.data.length; i += 4) if (map.image.data[i + 3] > 250) opaque.push(i);
	assert.ok(opaque.length > 100);
	assert.ok(opaque.filter((i) => map.image.data[i] > map.image.data[i + 1]).length > opaque.length * 0.9, 'red like the picture');
	assert.ok(opaque.some((i) => Math.abs(normalMap.image.data[i] - 128) > 20), 'the dark vein shows in the relief');
});

canvasTest('speckled cards tile: they are wrapped around stems and caps', () => {
	for (const seed of ['a', 'b', 'c']) {
		const tex = paintSpotCard('#c8261c', seed, 40, '#ffffff');
		const { data, width: w, height: h } = tex.image;
		const at = (x, y) => data[(y * w + x) * 4 + 1];
		const seams = { u: 0, v: 0 };
		const inner = { u: 0, v: 0 };
		for (let i = 0; i < w; i++) {
			seams.u += Math.abs(at(0, i % h) - at(w - 1, i % h));
			seams.v += Math.abs(at(i, 0) - at(i, h - 1));
		}
		for (let k = 1; k < w; k++) {
			let u = 0;
			let v = 0;
			for (let i = 0; i < w; i++) {
				u += Math.abs(at(k, i) - at(k - 1, i));
				v += Math.abs(at(i, k) - at(i, k - 1));
			}
			inner.u = Math.max(inner.u, u);
			inner.v = Math.max(inner.v, v);
		}
		assert.ok(seams.u <= inner.u && seams.v <= inner.v, `${seed}: ${JSON.stringify({ seams, inner })}`);
	}
});

canvasTest('mapToPng writes the first row of the map at the top', async () => {
	const size = 4;
	const bytes = new Uint8Array(size * size * 4).fill(255);
	for (let x = 0; x < size; x++) bytes.set([10, 20, 30, 255], x * 4);
	const png = await mapToPng(bytes, size);
	assert.deepEqual([...png.subarray(1, 4)], [...'PNG'].map((c) => c.charCodeAt(0)));
	const { loadImage, createCanvas } = await import('@napi-rs/canvas');
	const ctx = createCanvas(size, size).getContext('2d');
	ctx.drawImage(await loadImage(Buffer.from(png)), 0, 0);
	assert.deepEqual([...ctx.getImageData(0, 0, 1, 1).data], [10, 20, 30, 255]);
	assert.deepEqual([...ctx.getImageData(0, 3, 1, 1).data], [255, 255, 255, 255]);
});

/** The shader source three.js would compile, after the material's own patch. */
function patched(material, lib) {
	const shader = { uniforms: {}, vertexShader: THREE.ShaderLib[lib].vertexShader, fragmentShader: THREE.ShaderLib[lib].fragmentShader };
	material.onBeforeCompile(shader);
	return shader;
}

test('the shader patches find every place they change in this three.js version', () => {
	const tex = new THREE.Texture();
	const leaf = leafMaterial({ map: tex, normalMap: tex });
	assert.equal(leaf.alphaToCoverage, false, 'it hides thin leaves at a distance');
	const { vertexShader, fragmentShader, uniforms } = patched(leaf, 'physical');
	assert.equal(uniforms.uSnow, ENV.uSnow);
	assert.match(vertexShader, /aWind\.x/);
	assert.match(fragmentShader, /tbn\[2\] \*= faceDirection/);
	assert.match(fragmentShader, /uSunDirView/);
	assert.match(fragmentShader, /fsWorldN/);
	assert.match(patched(leaf.userData.depth, 'depth').vertexShader, /aWind\.x/);
	assert.doesNotMatch(patched(barkMaterial({ map: tex, normalMap: tex }), 'physical').fragmentShader, /faceDirection/);
	const ground = patched(terrainMaterial(), 'physical');
	assert.match(ground.vertexShader, /vFsWorld = /);
	assert.match(ground.fragmentShader, /uGrassDry/);
	// GLSL leaves smoothstep undefined when its edges are not in order.
	for (const source of [fragmentShader, ground.fragmentShader]) {
		for (const [, a, b] of source.matchAll(/smoothstep\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,/g)) assert.ok(Number(a) < Number(b), `smoothstep(${a}, ${b})`);
	}
});

test('updateSunView turns the sun direction into view space', () => {
	const camera = new THREE.PerspectiveCamera();
	camera.position.set(0, 0, 5);
	camera.rotation.y = Math.PI / 2;
	camera.updateMatrixWorld();
	updateSunView(camera, new THREE.Vector3(-1, 0, 0));
	// The camera looks along -X, so the sun is straight ahead.
	assert.ok(ENV.uSunDirView.value.distanceTo(new THREE.Vector3(0, 0, -1)) < 1e-6);
});

canvasTest('building the same plant twice paints it once', () => {
	const entry = { ...byId('daisy'), seed: 'cache' };
	const a = buildParts(entry);
	const b = buildParts(entry, { detail: 0.5 });
	assert.deepEqual(a.map((p) => p.material.uuid), b.map((p) => p.material.uuid));
	assert.notEqual(buildParts({ ...entry, seed: 'other' }).find((p) => p.name === 'petals').material, a.find((p) => p.name === 'petals').material);
});
