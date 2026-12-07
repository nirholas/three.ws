// Game-ready packaging: turn a mesh into the files a game engine opens without
// complaint, for one named engine.
//
// The remesh worker (workers/remesh) retopologizes and re-bakes a mesh but hands
// back a generic glTF: one node called "mesh", the source's own origin and
// scale, no levels of detail, no collision. That is not what Unity, Unreal or
// Godot expect, and each engine expects something slightly different. This
// module does the engine-specific part on our side, in plain Node, with
// gltf-transform and meshoptimizer:
//
//   - pivot at the bottom centre: the model rests on Y = 0, centred on X and Z,
//   - an optional real-world height in metres (otherwise the source size is
//     kept and reported),
//   - predictable names for nodes, meshes, materials and textures in each
//     engine's own convention,
//   - levels of detail where the engine reads them from the file,
//   - a convex collision hull where the engine has a naming convention for one,
//   - texture packing for the engines whose standard material wants a packed
//     metal/roughness map,
//   - a readme built from what was measured, and one zip holding it all.
//
// A rigged or animated source keeps its skeleton, skin weights and animations:
// its geometry is never rebuilt, and the pivot and scale go on one wrapping root
// node instead of into the vertices.
//
// The FBX itself is written by the remesh worker's Blender bridge from the
// engine GLB built here (see api/forge-gameready.js); verifyFbx then reads
// that file's axes, unit and geometry back (api/_lib/fbx-header.js), so the
// readme states what the FBX actually holds.

import { Buffer } from 'node:buffer';
import { NodeIO, ImageUtils } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
	cloneDocument,
	dequantize,
	prune,
	simplifyPrimitive,
	transformPrimitive,
	weldPrimitive,
} from '@gltf-transform/functions';
import { readFbxScene } from './fbx-header.js';

const TRIANGLES = 4;

// PhysX, Chaos and Jolt all cap a convex hull at 255 polygons. Sampling the
// hull from 120 directions keeps it at no more than 120 vertices, so at most
// 2 * 120 - 4 = 236 triangles.
const HULL_DIRECTIONS = 120;

/**
 * The conventions each engine preset sets. Everything an engine reads
 * differently is here, and every field is checked by
 * tests/api/gameready-package.test.js.
 *
 * up / front are the axis system of the file the engine imports. units is how
 * that file maps to metres. lodRatios are the triangle ratios of each level of
 * detail relative to LOD0; lodLayout says how they are delivered. collision is
 * the convex hull convention. packing is the metal/roughness texture layout the
 * engine's standard material wants.
 */
export const ENGINE_PRESETS = Object.freeze({
	unity: Object.freeze({
		id: 'unity',
		label: 'Unity',
		mainFormat: 'fbx',
		fbxEngine: 'unity',
		up: '+Y',
		units: 'cm',
		nameCase: 'pascal',
		prefix: { static: '', rigged: '', material: '', texture: '' },
		lodRatios: Object.freeze([1, 0.5, 0.25]),
		lodLayout: 'lod-group',
		collision: 'collider-node',
		packing: 'metallic-smoothness',
	}),
	unreal: Object.freeze({
		id: 'unreal',
		label: 'Unreal Engine',
		mainFormat: 'fbx',
		fbxEngine: 'unreal',
		up: '+Z',
		units: 'cm',
		nameCase: 'pascal',
		prefix: { static: 'SM_', rigged: 'SK_', material: 'M_', texture: 'T_' },
		lodRatios: Object.freeze([1]),
		lodLayout: 'engine-generated',
		collision: 'ucx',
		packing: 'orm',
	}),
	godot: Object.freeze({
		id: 'godot',
		label: 'Godot',
		mainFormat: 'glb',
		fbxEngine: null,
		up: '+Y',
		units: 'm',
		nameCase: 'snake',
		prefix: { static: '', rigged: '', material: '', texture: '' },
		lodRatios: Object.freeze([1]),
		lodLayout: 'engine-generated',
		collision: 'godot-convcolonly',
		packing: 'gltf',
	}),
	gltf: Object.freeze({
		id: 'gltf',
		label: 'glTF (web, three.js, Babylon)',
		mainFormat: 'glb',
		fbxEngine: null,
		up: '+Y',
		units: 'm',
		nameCase: 'snake',
		prefix: { static: '', rigged: '', material: '', texture: '' },
		lodRatios: Object.freeze([1, 0.5, 0.25]),
		lodLayout: 'separate-files',
		collision: 'none',
		packing: 'gltf',
	}),
});

export const ENGINE_IDS = Object.freeze(Object.keys(ENGINE_PRESETS));
export const DEFAULT_ENGINE = 'unity';

export function presetFor(engine) {
	return ENGINE_PRESETS[engine] || null;
}

// ── Names ───────────────────────────────────────────────────────────────────

function words(label) {
	const ascii = String(label ?? '')
		.normalize('NFKD')
		.replace(/[^\x20-\x7e]/g, '');
	return ascii.split(/[^A-Za-z0-9]+/).filter(Boolean).slice(0, 6);
}

/**
 * The asset's base name in the preset's case: PascalCase for Unity and Unreal
 * (the convention both engines' own sample content uses), snake_case for
 * Godot and the web. Always starts with a letter and stays short enough for
 * every engine's asset browser.
 */
export function assetBaseName(label, engine) {
	const preset = presetFor(engine) || ENGINE_PRESETS[DEFAULT_ENGINE];
	let parts = words(label);
	if (!parts.length) parts = ['model'];
	let name = preset.nameCase === 'snake'
		? parts.map((w) => w.toLowerCase()).join('_')
		: parts.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('');
	if (/^[0-9]/.test(name)) name = (preset.nameCase === 'snake' ? 'model_' : 'Model') + name;
	return name.slice(0, 40);
}

