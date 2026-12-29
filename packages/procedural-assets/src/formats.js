// Export beyond glTF, for static meshes with one material each:
//
//   USDZ  Apple's AR format.
//   OBJ   a zip of .obj, .mtl and PNG textures.
//   STL   binary, in millimetres and Z up, without materials.
//
// The textures here are DataTextures with rows bottom-up and leaf cards are
// double sided. USDZ and OBJ take neither, so the export copy gets canvas
// textures and, where a material is double sided, a second shell of triangles
// facing the other way. Needs a browser.

import * as THREE from 'three';
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js';
import { safeName } from './name.js';
import { makeCanvas, pixelsToCanvas, canvasToPng } from './textures.js';
import { toFloatAttributes } from './modelops.js';

// ── Textures ─────────────────────────────────────────────────────────────────

const MAP_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'];

/**
 * A canvas (or image) holding `texture` upright, or null when its pixels
 * cannot be read: compressed textures and anything but RGBA bytes.
 */
export function textureToCanvas(texture) {
	const img = texture.image;
	if (!img) return null;
	const { width, height, data } = img;
	if (data) {
		const bytes = data instanceof Uint8Array || data instanceof Uint8ClampedArray;
		return bytes && data.length === width * height * 4 ? pixelsToCanvas(data, width, height) : null;
	}
	const drawable = ['HTMLImageElement', 'HTMLCanvasElement', 'OffscreenCanvas', 'ImageBitmap'].some((name) => globalThis[name] && img instanceof globalThis[name]);
	if (!drawable) return null;
	if (texture.flipY) return img;
	const canvas = makeCanvas(width, height);
	const g = canvas.getContext('2d');
	g.translate(0, height);
	g.scale(1, -1);
	g.drawImage(img, 0, 0);
	return canvas;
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

/** Turns every triangle around, for a mesh mirrored by a negative scale. */
function flipWinding(geometry) {
	if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
	const { index } = geometry;
	for (let i = 0; i + 2 < index.count; i += 3) {
		const b = index.getX(i + 1);
		index.setX(i + 1, index.getX(i + 2));
		index.setX(i + 2, b);
	}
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
	object.traverseVisible((o) => {
		if (!o.isMesh) return;
		if (o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) throw new TypeError('Only static meshes with one material each can be exported to this format.');
		const material = o.material;
		if (!matCache.has(material)) matCache.set(material, plainMeshMaterial(material, texCache));
		const plain = matCache.get(material);
		const geometry = o.geometry.clone();
		for (const key of Object.keys(geometry.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(key)) geometry.deleteAttribute(key);
		toFloatAttributes(geometry).applyMatrix4(o.matrixWorld);
		if (o.matrixWorld.determinant() < 0) flipWinding(geometry);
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

/** USDZ materials ignore vertex colours: give each mesh a material with their average. */
function averageVertexColors(copy) {
	for (const mesh of copy.children) {
		const c = mesh.geometry.attributes.color;
		if (!c || !mesh.material.vertexColors) continue;
		const sum = [0, 0, 0];
		for (let i = 0; i < c.count; i++) for (let k = 0; k < 3; k++) sum[k] += c.array[i * c.itemSize + k] / c.count;
		mesh.material = mesh.material.clone();
		mesh.material.color.multiply(new THREE.Color(...sum));
	}
}

/** `object` as USDZ bytes, set up for AR Quick Look on a horizontal plane. */
export async function toUsdz(object, name) {
	const { USDZExporter } = await import('three/addons/exporters/USDZExporter.js');
	const copy = exportCopy(object, safeName(name));
	try {
		averageVertexColors(copy);
		const bytes = await new USDZExporter().parseAsync(copy, { quickLookCompatible: true, maxTextureSize: 2048, ar: { anchoring: { type: 'plane' }, planeAnchoring: { alignment: 'horizontal' } } });
		return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	} finally {
		disposeExportCopy(copy);
	}
}

const mtlNumber = (v) => Number(v).toFixed(4);

/** `object` as a zip with <name>.obj, <name>.mtl and its textures as PNG. */
export async function toObjZip(object, name) {
	const { OBJExporter } = await import('three/addons/exporters/OBJExporter.js');
	const base = safeName(name);
	const copy = exportCopy(object, base);
	try {
		const files = {};
		const mtl = [`# ${base}`, ''];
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
				files[file] = await canvasToPng(tex.image);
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
		const obj = `# ${base}\nmtllib ${base}.mtl\n${new OBJExporter().parse(copy)}`;
		files[`${base}.obj`] = strToU8(obj);
		files[`${base}.mtl`] = strToU8(mtl.join('\n'));
		return zipSync(files, { level: 6 });
	} finally {
		disposeExportCopy(copy);
	}
}

/**
 * `object` as binary STL bytes, in millimetres and Z up. Leaves and petals are
 * flat cards, so most plants are not closed solids; rocks are.
 */
export async function toStl(object, name) {
	const { STLExporter } = await import('three/addons/exporters/STLExporter.js');
	const copy = exportCopy(object, safeName(name));
	try {
		const toPrint = new THREE.Matrix4().makeRotationX(Math.PI / 2).premultiply(new THREE.Matrix4().makeScale(1000, 1000, 1000));
		// STL has no sides, so the mirrored shells would only double the surface.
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
