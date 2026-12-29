// glTF export: one asset with its levels of detail, or a whole scattered world
// with GPU instancing (EXT_mesh_gpu_instancing). Needs a browser.

import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { partsToGroup } from './plant.js';
import { crossedQuadsGroup } from './impostor.js';
import { TERRAIN_COLORS } from './terrain.js';
import { STRIDE } from './scatter.js';
import { safeName } from './name.js';
import { uprightTexture } from './formats.js';

// GLTFExporter redraws normal, roughness and metalness maps through a 2D
// canvas (drawImage), which rejects DataTextures. For the length
// of one export, every map whose image is raw pixels is swapped for an
// upright canvas copy, then the original goes back.
function withDrawableMaps(object) {
	const cache = new Map();
	const swaps = [];
	object.traverse((o) => {
		if (!o.material) return;
		for (const material of Array.isArray(o.material) ? o.material : [o.material]) {
			for (const [key, tex] of Object.entries(material)) {
				if (!tex?.isTexture || !tex.image?.data) continue;
				const copy = uprightTexture(tex, cache);
				if (!copy) continue;
				swaps.push([material, key, tex]);
				material[key] = copy;
			}
		}
	});
	return () => {
		for (const [material, key, tex] of swaps.reverse()) material[key] = tex;
		for (const copy of cache.values()) copy?.dispose();
	};
}

async function toGlb(object) {
	const exporter = new GLTFExporter();
	const restore = withDrawableMaps(object);
	try {
		const result = await exporter.parseAsync(object, { binary: true, onlyVisible: true, maxTextureSize: 4096 });
		return new Uint8Array(result);
	} finally {
		restore();
	}
}

/** Strips the onBeforeCompile hooks so exported materials are plain PBR. */
function plainMaterial(material) {
	const m = material.clone();
	m.onBeforeCompile = () => {};
	m.customProgramCacheKey = () => '';
	m.userData = {};
	return m;
}

/** The same geometry, sharing its data, without the attribute only our shaders read. */
function plainGeometry(geometry) {
	const g = new THREE.BufferGeometry().setIndex(geometry.index);
	for (const [name, attribute] of Object.entries(geometry.attributes)) if (name !== 'aWind') g.setAttribute(name, attribute);
	return g;
}

function plainGroup(parts, name) {
	const group = partsToGroup(
		parts.map((p) => ({ ...p, geometry: plainGeometry(p.geometry), material: plainMaterial(p.material) })),
		name,
	);
	group.traverse((o) => {
		if (o.isMesh) o.name = `${name}_${o.name}`;
	});
	return group;
}

/**
 * One asset as GLB bytes, with a node per level of detail: <name>_LOD0,
 * <name>_LOD1 and, when there is a bake, <name>_LOD2 (crossed billboards).
 * glTF itself has no levels of detail, so a plain viewer shows all of them at
 * once: leave out `lod1` and `bake` for a file with only the full model.
 * `lods` is { lod0, lod1, bake }, which a PlantRuntime also has. `collider`
 * ({ geometry, name }) adds one more node with that name.
 */
export async function exportPlantGlb(lods, name, { collider = null } = {}) {
	const base = safeName(name);
	const root = new THREE.Group();
	root.name = base;
	root.add(plainGroup(lods.lod0, `${base}_LOD0`));
	if (lods.lod1) root.add(plainGroup(lods.lod1, `${base}_LOD1`));
	if (lods.bake) {
		const lod2 = crossedQuadsGroup(lods.bake, base);
		lod2.name = `${base}_LOD2`;
		root.add(lod2);
	}
	if (collider) {
		const hull = new THREE.Mesh(collider.geometry, new THREE.MeshBasicMaterial({ name: 'collider', color: 0x00ff88, wireframe: true }));
		hull.name = collider.name;
		root.add(hull);
	}
	return toGlb(root);
}

/**
 * The terrain and every instance at full detail as GLB bytes, one instanced
 * mesh per part. Hidden layers are included. The viewer must support
 * EXT_mesh_gpu_instancing.
 */
export async function exportWorldGlb(scatter, terrainMesh, name = 'world') {
	const root = new THREE.Group();
	root.name = safeName(name);
	// terrainMaterial shades by slope in its shader; approximate that with
	// vertex colours.
	const tg = terrainMesh.mesh.geometry.clone();
	const nrm = tg.attributes.normal;
	const colors = new Float32Array(nrm.count * 3);
	const { uGrass, uSoil, uRock } = TERRAIN_COLORS;
	const c = new THREE.Color();
	for (let i = 0; i < nrm.count; i++) {
		const slope = 1 - nrm.getY(i);
		c.copy(uGrass.value).lerp(uSoil.value, THREE.MathUtils.smoothstep(slope, 0.12, 0.22)).lerp(uRock.value, THREE.MathUtils.smoothstep(slope, 0.28, 0.42));
		c.toArray(colors, i * 3);
	}
	tg.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
	const terrain = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
	terrain.name = 'terrain';
	root.add(terrain);
	const m = new THREE.Matrix4();
	const q = new THREE.Quaternion();
	const p = new THREE.Vector3();
	const s = new THREE.Vector3();
	const up = new THREE.Vector3(0, 1, 0);
	for (const rt of scatter.plants.values()) {
		const n = rt.store.count;
		if (!n) continue;
		const base = safeName(rt.entry.name);
		const plant = new THREE.Group();
		plant.name = base;
		for (const part of rt.lod0) {
			const mesh = new THREE.InstancedMesh(plainGeometry(part.geometry), plainMaterial(part.material), n);
			mesh.name = `${base}_${part.name}`;
			const d = rt.store.data;
			for (let i = 0; i < n; i++) {
				const o = i * STRIDE;
				p.set(d[o], d[o + 1], d[o + 2]);
				q.setFromAxisAngle(up, d[o + 3]);
				s.setScalar(d[o + 4]);
				mesh.setMatrixAt(i, m.compose(p, q, s));
			}
			plant.add(mesh);
		}
		root.add(plant);
	}
	return toGlb(root);
}