/** Every name a package uses, derived from one base name and the preset. */
export function assetNames(base, engine, { rigged = false } = {}) {
	const preset = presetFor(engine) || ENGINE_PRESETS[DEFAULT_ENGINE];
	const snake = preset.nameCase === 'snake';
	const root = `${rigged ? preset.prefix.rigged : preset.prefix.static}${base}`;
	const sep = '_';
	const slot = (s) => (snake ? s.toLowerCase() : s);
	return {
		root,
		lod: (i) => (preset.lodLayout === 'lod-group' && !rigged ? `${root}${sep}LOD${i}` : root),
		lodFile: (i) => (i === 0 ? `${root}.glb` : `${root}${sep}${slot('LOD')}${i}.glb`),
		material: (i, count) => {
			const m = snake ? `${base}_mat` : `${preset.prefix.material}${base}${preset.prefix.material ? '' : '_Mat'}`;
			return count > 1 && i > 0 ? `${m}${sep}${i + 1}` : m;
		},
		texture: (slotName, materialIndex = 0) => {
			const owner = materialIndex > 0 ? `${base}${sep}${materialIndex + 1}` : base;
			return `${preset.prefix.texture}${owner}${sep}${slot(slotName)}`;
		},
		collider: preset.collision === 'ucx'
			? `UCX_${root}_00`
			: preset.collision === 'godot-convcolonly'
				? `${root}-convcolonly`
				: preset.collision === 'collider-node'
					? `${root}${sep}Collider`
					: null,
		mainFile: `${root}.${preset.mainFormat}`,
		folder: `${base}_gameready_${preset.id}`,
	};
}

// ── IO ──────────────────────────────────────────────────────────────────────

let ioPromise = null;

// One IO that can read every compression our own pipeline and the usual
// generators emit, so a Draco or meshopt source is decoded before shaping. The
// files written back carry neither: Godot reads no Draco, Blender's FBX bridge
// reads no meshopt, and engines import plain buffers fastest anyway.
export async function getGameReadyIO() {
	if (!ioPromise) {
		ioPromise = (async () => {
			const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
			const dependencies = {};
			try {
				const draco = await import('draco3dgltf');
				const create = draco.default ?? draco;
				dependencies['draco3d.decoder'] = await create.createDecoderModule();
			} catch {
				// Only a Draco-compressed source needs this; reading one without it
				// raises a clear gltf-transform error at the boundary.
			}
			const { MeshoptDecoder } = await import('meshoptimizer');
			await MeshoptDecoder.ready;
			dependencies['meshopt.decoder'] = MeshoptDecoder;
			io.registerDependencies(dependencies);
			return io;
		})();
	}
	return ioPromise;
}

async function readDoc(bytes) {
	const io = await getGameReadyIO();
	const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	return io.readBinary(u8);
}

async function writeDoc(doc) {
	const io = await getGameReadyIO();
	return Buffer.from(await io.writeBinary(doc));
}

// Extensions that change how vertex data or images are stored. They are
// decoded on read; the written file must not declare them.
const STORAGE_EXTENSIONS = new Set([
	'KHR_draco_mesh_compression',
	'EXT_meshopt_compression',
	'KHR_mesh_quantization',
	'EXT_texture_webp',
	'EXT_texture_avif',
]);

function dropStorageExtensions(doc) {
	for (const ext of doc.getRoot().listExtensionsUsed()) {
		if (STORAGE_EXTENSIONS.has(ext.extensionName)) ext.dispose();
	}
}

// ── Geometry ────────────────────────────────────────────────────────────────

function cloneAccessor(doc, accessor) {
	const buffer = accessor.getBuffer() || doc.getRoot().listBuffers()[0] || doc.createBuffer();
	return doc
		.createAccessor(accessor.getName())
		.setType(accessor.getType())
		.setArray(accessor.getArray().slice())
		.setNormalized(accessor.getNormalized())
		.setBuffer(buffer);
}

function clonePrimitive(doc, prim) {
	const copy = doc.createPrimitive().setMode(prim.getMode()).setMaterial(prim.getMaterial());
	for (const semantic of prim.listSemantics()) {
		copy.setAttribute(semantic, cloneAccessor(doc, prim.getAttribute(semantic)));
	}
	const indices = prim.getIndices();
	if (indices) copy.setIndices(cloneAccessor(doc, indices));
	return copy;
}

function primitiveTriangles(prim) {
	if (prim.getMode() !== TRIANGLES) return 0;
	const indices = prim.getIndices();
	const count = indices ? indices.getCount() : prim.getAttribute('POSITION')?.getCount() || 0;
	return Math.floor(count / 3);
}

export function meshTriangles(mesh) {
	return mesh ? mesh.listPrimitives().reduce((n, p) => n + primitiveTriangles(p), 0) : 0;
}

function transformPoint(m, v) {
	return [
		m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12],
		m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13],
		m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14],
	];
}

function emptyBounds() {
	return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}

function growBounds(b, p) {
	for (let k = 0; k < 3; k++) {
		if (p[k] < b.min[k]) b.min[k] = p[k];
		if (p[k] > b.max[k]) b.max[k] = p[k];
	}
}

/** World-space bounds of every mesh in the default scene. */
export function sceneBounds(doc) {
	const b = emptyBounds();
	const v = [0, 0, 0];
	for (const node of doc.getRoot().listNodes()) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const m = node.getWorldMatrix();
		for (const prim of mesh.listPrimitives()) {
			const pos = prim.getAttribute('POSITION');
			if (!pos) continue;
			for (let i = 0, n = pos.getCount(); i < n; i++) growBounds(b, transformPoint(m, pos.getElement(i, v)));
		}
	}
	return Number.isFinite(b.min[0]) ? b : null;
}

/**
 * Scale and offset that put the model's bottom centre at the origin and, when
 * a height is given, make it that many metres tall. Pure.
 *
 * @returns {{ scale:number, translate:[number,number,number], size:[number,number,number] }}
 */
export function pivotTransform(bounds, heightM = null) {
	const size = [0, 1, 2].map((k) => bounds.max[k] - bounds.min[k]);
	let scale = 1;
	if (Number.isFinite(heightM) && heightM > 0) {
		// A flat prop (a rug, a sign lying down) has no height to fit, so its
		// longest side takes the requested size instead.
		const reference = size[1] > 1e-9 ? size[1] : Math.max(...size);
		if (reference > 1e-9) scale = heightM / reference;
	}
	const cx = (bounds.min[0] + bounds.max[0]) / 2;
	const cz = (bounds.min[2] + bounds.max[2]) / 2;
	return {
		scale,
		translate: [-cx * scale, -bounds.min[1] * scale, -cz * scale],
		size: size.map((s) => s * scale),
	};
}

