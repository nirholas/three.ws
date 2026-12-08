/**
 * Game-ready packaging (api/_lib/gameready-package.js): every engine preset is
 * checked for the conventions it sets, and the shaping is checked by reading
 * the written GLB back.
 *
 * The static fixture is built here with gltf-transform: a box that sits off the
 * origin, under a scaled parent node, with a base colour texture in WebP and a
 * metal/roughness texture whose values are known, which is everything a raw
 * generator output gets wrong. The rigged fixture is the real
 * public/animations/robotexpressive.glb (skinned, 14 animations).
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { unzipSync, strFromU8 } from 'fflate';
import {
	ENGINE_PRESETS,
	ENGINE_IDS,
	assetBaseName,
	assetNames,
	pivotTransform,
	shapeGameReady,
	assemblePackage,
	inspectGlb,
	verifyFbx,
	convexHull,
} from '../../api/_lib/gameready-package.js';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

// A subdivided box (so simplification has something to remove) of size
// 2 x 1 x 4, centred at (5, 3, -2) in its own space, under a parent node scaled
// by 0.5 and moved by (10, 10, 10).
function boxGeometry(segments) {
	const positions = [];
	const uvs = [];
	const normals = [];
	const indices = [];
	const faces = [
		{ n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
		{ n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
		{ n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
		{ n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
		{ n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
		{ n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
	];
	const half = [1, 0.5, 2];
	const centre = [5, 3, -2];
	for (const f of faces) {
		const start = positions.length / 3;
		for (let j = 0; j <= segments; j++) {
			for (let i = 0; i <= segments; i++) {
				const a = (i / segments) * 2 - 1;
				const b = (j / segments) * 2 - 1;
				const p = [0, 1, 2].map((k) => centre[k] + (f.n[k] + f.u[k] * a + f.v[k] * b) * half[k]);
				positions.push(...p);
				normals.push(...f.n);
				uvs.push(i / segments, j / segments);
			}
		}
		for (let j = 0; j < segments; j++) {
			for (let i = 0; i < segments; i++) {
				const a = start + j * (segments + 1) + i;
				const b = a + 1;
				const c = a + segments + 1;
				const d = c + 1;
				indices.push(a, b, d, a, d, c);
			}
		}
	}
	return { positions, normals, uvs, indices };
}

async function staticFixture({ webp = true } = {}) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const g = boxGeometry(16);
	const prim = doc.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.positions)).setBuffer(buffer))
		.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(new Float32Array(g.normals)).setBuffer(buffer))
		.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(g.uvs)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(g.indices)).setBuffer(buffer));
	const colour = await sharp({ create: { width: 64, height: 32, channels: 3, background: { r: 200, g: 40, b: 40 } } })[webp ? 'webp' : 'png']().toBuffer();
	// glTF metal/roughness: G = roughness 0.8 (204), B = metallic 0.4 (102).
	const mr = await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 0, g: 204, b: 102 } } }).png().toBuffer();
	if (webp) doc.createExtension(ALL_EXTENSIONS.find((e) => e.EXTENSION_NAME === 'EXT_texture_webp'));
	const material = doc.createMaterial('whatever_the_generator_called_it')
		.setBaseColorTexture(doc.createTexture('tex0').setImage(new Uint8Array(colour)).setMimeType(webp ? 'image/webp' : 'image/png'))
		.setMetallicRoughnessTexture(doc.createTexture('tex1').setImage(new Uint8Array(mr)).setMimeType('image/png'))
		.setMetallicFactor(1)
		.setRoughnessFactor(1);
	prim.setMaterial(material);
	const mesh = doc.createMesh('mesh').addPrimitive(prim);
	const child = doc.createNode('mesh').setMesh(mesh);
	const parent = doc.createNode('world').setScale([0.5, 0.5, 0.5]).setTranslation([10, 10, 10]).addChild(child);
	doc.createScene('scene').addChild(parent);
	return Buffer.from(await io.writeBinary(doc));
}

async function readBack(bytes) {
	return io.readBinary(new Uint8Array(bytes));
}

const RIGGED = readFileSync(new URL('../../public/animations/robotexpressive.glb', import.meta.url));

let STATIC;
let STATIC_PNG;
beforeAll(async () => {
	STATIC = await staticFixture();
	STATIC_PNG = await staticFixture({ webp: false });
});

describe('engine presets', () => {
	it('offers exactly the four presets the page lists', () => {
		expect(ENGINE_IDS).toEqual(['unity', 'unreal', 'godot', 'gltf']);
	});

	it('Unity: Y-up centimetre FBX, LOD group, collider node, metallic/smoothness packing', () => {
		const p = ENGINE_PRESETS.unity;
		expect(p.mainFormat).toBe('fbx');
		expect(p.fbxEngine).toBe('unity');
		expect(p.up).toBe('+Y');
		expect(p.front).toBe('+Z');
		expect(p.units).toBe('cm');
		expect(p.lodRatios).toEqual([1, 0.5, 0.25]);
		expect(p.lodLayout).toBe('lod-group');
		expect(p.collision).toBe('collider-node');
		expect(p.packing).toBe('metallic-smoothness');
		const n = assetNames('GoKart', 'unity');
		expect([n.root, n.lod(0), n.lod(2), n.collider, n.material(0, 1), n.texture('BaseColor'), n.mainFile])
			.toEqual(['GoKart', 'GoKart_LOD0', 'GoKart_LOD2', 'GoKart_Collider', 'GoKart_Mat', 'GoKart_BaseColor', 'GoKart.fbx']);
	});

	it('Unreal: Z-up centimetre FBX, SM_/SK_/M_/T_ prefixes, UCX collision, ORM packing', () => {
		const p = ENGINE_PRESETS.unreal;
		expect(p.fbxEngine).toBe('unreal');
		expect(p.up).toBe('+Z');
		expect(p.front).toBe('-Y');
		expect(p.units).toBe('cm');
		expect(p.lodRatios).toEqual([1]);
		expect(p.collision).toBe('ucx');
		expect(p.packing).toBe('orm');
		const n = assetNames('GoKart', 'unreal');
		expect([n.root, n.collider, n.material(0, 1), n.texture('BaseColor'), n.mainFile])
			.toEqual(['SM_GoKart', 'UCX_SM_GoKart_00', 'M_GoKart', 'T_GoKart_BaseColor', 'SM_GoKart.fbx']);
		expect(assetNames('Robot', 'unreal', { rigged: true }).root).toBe('SK_Robot');
	});

	it('Godot: Y-up metre GLB, snake_case, -convcolonly collision', () => {
		const p = ENGINE_PRESETS.godot;
		expect(p.mainFormat).toBe('glb');
		expect(p.fbxEngine).toBeNull();
		expect(p.up).toBe('+Y');
		expect(p.front).toBe('+Z');
		expect(p.units).toBe('m');
		expect(p.packing).toBe('gltf');
		const n = assetNames('go_kart', 'godot');
		expect([n.root, n.collider, n.material(0, 1), n.texture('BaseColor'), n.mainFile])
			.toEqual(['go_kart', 'go_kart-convcolonly', 'go_kart_mat', 'go_kart_basecolor', 'go_kart.glb']);
	});

	it('glTF: metre GLB, LODs as separate files, no collision node', () => {
		const p = ENGINE_PRESETS.gltf;
		expect(p.mainFormat).toBe('glb');
		expect(p.up).toBe('+Y');
		expect(p.front).toBe('+Z');
		expect(p.units).toBe('m');
		expect(p.packing).toBe('gltf');
		expect(p.lodRatios).toEqual([1, 0.5, 0.25]);
		expect(p.lodLayout).toBe('separate-files');
		expect(p.collision).toBe('none');
		const n = assetNames('go_kart', 'gltf');
		expect([n.lodFile(0), n.lodFile(1), n.lodFile(2), n.collider]).toEqual(['go_kart.glb', 'go_kart_lod1.glb', 'go_kart_lod2.glb', null]);
	});

	// The two FBX presets differ in both axes, not only in up: an engine that
	// reads the right up axis but the wrong front turns the model 180 degrees.
	it('the FBX presets differ in up and front axis, and the GLB presets keep the glTF axes', () => {
		expect(ENGINE_PRESETS.unity.up).not.toBe(ENGINE_PRESETS.unreal.up);
		expect(ENGINE_PRESETS.unity.front).not.toBe(ENGINE_PRESETS.unreal.front);
		for (const id of ['godot', 'gltf']) expect([ENGINE_PRESETS[id].up, ENGINE_PRESETS[id].front, ENGINE_PRESETS[id].units]).toEqual(['+Y', '+Z', 'm']);
	});

	it('derives one safe base name per case from any label', () => {
		expect(assetBaseName('go-kart (red)', 'unity')).toBe('GoKartRed');
		expect(assetBaseName('go-kart (red)', 'godot')).toBe('go_kart_red');
		expect(assetBaseName('3D Café chair!!', 'unreal')).toBe('Model3dCafeChair');
		expect(assetBaseName('', 'gltf')).toBe('model');
	});
});

describe('pivot and scale', () => {
	const bounds = { min: [4, 2.5, -4], max: [6, 3.5, 0] };

	it('puts the bottom centre at the origin and keeps the size by default', () => {
		const t = pivotTransform(bounds);
		expect(t.scale).toBe(1);
		expect(t.translate).toEqual([-5, -2.5, 2]);
		expect(t.size).toEqual([2, 1, 4]);
	});

	it('scales to a requested height in metres', () => {
		const t = pivotTransform(bounds, 1.8);
		expect(t.scale).toBeCloseTo(1.8);
		expect(t.size[1]).toBeCloseTo(1.8);
		expect(t.translate[1]).toBeCloseTo(-2.5 * 1.8);
	});

	it('fits a flat model by its longest side', () => {
		const t = pivotTransform({ min: [0, 0, 0], max: [2, 0, 1] }, 1);
		expect(t.scale).toBeCloseTo(0.5);
	});
});

describe('shapeGameReady on a static mesh', () => {
	it('Unity: bottom-centre pivot, identity transforms, three LODs under one root, a convex collider', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'unity', label: 'go kart' });
		expect(shaped.facts.pivotAtBottomCentre).toBe(true);
		expect(shaped.facts.size.map((s) => +s.toFixed(4))).toEqual([1, 0.5, 2]);
		const [l0, l1, l2] = shaped.facts.lodTriangles;
		expect(l0).toBe(6 * 16 * 16 * 2);
		expect(l1).toBeLessThan(l0);
		expect(l2).toBeLessThan(l1);

		const engine = await readBack(shaped.engineGlb);
		const root = engine.getRoot().getDefaultScene().listChildren();
		expect(root.map((n) => n.getName())).toEqual(['GoKart']);
		expect(root[0].listChildren().map((n) => n.getName())).toEqual(['GoKart_LOD0', 'GoKart_LOD1', 'GoKart_LOD2', 'GoKart_Collider']);
		for (const node of engine.getRoot().listNodes()) {
			expect(node.getTranslation()).toEqual([0, 0, 0]);
			expect(node.getScale()).toEqual([1, 1, 1]);
		}
		expect(engine.getRoot().listMaterials().map((m) => m.getName())).toEqual(['GoKart_Mat']);
	});

	it('display GLB is LOD0 alone, so a viewer never draws the LODs on top of each other', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'unity', label: 'go kart' });
		const info = await inspectGlb(shaped.display);
		expect(info.meshes.map((m) => m.node)).toEqual(['GoKart']);
		expect(info.pivot.atBottomCentre).toBe(true);
		expect(info.meshes[0].identityTransform).toBe(true);
	});

	it('re-encodes WebP textures to PNG and declares no compression extension', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'unity', label: 'go kart' });
		const info = await inspectGlb(shaped.engineGlb);
		expect(info.textures.map((t) => [t.name, t.mimeType, t.width, t.height])).toEqual([
			['GoKart_BaseColor', 'image/png', 64, 32],
			['GoKart_MetallicRoughness', 'image/png', 16, 16],
		]);
		expect(info.extensionsUsed).not.toContain('EXT_texture_webp');
		expect(info.extensionsUsed).not.toContain('KHR_draco_mesh_compression');
		expect(info.extensionsUsed).not.toContain('EXT_meshopt_compression');
	});

	it('Unity packs metallic into R and smoothness (1 - roughness) into A', async () => {
		const shaped = await shapeGameReady(STATIC_PNG, { engine: 'unity', label: 'go kart' });
		const packed = shaped.textures.find((t) => t.path === 'Textures/GoKart_MetallicSmoothness.png');
		expect(packed).toBeTruthy();
		const { data } = await sharp(packed.bytes).raw().toBuffer({ resolveWithObject: true });
		expect([data[0], data[3]]).toEqual([102, 255 - 204]);
	});

	it('Unreal packs occlusion, roughness, metallic into R, G, B and names the hull UCX_', async () => {
		const shaped = await shapeGameReady(STATIC_PNG, { engine: 'unreal', label: 'go kart' });
		const packed = shaped.textures.find((t) => t.path === 'Textures/T_GoKart_ORM.png');
		const { data } = await sharp(packed.bytes).raw().toBuffer({ resolveWithObject: true });
		expect([data[0], data[1], data[2]]).toEqual([255, 204, 102]);
		const engine = await readBack(shaped.engineGlb);
		expect(engine.getRoot().getDefaultScene().listChildren().map((n) => n.getName())).toEqual(['SM_GoKart', 'UCX_SM_GoKart_00']);
		expect(shaped.facts.lodTriangles).toHaveLength(1);
		expect(engine.getRoot().listMaterials()[0].getName()).toBe('M_GoKart');
	});

	it('Godot: one GLB with a -convcolonly hull node and no FBX textures folder', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'godot', label: 'go kart' });
		const engine = await readBack(shaped.engineGlb);
		expect(engine.getRoot().getDefaultScene().listChildren().map((n) => n.getName())).toEqual(['go_kart', 'go_kart-convcolonly']);
		expect(shaped.textures).toEqual([]);
	});

	it('glTF: LOD files hold one mesh each, lighter every step, no hull', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'gltf', label: 'go kart' });
		expect(shaped.lodFiles.map((f) => f.path)).toEqual(['go_kart.glb', 'go_kart_lod1.glb', 'go_kart_lod2.glb']);
		const counts = [];
		for (const file of shaped.lodFiles) {
			const info = await inspectGlb(file.bytes);
			expect(info.meshes).toHaveLength(1);
			expect(info.pivot.atBottomCentre).toBe(true);
			counts.push(info.meshes[0].triangles);
		}
		expect(counts[1]).toBeLessThan(counts[0]);
		expect(counts[2]).toBeLessThan(counts[1]);
		expect(shaped.names.collider).toBeNull();
	});

	it('scales to a requested height', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'godot', label: 'crate', heightM: 2 });
		const info = await inspectGlb(shaped.display);
		expect(info.size[1]).toBeCloseTo(2, 4);
		expect(info.size[0]).toBeCloseTo(4, 4);
		expect(info.pivot.atBottomCentre).toBe(true);
	});
});

describe('collision hull', () => {
	it('is convex and stays under the 255-polygon physics limit', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'unreal', label: 'box' });
		const doc = await readBack(shaped.engineGlb);
		const hullNode = doc.getRoot().listNodes().find((n) => n.getName() === 'UCX_SM_Box_00');
		const prim = hullNode.getMesh().listPrimitives()[0];
		const pos = prim.getAttribute('POSITION');
		const idx = prim.getIndices().getArray();
		expect(idx.length / 3).toBeLessThanOrEqual(255);
		const p = (i) => pos.getElement(i, []);
		// Every hull vertex lies on or behind every face plane.
		for (let f = 0; f < idx.length; f += 3) {
			const [a, b, c] = [p(idx[f]), p(idx[f + 1]), p(idx[f + 2])];
			const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
			const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
			const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
			for (let i = 0; i < pos.getCount(); i++) {
				const q = p(i);
				const d = n[0] * (q[0] - a[0]) + n[1] * (q[1] - a[1]) + n[2] * (q[2] - a[2]);
				expect(d).toBeLessThanOrEqual(1e-5);
			}
		}
	});

	it('returns null for a flat mesh', async () => {
		const doc = new Document();
		const buffer = doc.createBuffer();
		const prim = doc.createPrimitive().setAttribute('POSITION', doc.createAccessor().setType('VEC3')
			.setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1])).setBuffer(buffer))
			.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array([0, 1, 2, 1, 3, 2])).setBuffer(buffer));
		expect(await convexHull(doc.createMesh().addPrimitive(prim))).toBeNull();
	});
});

describe('rigged and animated source', () => {
	it('keeps every skin, joint and animation, and moves the pivot with one root node', async () => {
		const before = await inspectGlb(RIGGED);
		expect(before.skins.length).toBeGreaterThan(0);
		expect(before.animations.length).toBeGreaterThan(0);
		const shaped = await shapeGameReady(RIGGED, { engine: 'unity', label: 'robot', heightM: 1.8 });
		expect(shaped.rigged).toBe(true);
		const after = await inspectGlb(shaped.engineGlb);
		expect(after.skins).toEqual(before.skins);
		expect(after.jointCount).toBe(before.jointCount);
		expect(after.animations).toEqual(before.animations);
		expect(after.sceneRoots).toEqual(['Robot']);
		expect(after.pivot.atBottomCentre).toBe(true);
		expect(after.size[1]).toBeCloseTo(1.8, 3);
		expect(shaped.facts.lodTriangles).toHaveLength(1);
		expect(shaped.names.collider).toBeNull();
	});
});

describe('package', () => {
	it('zips one folder with predictable names and a readme of measured facts', async () => {
		const shaped = await shapeGameReady(STATIC_PNG, { engine: 'unity', label: 'go kart' });
		const pkg = await assemblePackage(shaped, { fbxBytes: Buffer.from('fbx-bytes-from-the-worker'), createdAt: new Date('2026-12-07T00:00:00Z') });
		expect(pkg.zipName).toBe('GoKart_gameready_unity.zip');
		const entries = Object.keys(unzipSync(new Uint8Array(pkg.zip))).sort();
		expect(entries).toEqual([
			'GoKart_gameready_unity/GoKart.fbx',
			'GoKart_gameready_unity/README.txt',
			'GoKart_gameready_unity/Textures/GoKart_BaseColor.png',
			'GoKart_gameready_unity/Textures/GoKart_MetallicRoughness.png',
			'GoKart_gameready_unity/Textures/GoKart_MetallicSmoothness.png',
		]);
		const readme = strFromU8(unzipSync(new Uint8Array(pkg.zip))['GoKart_gameready_unity/README.txt']);
		expect(readme).toContain('GoKart: game-ready package for Unity');
		expect(readme).toContain(`LOD0 ${(6 * 16 * 16 * 2).toLocaleString('en-US')}`);
		expect(readme).toContain('1.00 m wide (X), 0.50 m tall (Y), 2.00 m deep (Z)');
		expect(readme).toContain('Pivot: bottom centre');
		expect(readme).toContain('GoKart_Collider, convex');
		expect(readme).not.toMatch(/[\u2013\u2014]/);
		expect(readme).toMatch(/^[\x09\x0a\x20-\x7e]*$/);
	});

	it('Godot package holds the GLB and the readme only', async () => {
		const shaped = await shapeGameReady(STATIC, { engine: 'godot', label: 'go kart' });
		const pkg = await assemblePackage(shaped);
		expect(Object.keys(unzipSync(new Uint8Array(pkg.zip))).sort()).toEqual([
			'go_kart_gameready_godot/README.txt',
			'go_kart_gameready_godot/go_kart.glb',
		]);
	});

	// When the FBX conversion fails the package must still hold a model: the
	// engine GLB (LODs, collider, names) that the FBX would have been made from.
	it('falls back to the engine GLB when an FBX preset has no FBX', async () => {
		const shaped = await shapeGameReady(STATIC_PNG, { engine: 'unity', label: 'go kart' });
		const pkg = await assemblePackage(shaped, { fbxError: 'the converter timed out' });
		const zip = unzipSync(new Uint8Array(pkg.zip));
		expect(Object.keys(zip)).toContain('GoKart_gameready_unity/GoKart.glb');
		expect(Object.keys(zip)).not.toContain('GoKart_gameready_unity/GoKart.fbx');
		const glb = await inspectGlb(Buffer.from(zip['GoKart_gameready_unity/GoKart.glb']));
		expect(glb.sceneRoots).toEqual(['GoKart']);
		expect(pkg.readme).toContain('GoKart.glb');
		expect(pkg.readme).toMatch(/FBX could not be made \(the converter timed out\)/);
		expect(pkg.mainFile).toBe('GoKart.glb');
		expect(pkg.readme).toContain('glTFast');
		expect(pkg.readme).not.toContain('Convert Units');
	});

	// glTFast builds no LOD Group: the LOD meshes arrive as sibling objects. The
	// readme of a Unity GLB fallback must say so, list what the GLB holds, and
	// state its axes, instead of repeating the FBX-only promises.
	it('Unity GLB fallback: no LOD Group promise, an honest file line, the GLB axes', async () => {
		const shaped = await shapeGameReady(STATIC_PNG, { engine: 'unity', label: 'go kart' });
		const pkg = await assemblePackage(shaped, { fbxError: 'no converter' });
		expect(pkg.readme).not.toMatch(/builds a LOD Group from the .* on its own/);
		expect(pkg.readme).toMatch(/LOD Group component/);
		expect(pkg.readme).toMatch(/GoKart\.glb\s+Mesh with 3 levels of detail and convex collision hull, binary glTF/);
		expect(pkg.readme).toContain('GLB axes: up +Y, front +Z, metres');
		expect(pkg.warnings.join(' ')).toContain('glTFast');
		expect(pkg.warnings.join(' ')).not.toContain('Unreal');
	});

	it('Unreal GLB fallback: names Interchange, not glTFast, and keeps the UCX_ hull line', async () => {
		const shaped = await shapeGameReady(STATIC_PNG, { engine: 'unreal', label: 'go kart' });
		const pkg = await assemblePackage(shaped, { fbxError: 'no converter' });
		expect(pkg.mainFile).toBe('SM_GoKart.glb');
		expect(pkg.readme).toMatch(/SM_GoKart\.glb\s+Mesh and convex collision hull, binary glTF/);
		expect(pkg.readme).toContain('GLB axes: up +Y, front +Z, metres');
		expect(pkg.readme).toContain('UCX_SM_GoKart_00');
		expect(pkg.warnings.join(' ')).toContain('Interchange');
		expect(pkg.warnings.join(' ')).not.toContain('glTFast');
	});

	it('states the rig in the readme of a rigged package', async () => {
		const shaped = await shapeGameReady(RIGGED, { engine: 'unreal', label: 'robot' });
		const pkg = await assemblePackage(shaped, { fbxBytes: Buffer.from('fbx') });
		expect(pkg.zipName).toBe('Robot_gameready_unreal.zip');
		expect(pkg.readme).toMatch(/Rig: kept\. \d+ joints, \d+ animation\(s\): /);
		expect(pkg.readme).toContain('SK_Robot.fbx');
	});
});

describe('verifyFbx', () => {
	it('rejects bytes that are not a binary FBX', () => {
		const r = verifyFbx(Buffer.from('not an fbx'), 'unity');
		expect(r.ok).toBe(false);
		expect(r.settings).toBeNull();
	});

	// Real Blender exports from the remesh worker (tests/fixtures/gameready).
	// Blender writes UnitScaleFactor 100 (one unit is one metre) with the
	// vertices in metres, so a good file must pass; the first version of this
	// check demanded UnitScaleFactor 1 and refused every real export.
	const fbxFixture = (name) => readFileSync(new URL(`../fixtures/gameready/${name}`, import.meta.url));
	const tallBox = [0.5, 2, 1];

	it('passes a real Unity export: Y up, metres, 2 m tall', () => {
		const r = verifyFbx(fbxFixture('tallbox-unity.fbx'), 'unity', { expectedSize: tallBox });
		expect(r.problems).toEqual([]);
		expect(r.ok).toBe(true);
		expect(r.heightMetres).toBeCloseTo(2, 4);
		expect(r.settings.unitScaleFactor).toBe(100);
	});

	it('passes a real Unreal export: Z up, 2 m tall on Z', () => {
		const r = verifyFbx(fbxFixture('tallbox-unreal.fbx'), 'unreal', { expectedSize: tallBox });
		expect(r.problems).toEqual([]);
		expect(r.heightMetres).toBeCloseTo(2, 4);
	});

	it('flags a file written for the other engine', () => {
		const r = verifyFbx(fbxFixture('tallbox-unity.fbx'), 'unreal', { expectedSize: tallBox });
		expect(r.ok).toBe(false);
		expect(r.problems.join(' ')).toMatch(/up axis \+Y/);
	});

	// Same up axis, opposite front: the model would face away from the camera
	// in the engine. The check must see it, not only a wrong up axis.
	it('flags a file whose front axis is not the preset\'s', () => {
		const bytes = Buffer.from(fbxFixture('tallbox-unity.fbx'));
		const name = bytes.indexOf('FrontAxisSign');
		expect(name).toBeGreaterThan(0);
		// P: "FrontAxisSign", "int", "Integer", "", <int32>: the value follows the
		// empty string record ('S', length 0) and its 'I' type code.
		const value = bytes.indexOf(Buffer.from([0x53, 0, 0, 0, 0, 0x49]), name) + 6;
		expect(bytes.readInt32LE(value)).toBe(1);
		bytes.writeInt32LE(-1, value);
		const r = verifyFbx(bytes, 'unity', { expectedSize: tallBox });
		expect(r.settings.upAxis).toBe('+Y');
		expect(r.settings.frontAxis).toBe('-Z');
		expect(r.ok).toBe(false);
		expect(r.problems.join(' ')).toMatch(/front axis -Z; the Unity preset writes \+Z/);
	});

	it('reads the front axis each real export declares', () => {
		expect(verifyFbx(fbxFixture('tallbox-unity.fbx'), 'unity').settings.frontAxis).toBe(ENGINE_PRESETS.unity.front);
		expect(verifyFbx(fbxFixture('tallbox-unreal.fbx'), 'unreal').settings.frontAxis).toBe(ENGINE_PRESETS.unreal.front);
	});

	it('flags a size that does not match the shaped model', () => {
		const r = verifyFbx(fbxFixture('tallbox-unity.fbx'), 'unity', { expectedSize: [0.5, 1.8, 1] });
		expect(r.ok).toBe(false);
		expect(r.problems.join(' ')).toMatch(/2(\.00)? m tall/);
	});

	it('flags a root node that carries a rotation', () => {
		const r = verifyFbx(fbxFixture('tallbox-unity-rotated-root.fbx'), 'unity', { expectedSize: tallBox });
		expect(r.ok).toBe(false);
		expect(r.problems.join(' ')).toMatch(/rotat/i);
	});
});
