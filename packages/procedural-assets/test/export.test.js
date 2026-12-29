import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';
import { Heightfield, Scatter, TerrainMesh, bakeImpostor, buildParts, convexHull, countTriangles, exportPlantGlb, exportWorldGlb, measureParts, partsToGroup, simplifyGeometry, simplifyParts, toObjZip, toStl, toUsdz } from '../src/index.js';
import { exportCopy } from '../src/formats.js';
import { toFloatAttributes } from '../src/modelops.js';
import { STRIDE } from '../src/scatter.js';
import { backwardTriangles, byId, eachTriangle, fakeRenderer, installCanvas } from './helpers.js';

after(installCanvas());

const entry = (id) => ({ id, name: byId(id).name, params: byId(id).params, seed: 's' });

/** The numbers of an accessor in a GLB, one array per element. */
function readAccessor(bytes, json, index) {
	const { bufferView, byteOffset = 0, count, componentType, type } = json.accessors[index];
	assert.equal(componentType, 5126, 'floats');
	const size = { VEC3: 3, VEC4: 4 }[type];
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const start = 20 + view.getUint32(12, true) + 8 + (json.bufferViews[bufferView].byteOffset ?? 0) + byteOffset;
	return Array.from({ length: count }, (_, i) => Array.from({ length: size }, (_, k) => view.getFloat32(start + (i * size + k) * 4, true)));
}

/** Every diffuse colour in a USDZ. */
function usdzColors(bytes) {
	const files = Object.entries(unzipSync(bytes)).filter(([name]) => name.endsWith('.usda'));
	return files.flatMap(([, data]) => [...strFromU8(data).matchAll(/diffuseColor = \(([^)]+)\)/g)].map((m) => m[1].split(',').map(Number)));
}

/** The JSON chunk of a GLB, after checking the header against the length. */
function gltf(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	assert.equal(view.getUint32(0, true), 0x46546c67);
	assert.equal(view.getUint32(8, true), bytes.length);
	return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))));
}

test('a plant becomes a GLB with one node per level and a collider', async () => {
	const lod0 = buildParts(entry('boxwood'));
	const lod1 = buildParts(entry('boxwood'), { detail: 0.5 });
	const bake = bakeImpostor(fakeRenderer(), lod1, measureParts(lod0), { size: 32 });
	const json = gltf(await exportPlantGlb({ lod0, lod1, bake }, 'Box wood!', { collider: { geometry: await convexHull(lod1), name: 'Box_wood_collider' } }));
	const root = json.nodes.find((n) => n.name === 'Box_wood');
	assert.deepEqual(root.children.map((i) => json.nodes[i].name), ['Box_wood_LOD0', 'Box_wood_LOD1', 'Box_wood_LOD2', 'Box_wood_collider']);
	assert.ok(json.images.length >= 3);
	assert.ok(json.materials.some((m) => m.alphaMode === 'MASK' && m.doubleSided));
	for (const { primitives } of json.meshes) assert.deepEqual(Object.keys(primitives[0].attributes).filter((a) => a.startsWith('_')), [], 'no wind data');
	assert.ok(lod0[0].geometry.attributes.aWind, 'the plant keeps its own');
	const single = gltf(await exportPlantGlb({ lod0 }, 'one'));
	assert.equal(single.nodes.filter((n) => /_LOD\d$/.test(n.name)).length, 1);
	assert.ok(lod0[0].material.map.image.data, 'the material has its own texture back');
});