function trsMatrix(scale, translate) {
	return [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, translate[0], translate[1], translate[2], 1];
}

// Bake every static mesh in the scene into one mesh on one node with an
// identity transform, primitives kept per material. Points and lines are not
// part of a game mesh and are left out.
function bakeStatic(doc) {
	const root = doc.getRoot();
	const merged = doc.createMesh('LOD0');
	let skipped = 0;
	for (const node of root.listNodes()) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const world = node.getWorldMatrix();
		for (const prim of mesh.listPrimitives()) {
			if (prim.getMode() !== TRIANGLES || !prim.getAttribute('POSITION')) {
				skipped += 1;
				continue;
			}
			const copy = clonePrimitive(doc, prim);
			transformPrimitive(copy, world);
			merged.addPrimitive(copy);
		}
	}
	for (const scene of root.listScenes()) {
		for (const child of scene.listChildren()) scene.removeChild(child);
	}
	for (const node of root.listNodes()) node.dispose();
	for (const anim of root.listAnimations()) anim.dispose();
	let scene = root.getDefaultScene() || root.listScenes()[0];
	if (!scene) scene = doc.createScene('Scene');
	root.setDefaultScene(scene);
	for (const extra of root.listScenes()) if (extra !== scene) extra.dispose();
	const node = doc.createNode('LOD0').setMesh(merged);
	scene.addChild(node);
	return { node, mesh: merged, skipped };
}

function cloneMesh(doc, mesh, name) {
	const copy = doc.createMesh(name);
	for (const prim of mesh.listPrimitives()) copy.addPrimitive(clonePrimitive(doc, prim));
	return copy;
}

async function buildLod(doc, lod0, ratio, name) {
	const { MeshoptSimplifier } = await import('meshoptimizer');
	await MeshoptSimplifier.ready;
	const mesh = cloneMesh(doc, lod0, name);
	for (const prim of mesh.listPrimitives()) {
		weldPrimitive(prim);
		// error 0.02 is 2% of the mesh extent: generous enough to reach the ratio
		// on a dense retopology, small enough to keep the silhouette at distance.
		simplifyPrimitive(prim, { simplifier: MeshoptSimplifier, ratio, error: 0.02, lockBorder: false });
	}
	return mesh;
}

// Directions spread evenly over a sphere (Fibonacci lattice).
function sphereDirections(n) {
	const dirs = [];
	const golden = Math.PI * (3 - Math.sqrt(5));
	for (let i = 0; i < n; i++) {
		const y = 1 - (2 * (i + 0.5)) / n;
		const r = Math.sqrt(1 - y * y);
		const t = golden * i;
		dirs.push([Math.cos(t) * r, y, Math.sin(t) * r]);
	}
	return dirs;
}

/**
 * Convex collision hull of a mesh, from the extreme vertex in each of
 * HULL_DIRECTIONS directions, so it stays under every physics engine's
 * 255-polygon convex limit however dense the mesh is. Returns flat arrays, or
 * null for a mesh with no volume (a single plane has no convex hull).
 */
export async function convexHull(mesh) {
	const dirs = sphereDirections(HULL_DIRECTIONS);
	const best = dirs.map(() => ({ d: -Infinity, p: null }));
	const v = [0, 0, 0];
	for (const prim of mesh.listPrimitives()) {
		const pos = prim.getAttribute('POSITION');
		if (!pos) continue;
		for (let i = 0, n = pos.getCount(); i < n; i++) {
			pos.getElement(i, v);
			for (let k = 0; k < dirs.length; k++) {
				const dir = dirs[k];
				const d = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
				if (d > best[k].d) best[k] = { d, p: [v[0], v[1], v[2]] };
			}
		}
	}
	const seen = new Map();
	for (const { p } of best) if (p) seen.set(p.join(','), p);
	if (seen.size < 4) return null;
	const THREE = await import('three');
	const { ConvexGeometry } = await import('three/examples/jsm/geometries/ConvexGeometry.js');
	let geometry;
	try {
		geometry = new ConvexGeometry([...seen.values()].map((p) => new THREE.Vector3(p[0], p[1], p[2])));
	} catch {
		return null;
	}
	const flat = geometry.getAttribute('position')?.array;
	geometry.dispose();
	if (!flat || flat.length < 9) return null;
	// Coplanar input comes back as a zero-thickness shell, which no physics
	// engine accepts as a convex body.
	let volume = 0;
	let extent = 0;
	for (let i = 0; i < flat.length; i += 9) {
		const [ax, ay, az, bx, by, bz, cx, cy, cz] = flat.subarray(i, i + 9);
		volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
	}
	for (const v of flat) extent = Math.max(extent, Math.abs(v));
	if (!(Math.abs(volume) > 1e-9 * Math.max(extent, 1e-6) ** 3)) return null;
	const positions = [];
	const indices = [];
	const index = new Map();
	for (let i = 0; i < flat.length; i += 3) {
		const key = `${flat[i]},${flat[i + 1]},${flat[i + 2]}`;
		let at = index.get(key);
		if (at === undefined) {
			at = positions.length / 3;
			index.set(key, at);
			positions.push(flat[i], flat[i + 1], flat[i + 2]);
		}
		indices.push(at);
	}
	return { positions: new Float32Array(positions), indices: new Uint16Array(indices) };
}

function hullMesh(doc, hull, name) {
	const buffer = doc.getRoot().listBuffers()[0] || doc.createBuffer();
	const position = doc.createAccessor().setType('VEC3').setArray(hull.positions).setBuffer(buffer);
	const indices = doc.createAccessor().setType('SCALAR').setArray(hull.indices).setBuffer(buffer);
	const prim = doc.createPrimitive().setAttribute('POSITION', position).setIndices(indices);
	return doc.createMesh(name).addPrimitive(prim);
}

// ── Materials and textures ──────────────────────────────────────────────────

const TEXTURE_SLOTS = [
	['getBaseColorTexture', 'BaseColor'],
	['getNormalTexture', 'Normal'],
	['getMetallicRoughnessTexture', 'MetallicRoughness'],
	['getOcclusionTexture', 'Occlusion'],
	['getEmissiveTexture', 'Emissive'],
];

