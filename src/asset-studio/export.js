// Export from Asset Studio.
//
//  plant GLB   one plant with LOD nodes named <name>_LOD0 / _LOD1 / _LOD2.
//              Unity builds a LODGroup from that suffix on import; LOD2 is two
//              crossed billboard quads cut from the impostor atlas, so it
//              renders in any engine without a custom shader.
//  world GLB   the terrain plus every painted plant as GPU instances
//              (EXT_mesh_gpu_instancing: one mesh, N transforms).
//  engine kit  a zip with each plant's GLB, scatter.json (every instance's
//              position, yaw and scale), the terrain as a 16-bit RAW
//              heightmap and a README with the import steps for Unity, Godot
//              and Unreal.

import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { zipSync, strToU8 } from 'fflate';
import { partsToGroup } from './plant.js';
import { crossedQuadsGroup } from './impostor.js';
import { uprightTexture } from './formats.js';

export function safeName(name) {
	return (
		String(name || 'plant')
			.normalize('NFKD')
			.replace(/[^A-Za-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, 48) || 'plant'
	);
}

// GLTFExporter redraws normal, roughness and metalness maps through a 2D
// canvas (drawImage), which rejects the studio's DataTextures. For the length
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

async function toGlb(object, { animations = [] } = {}) {
	const exporter = new GLTFExporter();
	const restore = withDrawableMaps(object);
	try {
		const result = await exporter.parseAsync(object, { binary: true, onlyVisible: true, animations, maxTextureSize: 4096 });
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

function plainGroup(parts, name) {
	const group = partsToGroup(
		parts.map((p) => ({ ...p, material: plainMaterial(p.material) })),
		name,
	);
	group.traverse((o) => {
		if (o.isMesh) o.name = `${name}_${o.name}`;
	});
	return group;
}

/**
 * An asset with Unity-style LOD naming. `rt` is a PlantRuntime (or any
 * { lod0, lod1, bake }); `collider` adds a convex hull node under the name
 * the target engine treats as collision ({ geometry, name }).
 */
export async function exportPlantGlb(rt, name, { collider = null } = {}) {
	const base = safeName(name);
	const root = new THREE.Group();
	root.name = base;
	const lod0 = plainGroup(rt.lod0, `${base}_LOD0`);
	const lod1 = plainGroup(rt.lod1, `${base}_LOD1`);
	root.add(lod0, lod1);
	if (rt.bake) {
		const lod2 = crossedQuadsGroup(rt.bake, base);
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

/** Terrain + every instance of every plant as EXT_mesh_gpu_instancing. */
export async function exportWorldGlb(scatter, terrainMesh, name = 'foliage_world') {
	const root = new THREE.Group();
	root.name = safeName(name);
	// The editor shades terrain procedurally; bake the same grass / soil /
	// rock split into vertex colours so the export reads the same anywhere.
	const tg = terrainMesh.mesh.geometry.clone();
	const nrm = tg.attributes.normal;
	const colors = new Float32Array(nrm.count * 3);
	const grass = new THREE.Color('#4a6b2a');
	const soil = new THREE.Color('#6b5640');
	const rock = new THREE.Color('#7a7670');
	const c = new THREE.Color();
	for (let i = 0; i < nrm.count; i++) {
		const slope = 1 - nrm.getY(i);
		c.copy(grass).lerp(soil, THREE.MathUtils.smoothstep(slope, 0.12, 0.22)).lerp(rock, THREE.MathUtils.smoothstep(slope, 0.28, 0.42));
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
			const mesh = new THREE.InstancedMesh(part.geometry, plainMaterial(part.material), n);
			mesh.name = `${base}_${part.name}`;
			const d = rt.store.data;
			for (let i = 0; i < n; i++) {
				const o = i * 5;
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

/** The instance table engines import. Rotation is yaw in degrees around +Y. */
export function scatterManifest(scatter, field, plantFiles) {
	const plants = [];
	for (const rt of scatter.plants.values()) {
		const d = rt.store.data;
		const instances = [];
		for (let i = 0; i < rt.store.count; i++) {
			const o = i * 5;
			instances.push([+d[o].toFixed(3), +d[o + 1].toFixed(3), +d[o + 2].toFixed(3), +THREE.MathUtils.radToDeg(d[o + 3]).toFixed(1), +d[o + 4].toFixed(3), rt.store.layer[i]]);
		}
		plants.push({
			id: rt.id,
			name: rt.entry.name,
			kind: rt.kind,
			file: plantFiles.get(rt.id),
			height: +rt.m.height.toFixed(3),
			radius: +rt.m.radius.toFixed(3),
			instances,
		});
	}
	const raw = field.toRaw16();
	return {
		format: 'three.ws/foliage-scatter',
		version: 1,
		units: 'metres',
		up: '+Y',
		instanceFields: ['x', 'y', 'z', 'yawDegrees', 'scale', 'layer'],
		layers: scatter.layers.map((l) => ({ id: l.id, name: l.name })),
		terrain: {
			size: field.size,
			resolution: raw.resolution,
			heightmap: 'terrain_heightmap.raw',
			heightmapFormat: 'uint16 little-endian, row 0 at -Z, column 0 at -X',
			minHeight: +raw.min.toFixed(4),
			maxHeight: +raw.max.toFixed(4),
			origin: [-field.size / 2, raw.min, -field.size / 2],
		},
		plants,
	};
}

const README = (manifest) => `three.ws Asset Studio engine kit
================================

Units are metres, +Y is up. scatter.json lists every painted plant instance as
[x, y, z, yawDegrees, scale, layer].

Terrain
-------
terrain_heightmap.raw is ${manifest.terrain.resolution} x ${manifest.terrain.resolution}, 16-bit little-endian.
Size ${manifest.terrain.size} m. Heights span ${manifest.terrain.minHeight} to ${manifest.terrain.maxHeight} m.

Unity
  1. Create a Terrain. Terrain Settings > Import Raw: Depth 16 bit, Byte Order
     Windows, Resolution ${manifest.terrain.resolution}, Flip Vertically off.
  2. Set Terrain Width/Length to ${manifest.terrain.size} and Height to
     ${(manifest.terrain.maxHeight - manifest.terrain.minHeight).toFixed(3)}, and place it at
     (${manifest.terrain.origin.map((v) => v.toFixed(3)).join(', ')}).
  3. Drop the plants/*.glb files into Assets (glTFast or Unity's glTF importer).
     Nodes ending in _LOD0/_LOD1/_LOD2 become a LODGroup.
  4. Read scatter.json and instantiate each plant at its instances, rotating
     by yawDegrees around Y and scaling uniformly. For terrain trees, add each
     plant as a Tree prototype and set TerrainData.treeInstances instead.

Godot 4
  Import the GLBs, then build a MultiMeshInstance3D per plant from the
  instances in scatter.json (Transform3D(Basis(Vector3.UP, deg_to_rad(yaw))
  .scaled(Vector3.ONE * scale), Vector3(x, y, z))). Load the heightmap into
  an HTerrain or Terrain3D, or use world.glb, which carries the terrain mesh.

Unreal
  Import the heightmap as a Landscape (16-bit RAW) and the GLBs as static
  meshes, then spawn Foliage instances or HISM components from scatter.json.

Any glTF viewer
  world.glb (when included) is the whole scene with GPU instancing
  (EXT_mesh_gpu_instancing).
`;

/** Builds the engine kit zip. `onProgress(label)` reports each real step. */
export async function exportEngineKit(scatter, field, terrainMesh, { includeWorld = true, onProgress = () => {} } = {}) {
	const files = {};
	const plantFiles = new Map();
	for (const rt of scatter.plants.values()) {
		if (!rt.store.count) continue;
		onProgress(`Exporting ${rt.entry.name}`);
		const file = `plants/${safeName(rt.entry.name)}_${rt.id.slice(0, 6)}.glb`;
		files[file] = await exportPlantGlb(rt, rt.entry.name);
		plantFiles.set(rt.id, file);
	}
	onProgress('Writing the scatter table and heightmap');
	const manifest = scatterManifest(scatter, field, plantFiles);
	manifest.plants = manifest.plants.filter((p) => p.instances.length);
	files['scatter.json'] = strToU8(JSON.stringify(manifest));
	files['terrain_heightmap.raw'] = field.toRaw16().bytes;
	files['README.txt'] = strToU8(README(manifest));
	if (includeWorld) {
		onProgress('Exporting the whole world as one GLB');
		files['world.glb'] = await exportWorldGlb(scatter, terrainMesh);
	}
	onProgress('Compressing');
	return zipSync(files, { level: 6 });
}

export function downloadBytes(bytes, filename, type = 'application/octet-stream') {
	const url = URL.createObjectURL(new Blob([bytes], { type }));
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
