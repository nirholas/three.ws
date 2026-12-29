// Scatter: painted instances on a terrain. Each asset in the world
// keeps a compact instance store (x, y, z, yaw, scale + layer). update()
// sorts visible instances into three buckets by camera
// distance (full detail, low detail, impostor), culls by frustum, and writes
// one shared instance-matrix buffer per bucket that all of that LOD's parts
// draw from. Painting fills a brush disk up to a target density while
// keeping a minimum spacing. Keep `group` at the origin, unscaled and
// unrotated: culling and painting work in world coordinates.

import * as THREE from 'three';
import { buildParts, measureParts, countTriangles, isGroundCover, disposeParts } from './plant.js';
import { bakeImpostor, impostorMaterial, impostorQuad } from './impostor.js';
import { createRng } from './rng.js';

/** Floats per instance: x, y, z, yaw, scale. */
export const STRIDE = 5;

export class InstanceStore {
	constructor(capacity = 64) {
		this.data = new Float32Array(capacity * STRIDE);
		this.layer = new Uint8Array(capacity);
		this.count = 0;
	}

	get capacity() {
		return this.layer.length;
	}

	grow(min) {
		if (this.capacity >= min) return;
		let cap = Math.max(1, this.capacity);
		while (cap < min) cap *= 2;
		const d = new Float32Array(cap * STRIDE);
		d.set(this.data.subarray(0, this.count * STRIDE));
		const l = new Uint8Array(cap);
		l.set(this.layer.subarray(0, this.count));
		this.data = d;
		this.layer = l;
	}

	add(x, y, z, yaw, scale, layer) {
		this.grow(this.count + 1);
		const o = this.count * STRIDE;
		this.data[o] = x;
		this.data[o + 1] = y;
		this.data[o + 2] = z;
		this.data[o + 3] = yaw;
		this.data[o + 4] = scale;
		this.layer[this.count] = layer;
		return this.count++;
	}

	/** Swap-remove: O(1), order is not meaningful. */
	removeAt(i) {
		const last = this.count - 1;
		if (i !== last) {
			this.data.copyWithin(i * STRIDE, last * STRIDE, last * STRIDE + STRIDE);
			this.layer[i] = this.layer[last];
		}
		this.count--;
	}

	snapshot() {
		return { data: this.data.slice(0, this.count * STRIDE), layer: this.layer.slice(0, this.count), count: this.count };
	}

	restore(s) {
		this.count = 0;
		this.grow(Math.max(64, s.count));
		this.data.set(s.data);
		this.layer.set(s.layer);
		this.count = s.count;
	}
}

/** Uniform 2D hash grid over instance footprints, for spacing checks. */
class SpacingGrid {
	constructor(cell = 2) {
		this.cell = cell;
		this.map = new Map();
		this.maxRadius = 0;
	}
	key(ix, iz) {
		return ix * 73856093 + iz * 19349663;
	}
	clear() {
		this.map.clear();
		this.maxRadius = 0;
	}
	insert(x, z, r, tag) {
		const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
		let list = this.map.get(k);
		if (!list) this.map.set(k, (list = []));
		list.push(x, z, r, tag);
		this.maxRadius = Math.max(this.maxRadius, r);
	}
	/** Calls fn(x, z, r, tag) for entries whose cell is within `reach` of (x, z). */
	each(x, z, reach, fn) {
		const c = this.cell;
		const visit = (list) => {
			for (let i = 0; i < list.length; i += 4) if (fn(list[i], list[i + 1], list[i + 2], list[i + 3]) === false) return false;
			return true;
		};
		// A reach over more cells than are filled: visit the filled ones.
		if ((2 * (reach / c) + 1) ** 2 > this.map.size) {
			for (const list of this.map.values()) if (!visit(list)) return;
			return;
		}
		const ix0 = Math.floor((x - reach) / c);
		const ix1 = Math.floor((x + reach) / c);
		const iz0 = Math.floor((z - reach) / c);
		const iz1 = Math.floor((z + reach) / c);
		for (let iz = iz0; iz <= iz1; iz++) {
			for (let ix = ix0; ix <= ix1; ix++) {
				const list = this.map.get(this.key(ix, iz));
				if (list && !visit(list)) return;
			}
		}
	}
}