const EXT_FOR_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg' };

// Engines and Blender's FBX bridge read PNG and JPEG everywhere. WebP and AVIF
// textures are re-encoded to PNG so nothing imports untextured.
async function normalizeTextureFormats(doc, warnings) {
	let sharp = null;
	for (const texture of doc.getRoot().listTextures()) {
		const mime = texture.getMimeType();
		if (EXT_FOR_MIME[mime]) continue;
		if (mime === 'image/ktx2') {
			warnings.push(`Texture "${texture.getName() || texture.getURI()}" is KTX2 (Basis Universal); Unity and Unreal cannot import it from FBX.`);
			continue;
		}
		sharp ||= (await import('sharp')).default;
		const png = await sharp(Buffer.from(texture.getImage())).png().toBuffer();
		texture.setImage(new Uint8Array(png)).setMimeType('image/png');
	}
}

function nameMaterialsAndTextures(doc, names) {
	const materials = doc.getRoot().listMaterials();
	const named = new Set();
	materials.forEach((material, i) => {
		material.setName(names.material(i, materials.length));
		for (const [getter, slot] of TEXTURE_SLOTS) {
			const texture = material[getter]();
			if (!texture || named.has(texture)) continue;
			named.add(texture);
			const name = names.texture(slot, i);
			texture.setName(name).setURI(`${name}.${EXT_FOR_MIME[texture.getMimeType()] || 'png'}`);
		}
	});
}

async function rawRgba(sharp, bytes, width, height) {
	let img = sharp(Buffer.from(bytes)).ensureAlpha();
	if (width && height) img = img.resize(width, height, { fit: 'fill' });
	const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
	return { data, width: info.width, height: info.height };
}

/**
 * The metal/roughness map in the layout the engine's standard material reads,
 * for every material that has one:
 *   Unity  `<name>_MetallicSmoothness`  R = metallic, A = smoothness (1 - roughness)
 *   Unreal `T_<name>_ORM`               R = occlusion, G = roughness, B = metallic
 * glTF stores roughness in G and metallic in B of one texture, scaled by the
 * material's factors, so both are applied here.
 *
 * @returns {Promise<{ files: {path:string, bytes:Buffer, width:number, height:number}[],
 *   scalars: {material:string, metallic:number, roughness:number}[] }>}
 */
export async function packMetalRoughness(doc, engine, names) {
	const preset = presetFor(engine);
	const files = [];
	const scalars = [];
	if (!preset || preset.packing === 'gltf') return { files, scalars };
	let sharp = null;
	const materials = doc.getRoot().listMaterials();
	for (let i = 0; i < materials.length; i++) {
		const material = materials[i];
		const metallic = material.getMetallicFactor();
		const roughness = material.getRoughnessFactor();
		const mr = material.getMetallicRoughnessTexture();
		if (!mr) {
			scalars.push({ material: material.getName(), metallic, roughness });
			continue;
		}
		sharp ||= (await import('sharp')).default;
		const src = await rawRgba(sharp, mr.getImage());
		const { width, height } = src;
		const out = Buffer.alloc(width * height * 4);
		let occlusion = null;
		if (preset.packing === 'orm' && material.getOcclusionTexture()) {
			occlusion = await rawRgba(sharp, material.getOcclusionTexture().getImage(), width, height);
		}
		const occStrength = material.getOcclusionStrength();
		for (let p = 0; p < width * height; p++) {
			const o = p * 4;
			const rough = Math.min(255, Math.round(src.data[o + 1] * roughness));
			const metal = Math.min(255, Math.round(src.data[o + 2] * metallic));
			if (preset.packing === 'metallic-smoothness') {
				out[o] = metal;
				out[o + 1] = metal;
				out[o + 2] = metal;
				out[o + 3] = 255 - rough;
			} else {
				const ao = occlusion ? 255 - Math.round((255 - occlusion.data[o]) * occStrength) : 255;
				out[o] = ao;
				out[o + 1] = rough;
				out[o + 2] = metal;
				out[o + 3] = 255;
			}
		}
		const slot = preset.packing === 'orm' ? 'ORM' : 'MetallicSmoothness';
		const png = await sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
		files.push({ path: `Textures/${names.texture(slot, i)}.png`, bytes: png, width, height });
	}
	return { files, scalars };
}

// ── Inspection ──────────────────────────────────────────────────────────────

/**
 * What a game-ready GLB actually contains, read back from the document. The
 * readme, the API response and scripts/forge/inspect-gameready.mjs all report
 * from this, so nothing is stated that was not measured.
 */
export function inspectDocument(doc) {
	const root = doc.getRoot();
	const bounds = sceneBounds(doc);
	const size = bounds ? [0, 1, 2].map((k) => bounds.max[k] - bounds.min[k]) : [0, 0, 0];
	const longest = Math.max(...size, 1e-9);
	const centre = bounds ? [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[2] + bounds.max[2]) / 2] : [0, 0];
	const tolerance = longest * 1e-3;
	const meshes = root.listNodes()
		.filter((n) => n.getMesh())
		.map((n) => ({
			node: n.getName(),
			mesh: n.getMesh().getName(),
			triangles: meshTriangles(n.getMesh()),
			vertices: n.getMesh().listPrimitives().reduce((s, p) => s + (p.getAttribute('POSITION')?.getCount() || 0), 0),
			skinned: Boolean(n.getSkin()),
			identityTransform: n.getMatrix().every((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) < 1e-9),
		}));
	const textures = root.listTextures().map((t) => {
		const image = t.getImage();
		const dims = image ? ImageUtils.getSize(image, t.getMimeType()) : null;
		return {
			name: t.getName(),
			uri: t.getURI(),
			mimeType: t.getMimeType(),
			width: dims?.[0] ?? null,
			height: dims?.[1] ?? null,
			bytes: image ? image.byteLength : 0,
		};
	});
	const materials = root.listMaterials().map((m) => ({
		name: m.getName(),
		metallic: m.getMetallicFactor(),
		roughness: m.getRoughnessFactor(),
		maps: TEXTURE_SLOTS.filter(([g]) => m[g]()).map(([, slot]) => slot),
	}));
	const skins = root.listSkins();
	return {
		upAxis: '+Y',
		units: 'm',
		bounds,
		size,
		pivot: {
			minY: bounds ? bounds.min[1] : 0,
			centreX: centre[0],
			centreZ: centre[1],
			atBottomCentre: Boolean(bounds)
				&& Math.abs(bounds.min[1]) <= tolerance
				&& Math.abs(centre[0]) <= tolerance
				&& Math.abs(centre[1]) <= tolerance,
		},
		sceneRoots: (root.getDefaultScene() || root.listScenes()[0])?.listChildren().map((n) => n.getName()) ?? [],
		meshes,
		materials,
		textures,
		skins: skins.map((s) => ({ name: s.getName(), joints: s.listJoints().length })),
		jointCount: skins.reduce((n, s) => n + s.listJoints().length, 0),
		animations: root.listAnimations().map((a) => ({ name: a.getName(), channels: a.listChannels().length })),
		extensionsUsed: root.listExtensionsUsed().map((e) => e.extensionName),
	};
}

