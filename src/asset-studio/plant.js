// Plant assembly: species params + seed + season → render parts per LOD.
// A part is { name, geometry, material }; the editor wraps parts in Meshes
// for the design view and in InstancedMeshes for painting, and the exporter
// writes the same parts to glTF. Textures and materials are cached by the
// inputs that shape them, so repainting 10,000 oaks builds one oak.

import * as THREE from 'three';
import { buildTree } from './grow-tree.js';
import { buildGrass, buildFlower, buildFern, buildMushroom, buildCactus, buildSucculent, buildRock } from './grow-herb.js';
import { paintFoliageCard, paintFrondCard, paintBark, paintSpotCard } from './textures.js';
import { barkMaterial, leafMaterial, vertexColorFoliage, solidMaterial } from './materials.js';
import { scaledModelParts } from './model.js';
import { buildBuilding } from './building.js';
import { generatePbr, pbrMaterial } from './pbr.js';

const texCache = new Map();
const imgCache = new Map();

let transient = false;

/**
 * Material cache keyed by everything that shapes the texture. A hit moves
 * the entry to the back, so the Map's order is least-recently-used first.
 * While `transient` is set (thumbnails), nothing is cached.
 */
function cached(key, make) {
	if (transient) return make();
	if (texCache.has(key)) {
		const v = texCache.get(key);
		texCache.delete(key);
		texCache.set(key, v);
		return v;
	}
	const v = make();
	texCache.set(key, v);
	return v;
}

/** Frees a material, its textures and its shadow-pass twin. */
export function disposeMaterial(m) {
	if (!m) return;
	for (const k of ['map', 'normalMap', 'roughnessMap', 'aoMap']) m[k]?.dispose();
	m.userData?.depth?.dispose();
	m.dispose();
}

/**
 * Evicts least-recently-used materials beyond `max`, skipping any material
 * still drawn somewhere (`inUse`). Dragging a colour picker creates a new
 * texture per step; this keeps that from piling up.
 */
export function trimCache(inUse, max = 40) {
	for (const [key, mat] of texCache) {
		if (texCache.size <= max) break;
		if (inUse.has(mat)) continue;
		texCache.delete(key);
		disposeMaterial(mat);
	}
}

/** Builds parts that share nothing with the cache; free them with disposeTransient. */
export function buildTransientParts(entry, opts) {
	transient = true;
	try {
		return buildParts(entry, opts);
	} finally {
		transient = false;
	}
}

export function disposeTransient(parts) {
	for (const p of parts) {
		p.geometry.dispose();
		// Imported-model materials belong to the model cache, not to this build.
		if (!p.material.userData?.shared) disposeMaterial(p.material);
	}
}

/** The custom image a plant uses: petals for flowers, leaves for everything else. */
export function customImageUrl(params) {
	return params.kind === 'flower' ? params.customPetal || null : params.customLeaf || null;
}

/** Loads a custom (photo or AI) leaf image once; resolves to an ImageBitmap. */
export function loadCustomImage(url) {
	if (!url) return Promise.resolve(null);
	if (!imgCache.has(url)) {
		imgCache.set(
			url,
			fetch(url)
				.then((r) => {
					if (!r.ok) throw new Error(`Could not load the custom leaf image (${r.status}).`);
					return r.blob();
				})
				.then((b) => createImageBitmap(b)),
		);
	}
	return imgCache.get(url);
}

/** Kinds that read as ground cover: no impostor, culled at the detail distance. */
/** Kinds the world can paint (materials and characters are made, not scattered). */
export function isPlaceable(kind) {
	return kind !== 'material' && kind !== 'character';
}

export function isGroundCover(kind) {
	return kind === 'grass' || kind === 'flower' || kind === 'fern' || kind === 'mushroom' || kind === 'succulent';
}

function leafCardFor(p, seed, season, image) {
	const key = `leaf|${p.leafProfile}|${p.leafLayout}|${p.leafCount}|${p.leafColor}|${p.stemColor}|${p.colorVariance}|${(p.autumn || []).join(',')}|${season}|${seed}|${p.customLeaf || ''}`;
	return cached(key, () => {
		const card = paintFoliageCard({
			profile: p.leafProfile,
			layout: p.leafLayout,
			count: p.leafCount,
			leafColor: p.leafColor,
			stemColor: p.stemColor,
			colorVariance: p.colorVariance,
			autumn: p.autumn,
			season,
			seed,
			image,
		});
		return leafMaterial({ map: card.map, normalMap: card.normalMap });
	});
}