/** Writes a yaw + uniform scale + translation matrix (column-major) at `o`. */
function writeMatrix(arr, o, x, y, z, yaw, s) {
	const c = Math.cos(yaw) * s;
	const n = Math.sin(yaw) * s;
	arr[o] = c;
	arr[o + 1] = 0;
	arr[o + 2] = -n;
	arr[o + 3] = 0;
	arr[o + 4] = 0;
	arr[o + 5] = s;
	arr[o + 6] = 0;
	arr[o + 7] = 0;
	arr[o + 8] = n;
	arr[o + 9] = 0;
	arr[o + 10] = c;
	arr[o + 11] = 0;
	arr[o + 12] = x;
	arr[o + 13] = y;
	arr[o + 14] = z;
	arr[o + 15] = 1;
}

/** One asset in the world: its meshes per level of detail and its instances. */
export class PlantRuntime {
	constructor(entry, { renderer, season, assets }) {
		this.entry = entry;
		this.id = entry.id;
		this.store = new InstanceStore();
		this.group = new THREE.Group();
		this.group.name = entry.name;
		this.buckets = null;
		this.build(entry, renderer, season, assets);
	}

	/**
	 * Grows the levels of detail of `entry`. `assets.image` is buildParts'
	 * `image`; without `assets` the last ones are used again. After an error the
	 * plant is as it was.
	 */
	build(entry, renderer, season, assets = this.assets) {
		const opts = { season, image: assets.image || null };
		const { kind } = entry.params;
		const groundCover = isGroundCover(kind);
		const lod0 = buildParts(entry, { ...opts, detail: 1 });
		const lod1 = buildParts(entry, { ...opts, detail: 0.5 });
		const m = measureParts(lod0);
		const bake = !groundCover && kind !== 'rock' && lod0.length ? bakeImpostor(renderer, lod1, m) : null;
		// Only now that everything new exists, let go of the old.
		this.dispose();
		this.entry = entry;
		this.assets = assets;
		this.kind = kind;
		this.groundCover = groundCover;
		this.lod0 = lod0;
		this.lod1 = lod1;
		this.m = m;
		this.tris0 = countTriangles(lod0);
		this.tris1 = countTriangles(lod1);
		this.bake = bake;
		this.allocate(Math.max(64, this.store.capacity));
	}

	allocate(capacity) {
		this.disposeMeshes();
		const bucket = (parts, shadow) => {
			const attr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
			attr.setUsage(THREE.DynamicDrawUsage);
			const meshes = parts.map((part) => {
				const mesh = new THREE.InstancedMesh(part.geometry, part.material, capacity);
				mesh.instanceMatrix = attr;
				mesh.count = 0;
				mesh.frustumCulled = false;
				mesh.castShadow = shadow;
				mesh.receiveShadow = true;
				if (part.material.userData.depth) mesh.customDepthMaterial = part.material.userData.depth;
				mesh.name = `${this.entry.name}:${part.name}`;
				this.group.add(mesh);
				return mesh;
			});
			return { attr, meshes, count: 0 };
		};
		this.capacity = capacity;
		this.buckets = {
			near: bucket(this.lod0, !this.groundCover),
			mid: bucket(this.lod1, !this.groundCover),
			far: null,
		};
		if (this.bake) {
			const attr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
			attr.setUsage(THREE.DynamicDrawUsage);
			const mesh = new THREE.InstancedMesh(impostorQuad(), impostorMaterial(this.bake), capacity);
			mesh.instanceMatrix = attr;
			mesh.count = 0;
			mesh.frustumCulled = false;
			mesh.name = `${this.entry.name}:impostor`;
			this.group.add(mesh);
			this.buckets.far = { attr, meshes: [mesh], count: 0 };
		}
	}

	ensureCapacity() {
		if (this.store.count <= this.capacity) return;
		let cap = this.capacity;
		while (cap < this.store.count) cap *= 2;
		this.allocate(cap);
	}

	disposeMeshes() {
		if (!this.buckets) return;
		for (const b of Object.values(this.buckets)) {
			if (!b) continue;
			for (const mesh of b.meshes) {
				this.group.remove(mesh);
				if (mesh.material.isShaderMaterial) {
					mesh.material.dispose();
					mesh.geometry.dispose();
				}
				mesh.dispose();
			}
		}
		this.buckets = null;
	}

	dispose() {
		this.disposeMeshes();
		if (this.lod0) disposeParts(this.lod0);
		if (this.lod1) disposeParts(this.lod1);
		if (this.bake) this.bake.texture.dispose();
		this.lod0 = this.lod1 = this.bake = null;
	}
}