export async function inspectGlb(bytes) {
	return inspectDocument(await readDoc(bytes));
}

// ── FBX check ───────────────────────────────────────────────────────────────

/**
 * Check a binary FBX against the preset and against the shaped model, from
 * what the file itself holds: the axis system in GlobalSettings, and the
 * geometry measured through every node transform and the declared unit.
 *
 * The unit is not judged on its own. Blender writes UnitScaleFactor 100 (one
 * file unit is one metre) with metre vertices, and an engine converts any
 * declared unit on import, so what matters is the size that comes out. A
 * static mesh must also arrive with no rotation or scale on its root node; a
 * rigged one keeps the armature root's axis rotation on purpose, because
 * baking it into a skeleton breaks the animation.
 *
 * @param {Buffer|Uint8Array} bytes
 * @param {string} engine
 * @param {{ expectedSize?: number[]|null, rigged?: boolean }} [opts]
 *        expectedSize is the shaped model's [x, y, z] in metres, Y up.
 */
export function verifyFbx(bytes, engine, { expectedSize = null, rigged = false } = {}) {
	const preset = presetFor(engine);
	const scene = readFbxScene(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
	if (!scene) return { ok: false, settings: null, sizeMetres: null, heightMetres: null, problems: ['The FBX could not be read.'] };
	const { settings } = scene;
	const problems = [];
	if (preset?.up && settings.upAxis !== preset.up) {
		problems.push(`FBX declares up axis ${settings.upAxis}; the ${preset.label} preset writes ${preset.up}.`);
	}
	const upIndex = 'XYZ'.indexOf(settings.upAxis.slice(1));
	const heightMetres = scene.sizeMetres && upIndex >= 0 ? scene.sizeMetres[upIndex] : null;
	if (!scene.meshes.length) problems.push('The FBX holds no mesh geometry.');
	if (expectedSize && heightMetres != null) {
		const want = expectedSize[1];
		if (Math.abs(heightMetres - want) > Math.max(want * 0.01, 0.001)) {
			problems.push(`The FBX measures ${heightMetres.toFixed(2)} m tall; the shaped model is ${want.toFixed(2)} m tall.`);
		}
	}
	if (!rigged) {
		for (const model of scene.models.filter((m) => m.parent === null)) {
			const turned = [...model.rotation, ...model.preRotation].some((r) => Math.abs(r) > 1e-3);
			const scaled = model.scaling.some((v) => Math.abs(v - 1) > 1e-6);
			if (turned) problems.push(`Root node ${model.name} carries a rotation (${model.rotation.map((r) => Math.round(r)).join(', ')} degrees); the axis conversion was not baked in.`);
			if (scaled) problems.push(`Root node ${model.name} carries a scale of ${model.scaling.map((v) => +v.toFixed(4)).join(', ')}.`);
		}
	}
	return { ok: problems.length === 0, settings, sizeMetres: scene.sizeMetres, heightMetres, meshCount: scene.meshes.length, problems };
}

// ── Shaping ─────────────────────────────────────────────────────────────────

function isRiggedDoc(doc) {
	const root = doc.getRoot();
	return root.listSkins().length > 0 || root.listAnimations().length > 0;
}

function findNode(doc, name) {
	return doc.getRoot().listNodes().find((n) => n.getName() === name) || null;
}

// A copy of the document holding only the named top-level nodes, pruned so
// nothing unused (another level of detail, the hull) is written into the file.
async function writeSubset(doc, keep, arrange) {
	const copy = cloneDocument(doc);
	const scene = copy.getRoot().getDefaultScene() || copy.getRoot().listScenes()[0];
	for (const child of scene.listChildren()) scene.removeChild(child);
	const nodes = keep.map((name) => findNode(copy, name));
	for (const node of copy.getRoot().listNodes()) {
		if (!nodes.includes(node)) node.dispose();
	}
	arrange(copy, scene, nodes);
	await copy.transform(prune({ keepLeaves: true, keepAttributes: true, keepSolidTextures: true }));
	return writeDoc(copy);
}

/**
 * Shape a GLB into a game-ready package for one engine.
 *
 * @param {Uint8Array|Buffer} glbBytes  the retopologized mesh, or the rigged source
 * @param {{ engine?: string, label?: string, heightM?: number|null, keepRig?: boolean }} opts
 * @returns {Promise<{
 *   engine: string, name: string, names: object, rigged: boolean,
 *   display: Buffer,            // LOD0 only: what a viewer shows and outputs.glb serves
 *   engineGlb: Buffer|null,     // what the FBX is converted from (Unity/Unreal), or the Godot file
 *   lodFiles: {lod:number, path:string, bytes:Buffer, triangles:number}[],
 *   textures: {path:string, bytes:Buffer, width:number, height:number}[],
 *   facts: object, warnings: string[],
 * }>}
 */
export async function shapeGameReady(glbBytes, { engine = DEFAULT_ENGINE, label = 'model', heightM = null, keepRig = true } = {}) {
	const preset = presetFor(engine);
	if (!preset) throw new Error(`Unknown engine preset "${engine}". Use one of: ${ENGINE_IDS.join(', ')}.`);
	const warnings = [];
	const doc = await readDoc(glbBytes);
	await doc.transform(dequantize());
	dropStorageExtensions(doc);
	await normalizeTextureFormats(doc, warnings);

	const sourceRigged = isRiggedDoc(doc);
	const rigged = sourceRigged && keepRig;
	if (sourceRigged && !keepRig) warnings.push('The source has a skeleton or animations; they were removed because keeping them was turned off.');
	const base = assetBaseName(label, engine);
	const names = assetNames(base, engine, { rigged });
	nameMaterialsAndTextures(doc, names);

	const bounds = sceneBounds(doc);
	if (!bounds) throw new Error('The model has no triangles to export.');
	const fit = pivotTransform(bounds, heightM);
	const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];

	const lodFiles = [];
	let display;
	let engineGlb = null;
	let hullTriangles = 0;
	const lodTriangles = [];

	if (rigged) {
		// Skeleton, skin weights and animation curves stay byte-for-byte; one
		// root node above everything carries the pivot and scale.
		const wrapper = doc.createNode(names.root).setScale([fit.scale, fit.scale, fit.scale]).setTranslation(fit.translate);
		for (const child of scene.listChildren()) {
			scene.removeChild(child);
			wrapper.addChild(child);
		}
		scene.addChild(wrapper);
		for (const node of doc.getRoot().listNodes()) {
			if (node.getMesh() && !node.getName()) node.setName(`${names.root}_Mesh`);
		}
		lodTriangles.push(doc.getRoot().listMeshes().reduce((n, m) => n + meshTriangles(m), 0));
		display = await writeDoc(doc);
		engineGlb = preset.mainFormat === 'fbx' || preset.id === 'godot' ? display : null;
		if (preset.id === 'gltf') lodFiles.push({ lod: 0, path: names.lodFile(0), bytes: display, triangles: lodTriangles[0] });
	} else {
		const baked = bakeStatic(doc);
		if (baked.skipped) warnings.push(`${baked.skipped} point or line primitive(s) were left out; game meshes are triangles.`);
		for (const prim of baked.mesh.listPrimitives()) transformPrimitive(prim, trsMatrix(fit.scale, fit.translate));
		await doc.transform(prune({ keepLeaves: true, keepAttributes: true, keepSolidTextures: true }));
		baked.mesh.setName(names.lod(0));
		baked.node.setName(names.lod(0));
		lodTriangles.push(meshTriangles(baked.mesh));

		for (let i = 1; i < preset.lodRatios.length; i++) {
			const mesh = await buildLod(doc, baked.mesh, preset.lodRatios[i], names.lod(i));
			const name = preset.lodLayout === 'separate-files' ? `__lod${i}` : names.lod(i);
			doc.createNode(name).setMesh(mesh);
			lodTriangles.push(meshTriangles(mesh));
		}

		if (names.collider) {
			const hull = await convexHull(baked.mesh);
			if (hull) {
				doc.createNode(names.collider).setMesh(hullMesh(doc, hull, names.collider));
				hullTriangles = hull.indices.length / 3;
			} else {
				warnings.push('No collision hull: the model is flat, and a flat shape has no convex volume.');
			}
		}

		const lod0 = names.lod(0);
		const single = (copy, sc, nodes) => {
			nodes[0].setName(names.root).getMesh().setName(names.root);
			sc.addChild(nodes[0]);
		};
		display = await writeSubset(doc, [lod0], single);

		if (preset.id === 'unity') {
			const keep = [lod0, ...preset.lodRatios.slice(1).map((_, k) => names.lod(k + 1))];
			if (hullTriangles) keep.push(names.collider);
			engineGlb = await writeSubset(doc, keep, (copy, sc, nodes) => {
				// Unity builds a LODGroup on import from sibling meshes named
				// <name>_LOD0, _LOD1, ... under one parent.
				const group = copy.createNode(names.root);
				for (const n of nodes) group.addChild(n);
				sc.addChild(group);
			});
		} else if (preset.id === 'unreal' || preset.id === 'godot') {
			const keep = hullTriangles ? [lod0, names.collider] : [lod0];
			engineGlb = await writeSubset(doc, keep, (copy, sc, nodes) => {
				// Unreal pairs UCX_<mesh>_00 with the mesh of that name; Godot turns
				// a node ending in -convcolonly into a convex collision shape.
				nodes[0].setName(names.root).getMesh().setName(names.root);
				for (const n of nodes) sc.addChild(n);
			});
		} else {
			lodFiles.push({ lod: 0, path: names.lodFile(0), bytes: display, triangles: lodTriangles[0] });
			for (let i = 1; i < preset.lodRatios.length; i++) {
				const bytes = await writeSubset(doc, [`__lod${i}`], (copy, sc, nodes) => {
					nodes[0].setName(names.root);
					sc.addChild(nodes[0]);
				});
				lodFiles.push({ lod: i, path: names.lodFile(i), bytes, triangles: lodTriangles[i] });
			}
		}
	}

	const measured = inspectDocument(await readDoc(display));
	const packed = await packMetalRoughness(doc, engine, names);
	const textures = [];
	if (preset.mainFormat === 'fbx') {
		const seen = new Set();
		for (const texture of doc.getRoot().listTextures()) {
			const uri = texture.getURI();
			if (!uri || seen.has(uri) || !texture.getImage()) continue;
			seen.add(uri);
			const dims = ImageUtils.getSize(texture.getImage(), texture.getMimeType()) || [null, null];
			textures.push({ path: `Textures/${uri}`, bytes: Buffer.from(texture.getImage()), width: dims[0], height: dims[1] });
		}
		textures.push(...packed.files);
	}

	return {
		engine: preset.id,
		name: base,
		names: { root: names.root, collider: hullTriangles ? names.collider : null, mainFile: names.mainFile, folder: names.folder, lods: lodTriangles.map((_, i) => names.lod(i)) },
		rigged,
		display,
		engineGlb,
		lodFiles,
		textures,
		facts: {
			size: fit.size,
			scale: fit.scale,
			heightRequested: Number.isFinite(heightM) && heightM > 0 ? heightM : null,
			pivotAtBottomCentre: measured.pivot.atBottomCentre,
			lodTriangles,
			hullTriangles,
			materials: measured.materials,
			textures: measured.textures,
			scalars: packed.scalars,
			packedMaps: packed.files.map((f) => f.path),
			jointCount: measured.jointCount,
			animations: measured.animations.map((a) => a.name || '(unnamed)'),
			sourceRigged,
		},
		warnings,
	};
}

