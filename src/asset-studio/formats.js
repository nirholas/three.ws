// Export formats beyond glTF for one asset at full detail (LOD0):
//
//  USDZ  Apple's AR format. Opens in AR Quick Look on iPhone and iPad (the
//        "View in AR" button), in Reality Composer and in Blender.
//  OBJ   a zip of model.obj, model.mtl and PNG textures, for tools that
//        predate glTF. Leaf cards keep their cut-out through map_d.
//  STL   a binary, watertight-agnostic mesh in millimetres for slicers and
//        3D printing. No materials, by the format's design.
//
// The studio's textures are DataTextures with rows in GL order and its leaf
// cards are double sided. USDZ and OBJ accept neither as-is, so the export
// copy gets canvas textures in image order and, where a material is double
// sided, a second, mirrored shell of triangles facing the other way.

import * as THREE from 'three';
import { zipSync, strToU8 } from 'fflate';
import { safeName } from './export.js';

let usdzModule = null;
let objModule = null;
let stlModule = null;
const loadUsdz = () => (usdzModule ||= import('three/examples/jsm/exporters/USDZExporter.js'));
const loadObj = () => (objModule ||= import('three/examples/jsm/exporters/OBJExporter.js'));
const loadStl = () => (stlModule ||= import('three/examples/jsm/exporters/STLExporter.js'));

export const FORMATS = Object.freeze([
	{ id: 'glb', label: 'GLB (glTF) with LODs', ext: 'glb', mime: 'model/gltf-binary' },
	{ id: 'usdz', label: 'USDZ (Apple AR, Reality Composer)', ext: 'usdz', mime: 'model/vnd.usdz+zip' },
	{ id: 'obj', label: 'OBJ + MTL + textures (.zip)', ext: 'zip', mime: 'application/zip' },
	{ id: 'stl', label: 'STL for 3D printing (mm)', ext: 'stl', mime: 'model/stl' },
]);

export const formatById = (id) => FORMATS.find((f) => f.id === id) || FORMATS[0];

/** True where the browser can open a USDZ in AR Quick Look (iOS and iPadOS Safari). */
export function canQuickLook() {
	try {
		return document.createElement('a').relList.supports('ar');
	} catch {
		return false;
	}
}

// ── Textures ─────────────────────────────────────────────────────────────────

const MAP_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'];

/** A canvas holding `texture` in image order (row 0 at the top, v = 1). */
export function textureToCanvas(texture) {
	const img = texture.image;
	if (!img) return null;
	if (img.data && img.width && img.height) {
		const { width, height, data } = img;
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const g = canvas.getContext('2d');
		const out = g.createImageData(width, height);
		const row = width * 4;
		const src = data instanceof Uint8Array || data instanceof Uint8ClampedArray ? data : null;
		if (!src || src.length < row * height) return null;
		// DataTexture rows run bottom-up (v = 0 first); images run top-down.
		for (let y = 0; y < height; y++) out.data.set(src.subarray(y * row, y * row + row), (height - 1 - y) * row);
		g.putImageData(out, 0, 0);
		return canvas;
	}
	const drawable =
		(typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) ||
		(typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) ||
		(typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas) ||
		(typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap);
	// Compressed (KTX2) textures have no pixels the page can read: the copy goes without that map.
	if (!drawable) return null;
	if (texture.flipY === false) {
		// An image uploaded without flipY is already bottom-up in GL terms; turn it upright.
		const canvas = document.createElement('canvas');
		canvas.width = img.width;
		canvas.height = img.height;
		const g = canvas.getContext('2d');
		g.translate(0, canvas.height);
		g.scale(1, -1);
		g.drawImage(img, 0, 0);
		return canvas;
	}
	return img;
}

/** A canvas-backed copy of `texture` (cached per texture), or null when it has no readable pixels. */
export function uprightTexture(texture, cache) {
	if (!texture) return null;
	if (cache.has(texture)) return cache.get(texture);
	const canvas = textureToCanvas(texture);
	let out = null;
	if (canvas) {
		out = new THREE.CanvasTexture(canvas);
		out.flipY = true;
		out.colorSpace = texture.colorSpace;
		out.wrapS = texture.wrapS;
		out.wrapT = texture.wrapT;
		out.repeat.copy(texture.repeat);
		out.offset.copy(texture.offset);
		out.channel = texture.channel;
		out.name = texture.name;
	}
	cache.set(texture, out);
	return out;
}

// ── Geometry ─────────────────────────────────────────────────────────────────

/** The same triangles facing the other way, normals flipped. */
export function backfaceCopy(geometry) {
	const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
	const pos = g.attributes.position;
	for (let i = 0; i < pos.count; i += 3) {
		for (const name of Object.keys(g.attributes)) {
			const a = g.attributes[name];
			for (let k = 0; k < a.itemSize; k++) {
				const t = a.array[(i + 1) * a.itemSize + k];
				a.array[(i + 1) * a.itemSize + k] = a.array[(i + 2) * a.itemSize + k];
				a.array[(i + 2) * a.itemSize + k] = t;
			}
		}
	}
	const n = g.attributes.normal;
	if (n) for (let i = 0; i < n.array.length; i++) n.array[i] = -n.array[i];
	for (const name of Object.keys(g.attributes)) g.attributes[name].needsUpdate = true;
	return g;
}