test('a world becomes one GLB with instanced plants', async () => {
	const field = new Heightfield(60, 16);
	field.generate({ seed: 'w', amplitude: 3, scale: 20 });
	const scatter = new Scatter({ renderer: fakeRenderer(), field });
	scatter.ensurePlant(entry('boxwood'));
	const n = scatter.paint(0, 0, { plantIds: ['boxwood'] });
	assert.ok(n > 1);
	const bytes = await exportWorldGlb(scatter, new TerrainMesh(field));
	const json = gltf(bytes);
	assert.ok(json.extensionsUsed.includes('EXT_mesh_gpu_instancing'));
	const instanced = json.nodes.filter((node) => node.extensions?.EXT_mesh_gpu_instancing);
	assert.equal(instanced.length, scatter.plants.get('boxwood').lod0.length);
	const { TRANSLATION, ROTATION, SCALE } = instanced[0].extensions.EXT_mesh_gpu_instancing.attributes;
	const [positions, turns, scales] = [TRANSLATION, ROTATION, SCALE].map((a) => readAccessor(bytes, json, a));
	const { data } = scatter.plants.get('boxwood').store;
	assert.equal(positions.length, n);
	for (let i = 0; i < n; i++) {
		const [x, y, z, yaw, scale] = data.subarray(i * STRIDE);
		const near = (got, want) => got.forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 1e-4, `instance ${i}: ${got} is not ${want}`));
		near(positions[i], [x, y, z]);
		near(scales[i], [scale, scale, scale]);
		// A quaternion and its negative are the same turn.
		const sign = Math.sign(turns[i][3]) * Math.sign(Math.cos(yaw / 2)) || 1;
		near(turns[i].map((v) => v * sign), [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
	}
	for (const { primitives } of json.meshes) assert.ok(!Object.keys(primitives[0].attributes).some((a) => a.startsWith('_')), 'no wind data');
	const ground = json.meshes[json.nodes.find((node) => node.name === 'terrain').mesh];
	assert.ok('COLOR_0' in ground.primitives[0].attributes);
});

test('OBJ zips the model, its materials and the textures they name', async () => {
	const parts = buildParts(entry('boxwood'));
	const files = unzipSync(await toObjZip(partsToGroup(parts), 'Box wood'));
	const names = Object.keys(files);
	assert.ok(names.includes('Box_wood.obj') && names.includes('Box_wood.mtl'));
	const mtl = strFromU8(files['Box_wood.mtl']);
	const textures = [...mtl.matchAll(/^(?:map_\S+|norm)(?: -imfchan m)? (\S+)$/gm)].map((m) => m[1]);
	assert.ok(textures.length >= 4);
	for (const file of textures) assert.ok(names.includes(file), file);
	assert.match(mtl, /^map_d -imfchan m \S+_color\.png$/m, 'the leaves are cut out');
	const obj = strFromU8(files['Box_wood.obj']);
	const used = new Set([...obj.matchAll(/^usemtl (\S+)$/gm)].map((m) => m[1]));
	for (const name of used) assert.ok(mtl.includes(`newmtl ${name}\n`), name);
	assert.match(obj, /^mtllib Box_wood\.mtl$/m);
});

test('USDZ is a zip that starts with the scene, and grass keeps its colour', async () => {
	const files = unzipSync(await toUsdz(partsToGroup(buildParts(entry('boxwood'))), 'box'));
	assert.match(Object.keys(files)[0], /\.usda$/);
	assert.ok(Object.keys(files).some((f) => f.endsWith('.png')));
	const grass = partsToGroup(buildParts(entry('meadow-grass')));
	const wheat = partsToGroup(buildParts(entry('wheat')).filter((p) => p.name === 'blades'));
	const [[green], [yellow]] = [usdzColors(await toUsdz(grass, 'grass')), usdzColors(await toUsdz(wheat, 'wheat'))];
	assert.ok(green[1] > green[2] && green[1] < 0.9, String(green));
	assert.notDeepEqual(green, yellow);
	const both = usdzColors(await toUsdz(new THREE.Group().add(grass, wheat), 'both')).map(String);
	assert.ok(both.includes(String(green)) && both.includes(String(yellow)), 'also next to each other, although they share a material');
});

test('STL holds each triangle once, in millimetres and Z up', async () => {
	const parts = buildParts(entry('boulder'));
	const bytes = await toStl(partsToGroup(parts), 'rock');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const count = view.getUint32(80, true);
	assert.equal(count, countTriangles(parts));
	let top = -Infinity;
	for (let i = 0; i < count; i++) for (let v = 0; v < 3; v++) top = Math.max(top, view.getFloat32(84 + i * 50 + 12 + v * 12 + 8, true));
	assert.ok(Math.abs(top - measureParts(parts).height * 1000) < 1);
});