function barkFor(type, color, seed) {
	return cached(`bark|${type}|${color}|${seed}`, () => barkMaterial(paintBark(type, color, seed)));
}

/**
 * Builds the parts for one plant at one detail level. `image` is the custom
 * leaf/petal bitmap when the plant has one (see loadCustomImage); `model` the
 * parsed parts of an imported GLB (see model.js).
 */
export function buildParts(entry, { detail = 1, season = 'summer', image = null, model = null } = {}) {
	const p = entry.params;
	const seed = entry.seed;
	const kind = p.kind;
	const parts = [];
	const add = (name, geometry, material) => {
		if (geometry) parts.push({ name, geometry, material });
	};

	if (kind === 'model') {
		// Imported GLB: the same mesh at every LOD; distance is handled by the impostor.
		if (model) for (const part of scaledModelParts(model, p.scale ?? 1, detail < 1)) parts.push(part);
	} else if (kind === 'building') {
		const g = buildBuilding(p, seed);
		// Wall and roof textures depend only on family and colour, so reseeding
		// a building (which reshuffles blank bays) never repaints them.
		add('walls', g.walls, cached(`bwall|${p.wall}|${p.wallColor}`, () => pbrMaterial(generatePbr(p.wall, { color: p.wallColor }, 'wall', 512), { name: 'walls' })));
		add('roof', g.roof, cached(`broof|${p.roofMaterial}|${p.roofColor}`, () => pbrMaterial(generatePbr(p.roofMaterial, { color: p.roofColor }, 'roof', 512), { name: 'roof' })));
		add('glass', g.glass, cached(`bglass|${p.glassColor}`, () => new THREE.MeshStandardMaterial({ name: 'glass', color: p.glassColor, roughness: 0.06, metalness: 0.4, envMapIntensity: 1.4 })));
		add('trim', g.trim, cached(`btrim|${p.trimColor}`, () => new THREE.MeshStandardMaterial({ name: 'trim', color: p.trimColor, roughness: 0.6 })));
	} else if (kind === 'tree' || kind === 'bush' || kind === 'palm') {
		const g = buildTree(p, seed, { detail, season });
		add('bark', g.bark, barkFor(p.barkType, p.barkColor, seed));
		if (g.leaves) add('leaves', g.leaves, leafCardFor(p, seed, season, image));
		if (g.fronds) {
			const mat = cached(`frond|palm|${p.leafColor}|${season}|${seed}`, () => {
				const card = paintFrondCard({ kind: 'palm', leafColor: p.leafColor, stemColor: p.stemColor, season, seed, count: 26 });
				return leafMaterial({ map: card.map, normalMap: card.normalMap, name: 'fronds' });
			});
			add('fronds', g.fronds, mat);
		}
	} else if (kind === 'grass') {
		const g = buildGrass(p, seed, { detail, season });
		add('blades', g.blades, cached('grass-blades', () => vertexColorFoliage('blades')));
		add('heads', g.heads, cached(`heads|${p.headColor}`, () => solidMaterial('heads', p.headColor, { roughness: 0.75 })));
	} else if (kind === 'flower') {
		const g = buildFlower(p, seed, { detail });
		add('stems', g.stems, cached(`fstem|${p.leafColor}`, () => solidMaterial('stems', new THREE.Color(p.leafColor).multiplyScalar(0.85), { roughness: 0.7 })));
		add(
			'leaves',
			g.leaves,
			cached(`fleaf|${p.leafProfile}|${p.leafColor}|${seed}`, () => {
				const card = paintFoliageCard({ layout: 'single', profile: p.leafProfile, leafColor: p.leafColor, season: 'summer', seed, colorVariance: 0.6 });
				return leafMaterial({ map: card.map, normalMap: card.normalMap });
			}),
		);
		add(
			'petals',
			g.petals,
			cached(`petal|${p.petalProfile}|${p.petalColor}|${p.petalBase}|${seed}|${p.customPetal || ''}`, () => {
				const card = paintFoliageCard({ layout: 'single', profile: p.petalProfile, leafColor: p.petalColor, petalBase: p.petalBase, season: 'summer', seed, colorVariance: 0.4, image });
				const m = leafMaterial({ map: card.map, normalMap: card.normalMap, name: 'petals', roughness: 0.55 });
				m.alphaTest = 0.35;
				return m;
			}),
		);
		add('centers', g.centers, cached(`center|${p.centerColor}|${seed}`, () => solidMaterial('centers', '#ffffff', { map: paintSpotCard(p.centerColor, seed), roughness: 0.9 })));
	} else if (kind === 'fern') {
		const g = buildFern(p, seed, { detail });
		const mat = cached(`frond|fern|${p.leafProfile}|${p.leafColor}|${p.pinnae}|${season}|${seed}`, () => {
			const card = paintFrondCard({ kind: 'fern', profile: p.leafProfile, leafColor: p.leafColor, season, seed, count: p.pinnae, autumn: ['#a8782a', '#8f5f24', '#b9923a'] });
			return leafMaterial({ map: card.map, normalMap: card.normalMap, name: 'fronds' });
		});
		add('fronds', g.fronds, mat);
	} else if (kind === 'mushroom') {
		const g = buildMushroom(p, seed, { detail });
		add('stems', g.stems, cached(`mstem|${p.stemColor}|${seed}`, () => solidMaterial('stems', '#ffffff', { map: paintSpotCard(p.stemColor, seed), roughness: 0.85 })));
		add('caps', g.caps, cached(`cap|${p.capColor}|${p.spots}|${p.spotColor}|${seed}`, () => solidMaterial('caps', '#ffffff', { map: paintSpotCard(p.capColor, seed, p.spots, p.spotColor), roughness: 0.55 })));
		add('gills', g.gills, cached(`gill|${p.gillColor}`, () => solidMaterial('gills', p.gillColor, { roughness: 0.9, side: THREE.DoubleSide })));
	} else if (kind === 'cactus') {
		const g = buildCactus(p, seed, { detail });
		add('body', g.body, cached(`cactus|${p.barkColor}|${seed}`, () => barkMaterial(paintBark('cactus', p.barkColor, seed))));
		if (g.blooms && p.bloomColor) add('blooms', g.blooms, cached(`bloom|${p.bloomColor}`, () => solidMaterial('blooms', p.bloomColor, { roughness: 0.6, side: THREE.DoubleSide })));
	} else if (kind === 'succulent') {
		const g = buildSucculent(p, seed, { detail });
		add('leaves', g.leaves, cached('succulent', () => vertexColorFoliage('leaves', { roughness: 0.55 })));
	} else if (kind === 'rock') {
		const g = buildRock(p, seed, { detail });
		add(
			'rock',
			g.rock,
			cached(`rock|${p.rockColor}|${seed}`, () => {
				const t = paintBark('smooth', p.rockColor, `${seed}:rock`);
				const m = solidMaterial('rock', '#ffffff', { map: t.map, normalMap: t.normalMap, roughness: 0.95 });
				return m;
			}),
		);
	}
	return parts;
}

/** Bounding numbers the scatter and impostor baker need. */
export function measureParts(parts) {
	const box = new THREE.Box3();
	for (const part of parts) {
		part.geometry.computeBoundingBox();
		box.union(part.geometry.boundingBox);
	}
	const size = box.getSize(new THREE.Vector3());
	return {
		box,
		height: Math.max(0.01, box.max.y),
		radius: Math.max(0.01, Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z))),
		width: Math.max(size.x, size.z),
	};
}

export function countTriangles(parts) {
	let tris = 0;
	for (const part of parts) tris += (part.geometry.index ? part.geometry.index.count : part.geometry.attributes.position.count) / 3;
	return Math.round(tris);
}

/** Meshes for the design view (and for export). */
export function partsToGroup(parts, name = 'plant') {
	const group = new THREE.Group();
	group.name = name;
	for (const part of parts) {
		const mesh = new THREE.Mesh(part.geometry, part.material);
		mesh.name = part.name;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		if (part.material.userData.depth) mesh.customDepthMaterial = part.material.userData.depth;
		group.add(mesh);
	}
	return group;
}

export function disposeParts(parts) {
	for (const part of parts) part.geometry.dispose();
}