// ── Readme and zip ──────────────────────────────────────────────────────────

function metres(x) {
	return `${x >= 10 ? x.toFixed(1) : x.toFixed(2)} m`;
}

function count(n) {
	return Number(n).toLocaleString('en-US');
}

const IMPORT_STEPS = {
	unity: (n, shaped) => [
		/\.glb$/i.test(n.mainFile)
			? `Install the glTFast package (Window > Package Manager > Add package by name: com.unity.cloud.gltfast), then drag the ${n.folder} folder into your project's Assets folder.`
			: `Drag the ${n.folder} folder into your project's Assets folder.`,
		/\.glb$/i.test(n.mainFile)
			? `${n.mainFile} imports at its real size: glTF is in metres, like Unity.`
			: `Select ${n.mainFile}. In the Inspector, Model tab, leave Convert Units on: Unity reads the file's unit scale, so one metre in the file is one metre in the scene.`,
		shaped.rigged
			? 'Rig tab: choose Generic, or Humanoid if the skeleton is a humanoid one, then Apply. The Animation tab lists the clips.'
			: `Drag ${n.mainFile} into the scene. Unity builds a LOD Group from the ${n.root}_LOD meshes on its own.`,
		shaped.names.collider
			? `${shaped.names.collider} is the convex collision hull. Select it, remove its Mesh Renderer, add a Mesh Collider, set its mesh to ${shaped.names.collider} and tick Convex.`
			: shaped.rigged
				? 'For collision on a character, add a Capsule Collider or a Character Controller to the root.'
				: null,
	],
	unreal: (n, shaped) => [
		/\.glb$/i.test(n.mainFile)
			? `Drag ${n.mainFile} into the Content Browser (Unreal 5.1 and later import glTF through Interchange).`
			: `Drag ${n.mainFile} into the Content Browser.`,
		shaped.rigged
			? 'In the import dialog, tick Skeletal Mesh and Import Animations, then Import.'
			: `In the import dialog leave Generate Missing Collision off: ${shaped.names.collider ? `${shaped.names.collider} is imported as the custom convex collision.` : 'add a simple collision in the Static Mesh editor.'}`,
		shaped.rigged
			? 'Unreal reads the file\'s unit scale, so the model arrives at its real size.'
			: 'Levels of detail: open the Static Mesh editor, LOD Settings, and set Number of LODs (or enable Nanite). Unreal builds them from this mesh.',
	],
	godot: (n, shaped) => [
		`Copy ${n.mainFile} into your project folder. Godot imports it on its own.`,
		shaped.names.collider
			? `${shaped.names.collider} becomes a StaticBody3D with a convex collision shape on import, and its mesh is removed.`
			: null,
		'Godot generates levels of detail on import (Meshes > Generate LODs is on by default).',
	],
	gltf: (n, shaped) => [
		`Load ${n.root}.glb with your engine's glTF loader (three.js GLTFLoader, Babylon SceneLoader, model-viewer).`,
		shaped.lodFiles.length > 1
			? `${shaped.lodFiles.slice(1).map((f) => f.path).join(' and ')} are lighter levels of detail for distance; swap them in with your LOD system (three.js LOD).`
			: null,
	],
};