test('the export copy bakes transforms, also for quantized attributes, and mirrors two-sided materials', () => {
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([0, 0, 0, 32767, 0, 0, 0, 32767, 0]), 3, true));
	g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
	const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
	mesh.position.x = 5;
	mesh.scale.setScalar(3);
	const [front, back] = exportCopy(mesh, 'q').children;
	assert.deepEqual([0, 1, 2].map((i) => Math.round(front.geometry.attributes.position.getX(i))), [5, 8, 5]);
	assert.deepEqual([0, 1, 2].map((i) => Math.round(back.geometry.attributes.position.getX(i))), [5, 5, 8]);
	assert.equal(back.geometry.attributes.normal.getZ(0), -1);
	assert.ok(g.attributes.position.array instanceof Int16Array, 'the original is untouched');
});

test('a mirrored mesh keeps its outside out', () => {
	for (const source of [new THREE.BoxGeometry(), new THREE.BoxGeometry().toNonIndexed()]) {
		const mesh = new THREE.Mesh(source, new THREE.MeshStandardMaterial());
		mesh.scale.x = -2;
		const [{ geometry }] = exportCopy(mesh, 'm').children;
		assert.deepEqual(backwardTriangles(geometry), { bad: 0, total: 12 });
		const { position } = geometry.attributes;
		const v = (i) => new THREE.Vector3().fromBufferAttribute(position, i);
		let volume = 0;
		eachTriangle(geometry, (a, b, c) => (volume += v(a).dot(v(b).cross(v(c))) / 6));
		assert.ok(Math.abs(volume - 2) < 1e-6, String(volume));
	}
});

test('meshes these formats cannot hold are refused, hidden ones skipped', () => {
	const g = new THREE.BoxGeometry();
	const m = new THREE.MeshStandardMaterial();
	assert.throws(() => exportCopy(new THREE.Mesh(g, [m, m]), 'x'), TypeError);
	assert.throws(() => exportCopy(new THREE.InstancedMesh(g, m, 2), 'x'), TypeError);
	const group = new THREE.Group().add(new THREE.Mesh(g, m));
	group.visible = false;
	assert.equal(exportCopy(group, 'x').children.length, 0);
});

test('simplifying keeps the shape at fewer triangles', async () => {
	const g = toFloatAttributes(new THREE.SphereGeometry(1, 64, 48));
	const [{ geometry: low }] = await simplifyParts([{ name: 's', geometry: g }], 0.25);
	assert.ok(low.index.count < g.index.count * 0.35);
	const used = Array.from(low.index.array, (i) => g.attributes.position.getY(i));
	assert.ok(Math.max(...used) > 0.95 && Math.min(...used) < -0.95);
	const plain = new THREE.SphereGeometry(1, 16, 12).toNonIndexed();
	const { index } = await simplifyGeometry(plain, 0.5);
	assert.ok(index.count < plain.attributes.position.count * 0.75, `${index.count} of ${plain.attributes.position.count}`);
	assert.equal(plain.index, null, 'the original is untouched');
	// The same sphere with its position and normal in one buffer.
	const { position, normal } = g.attributes;
	const buffer = new THREE.InterleavedBuffer(new Float32Array(Array.from({ length: position.count }, (_, i) => [...position.array.subarray(i * 3, i * 3 + 3), ...normal.array.subarray(i * 3, i * 3 + 3)]).flat()), 6);
	const interleaved = new THREE.BufferGeometry().setIndex(g.index);
	interleaved.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
	interleaved.setAttribute('normal', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
	assert.deepEqual((await simplifyGeometry(interleaved, 0.25)).index.array, low.index.array);
});

test('a convex hull contains the part and stays small', async () => {
	const parts = buildParts(entry('boulder'));
	const hull = await convexHull(parts);
	const triangles = (hull.index ? hull.index.count : hull.attributes.position.count) / 3;
	assert.ok(triangles > 3 && triangles <= 600, String(triangles));
	hull.computeBoundingBox();
	const { max } = measureParts(parts).box;
	assert.ok(hull.boundingBox.max.distanceTo(max) < 0.1 * max.length());
});