function plainMeshMaterial(material, texCache) {
	const m = new THREE.MeshStandardMaterial({
		name: material.name || 'material',
		color: material.color?.clone() ?? new THREE.Color(1, 1, 1),
		roughness: material.roughness ?? 0.8,
		metalness: material.metalness ?? 0,
		vertexColors: !!material.vertexColors,
		alphaTest: material.alphaTest || 0,
		transparent: !!material.transparent,
		opacity: material.opacity ?? 1,
		side: THREE.FrontSide,
	});
	if (material.emissive) m.emissive.copy(material.emissive);
	if (material.normalScale) m.normalScale.copy(material.normalScale);
	for (const key of MAP_KEYS) if (material[key]) m[key] = uprightTexture(material[key], texCache);
	return m;
}

/**
 * A self-contained copy of `object` for USDZ and OBJ: baked world
 * transforms, front-sided plain PBR materials with canvas textures, and a
 * mirrored shell for every double-sided material.
 */
export function exportCopy(object, name) {
	object.updateMatrixWorld(true);
	const root = new THREE.Group();
	root.name = name;
	const texCache = new Map();
	const matCache = new Map();
	let i = 0;
	object.traverse((o) => {
		if (!o.isMesh || !o.visible || o.isInstancedMesh) return;
		const mats = Array.isArray(o.material) ? o.material : [o.material];
		const material = mats[0];
		if (!matCache.has(material)) matCache.set(material, plainMeshMaterial(material, texCache));
		const plain = matCache.get(material);
		const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
		// Exporters only read standard attributes; drop the wind data to keep files lean.
		for (const key of Object.keys(geometry.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(key)) geometry.deleteAttribute(key);
		const mesh = new THREE.Mesh(geometry, plain);
		mesh.name = `${name}_${o.name || 'mesh'}_${i++}`;
		root.add(mesh);
		if (material.side === THREE.DoubleSide) {
			const back = new THREE.Mesh(backfaceCopy(geometry), plain);
			back.name = `${mesh.name}_back`;
			root.add(back);
		}
	});
	return root;
}

export function disposeExportCopy(root) {
	const seen = new Set();
	root.traverse((o) => {
		if (!o.isMesh) return;
		o.geometry.dispose();
		if (seen.has(o.material)) return;
		seen.add(o.material);
		for (const key of MAP_KEYS) o.material[key]?.dispose();
		o.material.dispose();
	});
}

// ── Writers ──────────────────────────────────────────────────────────────────

export async function toUsdz(object, name) {
	const { USDZExporter } = await loadUsdz();
	const copy = exportCopy(object, safeName(name));
	try {
		const bytes = await new USDZExporter().parseAsync(copy, { quickLookCompatible: true, maxTextureSize: 2048, ar: { anchoring: { type: 'plane' }, planeAnchoring: { alignment: 'horizontal' } } });
		return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	} finally {
		disposeExportCopy(copy);
	}
}

async function canvasPng(canvas) {
	const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not encode a texture.'))), 'image/png'));
	return new Uint8Array(await blob.arrayBuffer());
}

const mtlNumber = (v) => Number(v).toFixed(4);

/** model.obj + model.mtl + textures, zipped. */
export async function toObjZip(object, name) {
	const { OBJExporter } = await loadObj();
	const base = safeName(name);
	const copy = exportCopy(object, base);
	try {
		const files = {};
		const mtl = [`# ${base}, exported by three.ws Asset Studio`, ''];
		const written = new Map();
		const seen = new Set();
		let n = 0;
		for (const mesh of copy.children) {
			const m = mesh.material;
			if (seen.has(m)) continue;
			seen.add(m);
			m.name = `${safeName(m.name)}_${n++}`;
			mtl.push(`newmtl ${m.name}`, `Kd ${mtlNumber(m.color.r)} ${mtlNumber(m.color.g)} ${mtlNumber(m.color.b)}`, 'Ka 0 0 0', 'Ks 0.04 0.04 0.04', `Ns ${mtlNumber((1 - m.roughness) * 200 + 4)}`, 'illum 2');
			const texFile = async (tex, suffix) => {
				if (!tex) return null;
				if (written.has(tex)) return written.get(tex);
				const file = `${base}_${m.name}_${suffix}.png`;
				files[file] = await canvasPng(tex.image);
				written.set(tex, file);
				return file;
			};
			const kd = await texFile(m.map, 'color');
			if (kd) mtl.push(`map_Kd ${kd}`);
			if (kd && m.alphaTest > 0) mtl.push(`map_d -imfchan m ${kd}`);
			const bump = await texFile(m.normalMap, 'normal');
			if (bump) mtl.push(`norm ${bump}`, `map_Bump ${bump}`);
			const rough = await texFile(m.roughnessMap, 'roughness');
			if (rough) mtl.push(`map_Pr ${rough}`);
			mtl.push('');
		}
		const obj = `# ${base}, exported by three.ws Asset Studio\nmtllib ${base}.mtl\n${new OBJExporter().parse(copy)}`;
		files[`${base}.obj`] = strToU8(obj);
		files[`${base}.mtl`] = strToU8(mtl.join('\n'));
		return zipSync(files, { level: 6 });
	} finally {
		disposeExportCopy(copy);
	}
}

/** Binary STL in millimetres, Z up (the slicer convention). */
export async function toStl(object, name) {
	const { STLExporter } = await loadStl();
	const copy = exportCopy(object, safeName(name));
	try {
		const toPrint = new THREE.Matrix4().makeRotationX(Math.PI / 2).premultiply(new THREE.Matrix4().makeScale(1000, 1000, 1000));
		// Only the front shell: a slicer closes the surface itself.
		for (const mesh of [...copy.children]) {
			if (mesh.name.endsWith('_back')) copy.remove(mesh);
			else mesh.geometry.applyMatrix4(toPrint);
		}
		const data = new STLExporter().parse(copy, { binary: true });
		return new Uint8Array(data.buffer ?? data);
	} finally {
		disposeExportCopy(copy);
	}
}
