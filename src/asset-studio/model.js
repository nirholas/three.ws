// Imported GLB models as paintable plants: rocks, stumps, props, or anything
// made in the Forge. The model is flattened into one part per material,
// stood on the ground at its base centre, and given a zero aWind attribute
// so it shares the scatter's LOD and impostor path with grown plants.

import * as THREE from 'three';
import { patchFoliage } from './materials.js';
import { toFloatAttributes, simplifyParts, triangleCount } from './modelops.js';

let loaderPromise = null;

export function getLoader(renderer) {
	if (loaderPromise) return loaderPromise;
	loaderPromise = Promise.all([
		import('three/addons/loaders/GLTFLoader.js'),
		import('three/addons/loaders/DRACOLoader.js'),
		import('three/addons/loaders/KTX2Loader.js'),
		import('three/addons/libs/meshopt_decoder.module.js'),
	]).then(([{ GLTFLoader }, { DRACOLoader }, { KTX2Loader }, { MeshoptDecoder }]) => {
		const draco = new DRACOLoader();
		draco.setDecoderPath('/three/draco/gltf/');
		const ktx2 = new KTX2Loader();
		ktx2.setTranscoderPath('/scene-studio/basis/');
		ktx2.detectSupport(renderer);
		const loader = new GLTFLoader();
		loader.setDRACOLoader(draco);
		loader.setKTX2Loader(ktx2);
		loader.setMeshoptDecoder(MeshoptDecoder);
		return loader;
	});
	return loaderPromise;
}

const partsCache = new Map();

/**
 * Parses GLB bytes into parts, cached by `key` (the library entry id) so a
 * world with 5,000 copies parses the file once.
 */
export async function loadModelParts(renderer, key, bytes) {
	if (partsCache.has(key)) return partsCache.get(key);
	const loader = await getLoader(renderer);
	let gltf;
	try {
		gltf = await loader.parseAsync(bytes.slice(0), '');
	} catch (err) {
		throw new Error(`That GLB could not be read (${err?.message || 'unknown format'}). Export it again as binary glTF 2.0.`, { cause: err });
	}
	const root = gltf.scene;
	root.updateMatrixWorld(true);
	const byMaterial = new Map();
	root.traverse((o) => {
		if (!o.isMesh) return;
		const mats = Array.isArray(o.material) ? o.material : [o.material];
		// Quantized (meshopt) attributes must become float before transforms bake in.
		const geo = toFloatAttributes(o.geometry.clone());
		geo.applyMatrix4(o.matrixWorld);
		if (Array.isArray(o.material) && geo.groups.length) {
			// Split multi-material meshes into one geometry per group.
			for (const g of geo.groups) {
				const sub = geo.clone();
				sub.setIndex(sub.index ? Array.from(sub.index.array.slice(g.start, g.start + g.count)) : null);
				sub.clearGroups();
				pushPart(byMaterial, mats[g.materialIndex], sub);
			}
		} else pushPart(byMaterial, mats[0], geo);
	});
	if (!byMaterial.size) throw new Error('That GLB has no meshes to paint with.');
	const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
	const box = new THREE.Box3();
	const parts = [];
	for (const [material, geos] of byMaterial) {
		const normalised = geos.map(normaliseAttributes);
		// mergeGeometries needs one attribute set and one index style.
		const anyColor = normalised.some((g) => g.attributes.color);
		for (const g of normalised) {
			if (anyColor && !g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
			if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
		}
		const merged = normalised.length === 1 ? normalised[0] : mergeGeometries(normalised, false);
		if (!merged) continue;
		merged.computeBoundingBox();
		box.union(merged.boundingBox);
		const m = material.clone();
		m.side = material.side;
		patchFoliage(m, { wind: false });
		m.userData = { depth: null, shared: true };
		parts.push({ name: material.name || `part${parts.length}`, geometry: merged, material: m });
	}
	// Stand it on the ground, centred on its footprint.
	const center = box.getCenter(new THREE.Vector3());
	for (const p of parts) p.geometry.translate(-center.x, -box.min.y, -center.z);
	const triangles = parts.reduce((n, p) => n + triangleCount(p.geometry), 0);
	// LOD1 at a quarter of the triangles (never below ~300), simplified in WASM.
	const lod1 = triangles > 600 ? await simplifyParts(parts, Math.max(300 / triangles, 0.25)) : parts;
	const result = { parts, lod1, triangles, height: box.max.y - box.min.y };
	partsCache.set(key, result);
	return result;
}

function pushPart(map, material, geo) {
	if (!map.has(material)) map.set(material, []);
	map.get(material).push(geo);
}

/** Keeps only the attributes every part can share, plus a zero aWind. */
function normaliseAttributes(geo) {
	const g = geo;
	for (const name of Object.keys(g.attributes)) {
		if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
	}
	if (!g.attributes.normal) g.computeVertexNormals();
	if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
	if (g.attributes.color && g.attributes.color.itemSize === 4) {
		const c = g.attributes.color;
		const rgb = new Float32Array(c.count * 3);
		for (let i = 0; i < c.count; i++) {
			rgb[i * 3] = c.getX(i);
			rgb[i * 3 + 1] = c.getY(i);
			rgb[i * 3 + 2] = c.getZ(i);
		}
		g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
	}
	g.setAttribute('aWind', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 4), 4));
	g.morphAttributes = {};
	return g;
}

/** Scaled copies of cached model parts for one library entry; `low` picks LOD1. */
export function scaledModelParts(cached, scale, low = false) {
	return (low ? cached.lod1 : cached.parts).map((p) => {
		const g = p.geometry.clone();
		g.scale(scale, scale, scale);
		return { name: p.name, geometry: g, material: p.material };
	});
}