export const DEFAULT_RANGES = Object.freeze({
	detail: 35, // full detail (m)
	mid: 90, // low detail before impostors (m)
	draw: 450, // trees, shrubs and rocks drawn up to (m)
	ground: 60, // grass and flowers drawn up to (m)
	groundDetail: 16, // grass and flowers at full detail up to (m)
});

/** Settings paint() uses for anything the brush leaves out. */
export const DEFAULT_BRUSH = Object.freeze({
	radius: 5, // m
	density: 0.55, // share of full packing, 0 to 1
	flow: 0.5, // share of the missing instances added per dab, 0 to 1
	spacing: 0.75, // least distance between two, as a share of their mean reach
	scaleMin: 0.8,
	scaleMax: 1.2,
	slopeMax: 38, // degrees
	heightMin: -500, // m
	heightMax: 500, // m
});

/**
 * Paints and draws instances on a Heightfield. Add `group` to your scene and
 * call update(camera) before each render. `renderer` (a WebGLRenderer) bakes
 * the impostors; `seed` makes painting repeatable.
 */
export class Scatter {
	constructor({ renderer, field, seed = 'scatter' }) {
		this.renderer = renderer;
		this.field = field;
		this.group = new THREE.Group();
		this.group.name = 'scatter';
		this.plants = new Map();
		// Layer ids are whole numbers from 0 to 255.
		this.layers = [{ id: 0, name: 'Layer 1', visible: true }];
		this.activeLayer = 0;
		this.ranges = { ...DEFAULT_RANGES };
		this.grid = new SpacingGrid(2);
		this.gridDirty = true;
		this.season = 'summer';
		this.frustum = new THREE.Frustum();
		this.projView = new THREE.Matrix4();
		this.sphere = new THREE.Sphere();
		this.cameraPosition = new THREE.Vector3();
		this.stats = { instances: 0, drawn: 0, triangles: 0, impostors: 0 };
		// As text, so that 0.1 and 0.2 differ too.
		this.rng = createRng(String(seed));
	}

	/** Adds `entry` ({ id, name, params, seed }), or returns the one with that id. */
	ensurePlant(entry, assets = {}) {
		let rt = this.plants.get(entry.id);
		if (rt) return rt;
		rt = new PlantRuntime(entry, { renderer: this.renderer, season: this.season, assets });
		this.plants.set(entry.id, rt);
		this.group.add(rt.group);
		return rt;
	}

	/**
	 * Regrows a plant after its params changed; keeps every painted instance,
	 * and the assets it was added with unless new ones are given.
	 */
	rebuildPlant(entry, assets) {
		const rt = this.plants.get(entry.id);
		if (!rt) return;
		rt.build(entry, this.renderer, this.season, assets);
		rt.ensureCapacity();
		this.gridDirty = true;
	}

	removePlant(id) {
		const rt = this.plants.get(id);
		if (!rt) return;
		this.group.remove(rt.group);
		rt.dispose();
		this.plants.delete(id);
		this.gridDirty = true;
	}

	/** Regrows everything. `assetsFor(id)` may return other assets for a plant. */
	setSeason(season, assetsFor = () => undefined) {
		this.season = season;
		for (const rt of this.plants.values()) {
			rt.build(rt.entry, this.renderer, season, assetsFor(rt.id));
			rt.ensureCapacity();
		}
		this.gridDirty = true;
	}

	/** Frees every mesh, geometry and impostor. Shared materials: see trimCache. */
	dispose() {
		for (const id of [...this.plants.keys()]) this.removePlant(id);
	}

	footprint(rt, scale, spacing) {
		return Math.max(0.02, rt.m.radius * scale * spacing);
	}

	rebuildGrid(spacing) {
		this.grid.clear();
		for (const rt of this.plants.values()) {
			const d = rt.store.data;
			for (let i = 0; i < rt.store.count; i++) {
				const o = i * STRIDE;
				this.grid.insert(d[o], d[o + 2], this.footprint(rt, d[o + 4], spacing), rt.id);
			}
		}
		this.gridSpacing = spacing;
		this.gridDirty = false;
	}