/**
 * README.txt for a package, written from measured facts only. Plain ASCII: no
 * engine or text editor mangles it.
 */
export function buildReadme({ shaped, files, fbx = null, createdAt = new Date() }) {
	const preset = presetFor(shaped.engine);
	const f = shaped.facts;
	const n = { ...shaped.names, mainFile: shaped.names.mainFile, folder: shaped.names.folder, root: shaped.names.root };
	const lines = [];
	lines.push(`${shaped.name}: game-ready package for ${preset.label}`);
	lines.push(`Made with three.ws Forge on ${createdAt.toISOString().slice(0, 10)}.`);
	lines.push('');
	lines.push('FILES');
	const pad = Math.max(...files.map((x) => x.path.length), 10) + 2;
	for (const file of files) lines.push(`  ${file.path.padEnd(pad)}${file.describe}`);
	lines.push(`  ${'README.txt'.padEnd(pad)}This file`);
	lines.push('');
	lines.push('IMPORT');
	IMPORT_STEPS[preset.id](n, shaped).filter(Boolean).forEach((step, i) => lines.push(`  ${i + 1}. ${step}`));
	lines.push('');
	lines.push('MEASURED');
	if (fbx?.settings) {
		lines.push(`  FBX axes: up ${fbx.settings.upAxis}, front ${fbx.settings.frontAxis}, ${fbx.settings.metresPerUnit === 1 ? 'one unit per metre' : `${fbx.settings.metresPerUnit} m per unit`} (read from the file's GlobalSettings).`);
		if (fbx.sizeMetres) lines.push(`  FBX size: ${fbx.sizeMetres.map((v) => metres(v)).join(' x ')} along the file's X, Y and Z, measured from its geometry.`);
		for (const problem of fbx.problems) lines.push(`  Note: ${problem}`);
	}
	if (preset.mainFormat === 'glb') lines.push('  GLB axes: up +Y, front +Z, metres (the glTF convention).');
	lines.push(`  Size: ${metres(f.size[0])} wide (X), ${metres(f.size[1])} tall (Y), ${metres(f.size[2])} deep (Z)${f.heightRequested ? `, scaled to the ${metres(f.heightRequested)} height you asked for` : ', as generated (no height was set)'}.`);
	lines.push(`  Pivot: ${f.pivotAtBottomCentre ? 'bottom centre. The model rests on the ground plane, centred.' : 'not at the bottom centre (see the note below).'}`);
	if (f.lodTriangles.length > 1) {
		lines.push(`  Triangles: ${f.lodTriangles.map((t, i) => `LOD${i} ${count(t)}`).join(', ')}.`);
	} else {
		lines.push(`  Triangles: ${count(f.lodTriangles[0])}.`);
	}
	if (shaped.names.collider) lines.push(`  Collision: ${shaped.names.collider}, convex, ${count(f.hullTriangles)} triangles.`);
	lines.push(`  Materials: ${f.materials.length} (${f.materials.map((m) => m.name).join(', ') || 'none'}).`);
	for (const t of f.textures) lines.push(`  Texture ${t.name || t.uri}: ${t.width} x ${t.height} ${String(t.mimeType).replace('image/', '').toUpperCase()}.`);
	for (const s of f.scalars) {
		const smooth = preset.packing === 'metallic-smoothness' ? ` (Unity smoothness ${(1 - s.roughness).toFixed(2)})` : '';
		lines.push(`  ${s.material}: metallic ${s.metallic.toFixed(2)}, roughness ${s.roughness.toFixed(2)}${smooth}. These are constant values, so no map is needed.`);
	}
	for (const p of f.packedMaps) {
		lines.push(preset.packing === 'orm'
			? `  ${p}: occlusion in R, roughness in G, metallic in B. Plug it into the material's ORM input.`
			: `  ${p}: metallic in R, smoothness in A. Set it as the Standard shader's Metallic map.`);
	}
	if (shaped.rigged) {
		lines.push(`  Rig: kept. ${count(f.jointCount)} joints, ${f.animations.length} animation(s)${f.animations.length ? `: ${f.animations.join(', ')}` : ''}. The mesh keeps its original topology, because rebuilding it would break the skin weights.`);
	} else {
		lines.push('  Rig: none.');
	}
	if (shaped.warnings.length) {
		lines.push('');
		lines.push('NOTES');
		for (const w of shaped.warnings) lines.push(`  ${w}`);
	}
	lines.push('');
	return lines.join('\n');
}