	/**
	 * Paints one dab around (cx, cz). `brush` is { plantIds, ... } with any of
	 * the settings in DEFAULT_BRUSH. Adds at most 400 and returns how many.
	 */
	paint(cx, cz, options) {
		const brush = { ...DEFAULT_BRUSH, ...options };
		const ids = brush.plantIds.filter((id) => this.plants.has(id));
		if (!ids.length) return 0;
		if (this.gridDirty || this.gridSpacing !== brush.spacing) this.rebuildGrid(brush.spacing);
		const area = Math.PI * brush.radius * brush.radius;
		const runtimes = ids.map((id) => this.plants.get(id));
		const meanScale = (brush.scaleMin + brush.scaleMax) / 2;
		const meanFoot = runtimes.reduce((s, rt) => s + this.footprint(rt, meanScale, brush.spacing), 0) / runtimes.length;
		const target = Math.max(1, (brush.density * area) / (Math.PI * meanFoot * meanFoot));
		let existing = 0;
		const idSet = new Set(ids);
		const r2 = brush.radius * brush.radius;
		this.grid.each(cx, cz, brush.radius, (x, z, r, tag) => {
			if (idSet.has(tag) && (x - cx) ** 2 + (z - cz) ** 2 <= r2) existing++;
		});
		const want = Math.min(400, Math.ceil((target - existing) * brush.flow));
		if (want <= 0) return 0;
		let added = 0;
		const rng = this.rng;
		for (let attempt = 0; attempt < want * 6 && added < want; attempt++) {
			const a = rng.range(0, Math.PI * 2);
			const rr = Math.sqrt(rng.next()) * brush.radius;
			const x = cx + Math.cos(a) * rr;
			const z = cz + Math.sin(a) * rr;
			if (!this.field.contains(x, z)) continue;
			const y = this.field.heightAt(x, z);
			if (y < brush.heightMin || y > brush.heightMax) continue;
			if (this.field.slopeAt(x, z) > brush.slopeMax) continue;
			const rt = runtimes[Math.floor(rng.next() * runtimes.length)];
			const s = rng.range(brush.scaleMin, brush.scaleMax);
			const foot = this.footprint(rt, s, brush.spacing);
			let blocked = false;
			this.grid.each(x, z, (foot + this.grid.maxRadius) / 2, (ox, oz, or) => {
				const min = (foot + or) * 0.5;
				if ((ox - x) ** 2 + (oz - z) ** 2 < min * min) {
					blocked = true;
					return false;
				}
				return true;
			});
			if (blocked) continue;
			rt.store.add(x, y, z, rng.range(0, Math.PI * 2), s, this.activeLayer);
			this.grid.insert(x, z, foot, rt.id);
			added++;
		}
		for (const rt of runtimes) rt.ensureCapacity();
		if (added) this.dirty = true;
		return added;
	}

	/**
	 * Places exactly one instance at (x, z), whatever stands there. Buildings
	 * snap to a quarter turn.
	 */
	place(x, z, id, { scaleMin = 1, scaleMax = 1 } = {}) {
		const rt = this.plants.get(id);
		if (!rt || !this.field.contains(x, z)) return false;
		const s = this.rng.range(scaleMin, scaleMax);
		const yaw = rt.kind === 'building' ? (Math.floor(this.rng.next() * 4) * Math.PI) / 2 : this.rng.range(0, Math.PI * 2);
		rt.store.add(x, this.field.heightAt(x, z), z, yaw, s, this.activeLayer);
		rt.ensureCapacity();
		this.gridDirty = true;
		this.dirty = true;
		return true;
	}

	/** Removes instances in the disk: `plantIds` on the active layer, or `all`. */
	erase(cx, cz, radius, { plantIds = null, all = false, flow = 1 } = {}) {
		const r2 = radius * radius;
		let removed = 0;
		for (const rt of this.plants.values()) {
			if (!all && plantIds && !plantIds.includes(rt.id)) continue;
			const d = rt.store.data;
			for (let i = rt.store.count - 1; i >= 0; i--) {
				const o = i * STRIDE;
				if (rt.store.layer[i] !== this.activeLayer && !all) continue;
				if ((d[o] - cx) ** 2 + (d[o + 2] - cz) ** 2 > r2) continue;
				if (flow < 1 && this.rng.next() > flow) continue;
				rt.store.removeAt(i);
				removed++;
			}
		}
		if (removed) {
			this.gridDirty = true;
			this.dirty = true;
		}
		return removed;
	}

	/** Re-seats instances on the ground after sculpting (all, or within a disk). */
	snapToTerrain(cx = 0, cz = 0, radius = Infinity) {
		const r2 = radius * radius;
		for (const rt of this.plants.values()) {
			const d = rt.store.data;
			for (let i = 0; i < rt.store.count; i++) {
				const o = i * STRIDE;
				if (radius !== Infinity && (d[o] - cx) ** 2 + (d[o + 2] - cz) ** 2 > r2) continue;
				d[o + 1] = this.field.heightAt(d[o], d[o + 2]);
			}
		}
		this.dirty = true;
	}

	clearLayer(layerId) {
		for (const rt of this.plants.values()) {
			for (let i = rt.store.count - 1; i >= 0; i--) if (rt.store.layer[i] === layerId) rt.store.removeAt(i);
		}
		this.gridDirty = true;
		this.dirty = true;
	}

	snapshot() {
		const out = new Map();
		for (const [id, rt] of this.plants) out.set(id, rt.store.snapshot());
		return out;
	}

	restore(snap) {
		for (const [id, rt] of this.plants) {
			const s = snap.get(id);
			if (s) rt.store.restore(s);
			else rt.store.count = 0;
			rt.ensureCapacity();
		}
		this.gridDirty = true;
		this.dirty = true;
	}

	totalInstances() {
		let n = 0;
		for (const rt of this.plants.values()) n += rt.store.count;
		return n;
	}

	/** Culls and sorts instances into levels of detail for this camera. */
	update(camera) {
		camera.updateWorldMatrix(true, false);
		this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
		this.frustum.setFromProjectionMatrix(this.projView);
		const cam = this.cameraPosition.setFromMatrixPosition(camera.matrixWorld);
		const visible = new Uint8Array(256);
		for (const l of this.layers) visible[l.id] = l.visible ? 1 : 0;
		const R = this.ranges;
		let drawn = 0;
		let tris = 0;
		let impostors = 0;
		let total = 0;
		for (const rt of this.plants.values()) {
			const store = rt.store;
			total += store.count;
			const b = rt.buckets;
			const near = b.near.attr.array;
			const mid = b.mid.attr.array;
			const far = b.far ? b.far.attr.array : null;
			let nn = 0;
			let nm = 0;
			let nf = 0;
			const detail2 = (rt.groundCover ? R.groundDetail : R.detail) ** 2;
			const mid2 = (rt.groundCover ? R.ground : R.mid) ** 2;
			const draw2 = (rt.groundCover ? R.ground : R.draw) ** 2;
			const h = rt.m.height;
			// The box measureParts gives, corner to corner.
			const rad = Math.hypot(rt.m.radius * Math.SQRT2, h * 0.5);
			const d = store.data;
			for (let i = 0; i < store.count; i++) {
				if (!visible[store.layer[i]]) continue;
				const o = i * STRIDE;
				const x = d[o];
				const y = d[o + 1];
				const z = d[o + 2];
				const s = d[o + 4];
				const dx = x - cam.x;
				const dy = y - cam.y;
				const dz = z - cam.z;
				const dist2 = dx * dx + dy * dy + dz * dz;
				if (dist2 > draw2) continue;
				this.sphere.center.set(x, y + h * 0.5 * s, z);
				this.sphere.radius = rad * s;
				if (!this.frustum.intersectsSphere(this.sphere)) continue;
				if (dist2 < detail2) writeMatrix(near, 16 * nn++, x, y, z, d[o + 3], s);
				else if (dist2 < mid2 || !far) writeMatrix(mid, 16 * nm++, x, y, z, d[o + 3], s);
				else writeMatrix(far, 16 * nf++, x, y, z, d[o + 3], s);
			}
			for (const [bucket, n] of [
				[b.near, nn],
				[b.mid, nm],
				[b.far, nf],
			]) {
				if (!bucket) continue;
				bucket.count = n;
				for (const mesh of bucket.meshes) mesh.count = n;
				if (n) {
					bucket.attr.clearUpdateRanges();
					bucket.attr.addUpdateRange(0, n * 16);
					bucket.attr.needsUpdate = true;
				}
			}
			drawn += nn + nm + nf;
			impostors += nf;
			tris += nn * rt.tris0 + nm * rt.tris1 + nf * 2;
		}
		this.stats = { instances: total, drawn, triangles: tris, impostors };
		this.dirty = false;
	}
}