/**
 * One zip, one folder, predictable names. Already-compressed payloads (GLB
 * buffers, PNG, JPEG) are stored rather than deflated again.
 */
export async function buildZip(folder, files) {
	const { zipSync, strToU8 } = await import('fflate');
	const entries = {};
	for (const file of files) {
		const data = typeof file.bytes === 'string' ? strToU8(file.bytes) : new Uint8Array(file.bytes);
		const stored = /\.(png|jpe?g|glb)$/i.test(file.path);
		entries[`${folder}/${file.path}`] = [data, { level: stored ? 0 : 6 }];
	}
	return Buffer.from(zipSync(entries, { mtime: new Date('2026-01-01T00:00:00Z') }));
}

function describeFile(path, shaped) {
	const f = shaped.facts;
	if (/\.fbx$/i.test(path)) {
		if (shaped.rigged) return `Skinned mesh, skeleton and ${f.animations.length} animation(s)`;
		const parts = [`Mesh${f.lodTriangles.length > 1 ? ` with ${f.lodTriangles.length} levels of detail` : ''}`];
		if (shaped.names.collider) parts.push('convex collision hull');
		return `${parts.join(' and ')}, binary FBX`;
	}
	if (/_lod\d\.glb$/i.test(path)) return 'Lighter level of detail';
	if (/\.glb$/i.test(path)) {
		if (shaped.rigged) return 'Skinned mesh, skeleton and animations, binary glTF';
		return shaped.engine === 'godot' && shaped.names.collider ? 'Mesh and convex collision hull, binary glTF' : 'Mesh, binary glTF';
	}
	if (/MetallicSmoothness|_ORM\./.test(path)) return 'Packed metal/roughness map';
	if (/\.(png|jpe?g)$/i.test(path)) return `Texture (also embedded in ${shaped.names.mainFile})`;
	return '';
}

/**
 * The full package: readme plus every file, zipped under one folder.
 *
 * @param {object} shaped  the result of shapeGameReady
 * @param {{ fbxBytes?: Buffer|null, fbxCheck?: object|null, fbxError?: string|null, createdAt?: Date }} extra
 * @returns {Promise<{ zip: Uint8Array, zipName: string, mainFile: string, readme: string, warnings: string[], files: {path:string, bytes:number}[] }>}
 *   warnings are the shaping warnings plus, when the FBX was left out, why.
 */
export async function assemblePackage(shaped, { fbxBytes = null, fbxCheck = null, fbxError = null, createdAt = new Date() } = {}) {
	const files = [];
	let mainFile = shaped.names.mainFile;
	let packaged = shaped;
	if (fbxBytes) {
		files.push({ path: mainFile, bytes: fbxBytes });
	} else if (presetFor(shaped.engine).mainFormat === 'fbx' && shaped.engineGlb) {
		// No FBX came back. The engine GLB holds the same meshes, LODs, collider
		// and names the FBX would have, and both Unity (with glTFast) and Unreal
		// (Interchange, 5.1 and later) import it, so the package still holds a
		// model, and the readme says why it is a GLB.
		mainFile = mainFile.replace(/\.fbx$/i, '.glb');
		files.push({ path: mainFile, bytes: shaped.engineGlb });
		const why = fbxError ? ` (${String(fbxError).replace(/[^\x20-\x7e]/g, ' ').slice(0, 200)})` : '';
		packaged = {
			...shaped,
			names: { ...shaped.names, mainFile },
			warnings: [...shaped.warnings, `The FBX could not be made${why}, so ${mainFile} is the model: the same meshes, levels of detail and collider in binary glTF. Unity imports it with the glTFast package; Unreal 5.1 and later import it directly.`],
		};
	}
	if (shaped.engine === 'godot') files.push({ path: mainFile, bytes: shaped.engineGlb });
	for (const lod of shaped.lodFiles) files.push({ path: lod.path, bytes: lod.bytes });
	for (const t of shaped.textures) files.push({ path: t.path, bytes: t.bytes });
	const listed = files.map((file) => ({ path: file.path, describe: describeFile(file.path, packaged) }));
	const readme = buildReadme({ shaped: packaged, files: listed, fbx: fbxCheck, createdAt });
	const zip = await buildZip(shaped.names.folder, [...files, { path: 'README.txt', bytes: readme }]);
	return {
		zip,
		zipName: `${shaped.names.folder}.zip`,
		mainFile,
		readme,
		warnings: packaged.warnings,
		files: [...files.map((f) => ({ path: `${shaped.names.folder}/${f.path}`, bytes: f.bytes.length })), { path: `${shaped.names.folder}/README.txt`, bytes: Buffer.byteLength(readme) }],
	};
}
