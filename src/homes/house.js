// The shell around a floor plan: ceilings, a roof, exterior cladding, an entry
// canopy, and the material effects the buyer's options apply.
//
// This sits on top of src/floorplan/build3d.js and never edits it. It takes the
// result of buildPlan3D (walls, openings, floors, the plan-to-world transform)
// and adds the pieces that make a plan read as a house:
//
//   ceilings   one slab per room at the wall height
//   roof       flat with a parapet (modern), hip (traditional) or gable
//              (craftsman), over the footprint with an overhang
//   cladding   a skin on every wall face that looks outside, cut around the
//              doors and windows so openings stay open
//   canopy     a gabled porch roof on two posts over the front door (craftsman)
//
// Everything is real named geometry (the GLB export keeps it). Material options
// reach it through userData.target, set here and in furnish.js.

import * as THREE from 'three';
import { effectiveScale, openingsOnWall, wallBounds } from '../floorplan/plan.js';
import { pointInPolygon } from '../floorplan/vectorize.js';

export const FACADES = {
	modern: { roof: 'flat', cladding: '#d9d6cf', roofColor: '#3a3b3f', trim: '#2b2c30', canopy: false },
	traditional: { roof: 'hip', cladding: '#c9b79c', roofColor: '#5a4a42', trim: '#f1eee8', canopy: false },
	craftsman: { roof: 'gable', cladding: '#7d8b74', roofColor: '#4b3f38', trim: '#e8e1d2', canopy: true },
};

const OVERHANG_M = 0.55;
const CLADDING_T = 0.06;
const DEFAULT_PITCH_DEG = { hip: 22, gable: 28 };

/** A tinted copy of each floor kind's base so a flooring option recolours the texture, not double-darkens it. */
const FLOOR_BASE = { living: '#b98a5e', bedroom: '#c49a6c', circulation: '#a87d55', other: '#bc946a', kitchen: '#e7e2d8', bath: '#dfe8ec', utility: '#cfcac2', outdoor: '#9a9690' };
const WOOD_KINDS = new Set(['living', 'bedroom', 'circulation', 'other']);

function makeFrame(plan, built) {
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	const cx = (b.minX + b.maxX) / 2;
	const cy = (b.minY + b.maxY) / 2;
	return { ppm, X: (px) => (px - cx) / ppm, Z: (py) => (py - cy) / ppm, cx, cy, built };
}

/** True when a plan-pixel point lies outside every indoor room. */
function isOutside(px, py, rooms) {
	for (const r of rooms) {
		if (r.kind === 'outdoor') continue;
		if (r.polygon.length >= 3 && pointInPolygon(px, py, r.polygon)) return false;
	}
	return true;
}

/** Which faces of a wall look outside: { left, right } in the wall's own frame (+normal is left of the direction). */
export function exteriorSides(plan, wall, rooms) {
	const len = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
	const ux = (wall.x2 - wall.x1) / len, uy = (wall.y2 - wall.y1) / len;
	const nx = -uy, ny = ux;
	const ppm = effectiveScale(plan);
	const off = wall.t / 2 + 0.15 * ppm;
	const samples = [0.25, 0.5, 0.75];
	const side = (sign) => {
		let outside = 0;
		for (const f of samples) {
			const px = wall.x1 + ux * len * f + nx * off * sign;
			const py = wall.y1 + uy * len * f + ny * off * sign;
			if (isOutside(px, py, rooms)) outside++;
		}
		return outside >= 2;
	};
	return { left: side(1), right: side(-1), ux, uy, nx, ny, len };
}

function mat(name, color, extra = {}) {
	return new THREE.MeshStandardMaterial({ name, color, roughness: 0.85, ...extra });
}

function tag(object, target) {
	object.userData.target = target;
	return object;
}

/**
 * Add the shell to a built plan.
 * @param {object} plan  validated plan
 * @param {object[]} rooms  computeRooms(plan) result
 * @param {object} built  buildPlan3D result (group, ppm, center)
 * @param {{ facade?: keyof typeof FACADES, wallHeight: number }} opts
 * @returns {{ group: THREE.Group, roof: THREE.Group, ceilings: THREE.Group, cladding: THREE.Group, canopy: THREE.Group|null, door: {x:number,z:number,nx:number,nz:number}|null }}
 */
export function buildShell(plan, rooms, built, { facade = 'modern', wallHeight, roofStyle = null, pitch = null }) {
	const style = { ...(FACADES[facade] || FACADES.modern), ...(roofStyle ? { roof: roofStyle } : {}) };
	const f = makeFrame(plan, built);
	const H = wallHeight;
	const group = new THREE.Group();
	group.name = 'Shell';

	// Ceilings.
	const ceilings = new THREE.Group();
	ceilings.name = 'Ceilings';
	const ceilMat = tag(mat('Ceiling', '#f6f4ef', { side: THREE.DoubleSide, roughness: 0.95 }), 'ceilings');
	for (const r of rooms) {
		if (r.polygon.length < 3 || r.kind === 'outdoor') continue;
		const shape = new THREE.Shape(r.polygon.map(([x, y]) => new THREE.Vector2(f.X(x), -f.Z(y))));
		const geo = new THREE.ShapeGeometry(shape);
		geo.rotateX(-Math.PI / 2);
		const m = new THREE.Mesh(geo, ceilMat);
		m.name = `Ceiling ${r.name}`;
		m.position.y = H;
		m.userData.target = 'ceilings';
		ceilings.add(m);
	}
	group.add(ceilings);

	// Footprint of the indoor rooms in world metres.
	let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
	for (const r of rooms) {
		if (r.kind === 'outdoor') continue;
		for (const [px, py] of r.polygon) {
			minX = Math.min(minX, f.X(px)); maxX = Math.max(maxX, f.X(px));
			minZ = Math.min(minZ, f.Z(py)); maxZ = Math.max(maxZ, f.Z(py));
		}
	}
	if (!Number.isFinite(minX)) {
		const b = wallBounds(plan);
		minX = f.X(b.minX); maxX = f.X(b.maxX); minZ = f.Z(b.minY); maxZ = f.Z(b.maxY);
	}

	const roof = buildRoof(style, { minX, maxX, minZ, maxZ, H, pitch });
	group.add(roof);

	const cladding = buildCladding(plan, rooms, f, style, H);
	group.add(cladding);

	let canopy = null;
	let door = null;
	if (style.canopy) {
		door = frontDoor(plan, rooms, f);
		if (door) {
			canopy = buildCanopy(door, style, H);
			group.add(canopy);
		}
	}
	return { group, roof, ceilings, cladding, canopy, door };
}

function buildRoof(style, { minX, maxX, minZ, maxZ, H, pitch }) {
	const roof = new THREE.Group();
	roof.name = 'Roof';
	const x0 = minX - OVERHANG_M, x1 = maxX + OVERHANG_M, z0 = minZ - OVERHANG_M, z1 = maxZ + OVERHANG_M;
	const w = x1 - x0, d = z1 - z0;
	const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
	const roofMat = tag(mat('Roof', style.roofColor, { side: THREE.DoubleSide, roughness: 0.8 }), 'roof');
	const trimMat = tag(mat('Trim', style.trim, { roughness: 0.6 }), 'trim');

	if (style.roof === 'flat') {
		const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.22, d), roofMat);
		slab.name = 'Roof slab';
		slab.position.set(cx, H + 0.11, cz);
		const parapet = new THREE.Group();
		parapet.name = 'Parapet';
		const t = 0.12, ph = 0.35;
		for (const [pw, pd, px, pz] of [[w, t, cx, z0 + t / 2], [w, t, cx, z1 - t / 2], [t, d - 2 * t, x0 + t / 2, cz], [t, d - 2 * t, x1 - t / 2, cz]]) {
			const p = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), trimMat);
			p.position.set(px, H + 0.22 + ph / 2, pz);
			parapet.add(p);
		}
		roof.add(slab, parapet);
	} else if (style.roof === 'hip') {
		roof.add(hipMesh({ x0, x1, z0, z1, H, rise: riseFor(pitch ?? DEFAULT_PITCH_DEG.hip, w, d) }, roofMat));
	} else {
		roof.add(gableMesh({ x0, x1, z0, z1, H, rise: riseFor(pitch ?? DEFAULT_PITCH_DEG.gable, w, d) }, roofMat, trimMat));
	}
	for (const c of roof.children) c.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
	return roof;
}

/** Ridge height for a pitch in degrees over the short span. */
function riseFor(deg, w, d) {
	return Math.tan((deg * Math.PI) / 180) * (Math.min(w, d) / 2);
}

function trisToGeometry(tris) {
	const pos = new Float32Array(tris.length * 9);
	tris.forEach((t, i) => t.forEach((v, k) => pos.set(v, i * 9 + k * 3)));
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	geo.computeVertexNormals();
	return geo;
}

function hipMesh({ x0, x1, z0, z1, H, rise }, material) {
	const w = x1 - x0, d = z1 - z0;
	const long = w >= d;
	const inset = Math.min(w, d) / 2;
	// Ridge runs along the long axis, shortened by the hip on both ends.
	const r0 = long ? [x0 + inset, H + rise, (z0 + z1) / 2] : [(x0 + x1) / 2, H + rise, z0 + inset];
	const r1 = long ? [x1 - inset, H + rise, (z0 + z1) / 2] : [(x0 + x1) / 2, H + rise, z1 - inset];
	const A = [x0, H, z0], B = [x1, H, z0], C = [x1, H, z1], D = [x0, H, z1];
	// Wind each face upward-facing regardless of ridge direction (the material is double sided).
	const tris = long
		? [[A, B, r1], [A, r1, r0], [B, C, r1], [C, D, r0], [C, r0, r1], [D, A, r0]]
		: [[A, B, r0], [B, r1, r0], [B, C, r1], [C, D, r1], [D, A, r0], [D, r0, r1]];
	const mesh = new THREE.Mesh(trisToGeometry(tris), material);
	mesh.name = 'Hip roof';
	return mesh;
}

function gableMesh({ x0, x1, z0, z1, H, rise }, material, trimMat) {
	const w = x1 - x0, d = z1 - z0;
	const long = w >= d;
	const g = new THREE.Group();
	g.name = 'Gable roof';
	const A = [x0, H, z0], B = [x1, H, z0], C = [x1, H, z1], D = [x0, H, z1];
	let tris, gables;
	if (long) {
		const m0 = [x0, H + rise, (z0 + z1) / 2], m1 = [x1, H + rise, (z0 + z1) / 2];
		tris = [[A, B, m1], [A, m1, m0], [D, C, m1], [D, m1, m0]];
		gables = [[A, D, m0], [B, C, m1]];
	} else {
		const m0 = [(x0 + x1) / 2, H + rise, z0], m1 = [(x0 + x1) / 2, H + rise, z1];
		tris = [[A, D, m1], [A, m1, m0], [B, C, m1], [B, m1, m0]];
		gables = [[A, B, m0], [D, C, m1]];
	}
	const slopes = new THREE.Mesh(trisToGeometry(tris), material);
	slopes.name = 'Roof slopes';
	const ends = new THREE.Mesh(trisToGeometry(gables), trimMat);
	ends.name = 'Gable ends';
	g.add(slopes, ends);
	return g;
}

/** Skin on every outside wall face, cut around openings. */
function buildCladding(plan, rooms, f, style, H) {
	const group = new THREE.Group();
	group.name = 'Cladding';
	const claddingMat = tag(mat('Facade', style.cladding, { roughness: 0.9 }), 'facade');
	const trimMat = tag(mat('Trim', style.trim, { roughness: 0.6 }), 'trim');
	const doorH = Math.min(2.1, H - 0.05);
	const sillH = Math.min(0.9, doorH - 0.3);

	plan.walls.forEach((w, wi) => {
		const ex = exteriorSides(plan, w, rooms);
		if (ex.len < 1 || (!ex.left && !ex.right)) return;
		const cuts = openingsOnWall(plan, w);
		const t = w.t / f.ppm;
		const ext = w.t / 2;
		const piece = (s, e, y0, y1, material, side, name) => {
			const lm = (e - s) / f.ppm;
			if (lm <= 0.01 || y1 - y0 <= 0.01) return;
			const mid = (s + e) / 2;
			const mesh = new THREE.Mesh(new THREE.BoxGeometry(lm, y1 - y0, CLADDING_T), material);
			const off = (t / 2 + CLADDING_T / 2) * side;
			mesh.position.set(f.X(w.x1 + ex.ux * mid) + ex.nx * off, (y0 + y1) / 2, f.Z(w.y1 + ex.uy * mid) + ex.ny * off);
			mesh.rotation.y = -Math.atan2(ex.uy, ex.ux);
			mesh.name = `${name} ${wi + 1}`;
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			group.add(mesh);
		};
		for (const [flag, side] of [[ex.left, 1], [ex.right, -1]]) {
			if (!flag) continue;
			let cursor = -ext;
			const solid = [];
			for (const c of cuts) {
				if (c.s > cursor) solid.push([cursor, c.s]);
				cursor = Math.max(cursor, c.e);
			}
			if (ex.len + ext > cursor) solid.push([cursor, ex.len + ext]);
			for (const [s, e] of solid) piece(s, e, 0, H, claddingMat, side, 'Facade');
			for (const c of cuts) {
				piece(c.s, c.e, doorH, H, claddingMat, side, 'Facade lintel');
				if (c.opening.type === 'window') {
					piece(c.s, c.e, 0, sillH, claddingMat, side, 'Facade sill');
					// Window trim: a thin frame around the opening on the outside face.
					piece(c.s - 3, c.s, sillH, doorH, trimMat, side, 'Window trim');
					piece(c.e, c.e + 3, sillH, doorH, trimMat, side, 'Window trim');
				}
			}
		}
	});
	return group;
}

/** The exterior door the canopy goes over: first door whose one side faces outside. */
function frontDoor(plan, rooms, f) {
	for (const w of plan.walls) {
		const ex = exteriorSides(plan, w, rooms);
		if (!ex.left && !ex.right) continue;
		const cuts = openingsOnWall(plan, w).filter((c) => c.opening.type === 'door');
		if (!cuts.length) continue;
		const c = cuts[0];
		const mid = (c.s + c.e) / 2;
		const sign = ex.left ? 1 : -1;
		return {
			x: f.X(w.x1 + ex.ux * mid),
			z: f.Z(w.y1 + ex.uy * mid),
			nx: ex.nx * sign,
			nz: ex.ny * sign,
			width: (c.e - c.s) / f.ppm,
		};
	}
	return null;
}

function buildCanopy(door, style, H) {
	const g = new THREE.Group();
	g.name = 'Entry canopy';
	const trimMat = tag(mat('Trim', style.trim, { roughness: 0.6 }), 'trim');
	const roofMat = tag(mat('Roof', style.roofColor, { side: THREE.DoubleSide, roughness: 0.8 }), 'roof');
	const w = Math.max(door.width + 1.2, 2.0), depth = 1.4, postH = Math.min(2.5, H - 0.1), rise = 0.55;
	// Local frame: +Z points out of the house.
	const local = new THREE.Group();
	const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, depth), mat('Porch', '#8e8a84', { roughness: 0.95 }));
	slab.position.set(0, 0.04, depth / 2);
	local.add(slab);
	for (const sx of [-1, 1]) {
		const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, postH, 0.14), trimMat);
		post.position.set(sx * (w / 2 - 0.12), postH / 2 + 0.08, depth - 0.15);
		local.add(post);
	}
	const A = [-w / 2, postH + 0.08, 0], B = [w / 2, postH + 0.08, 0], C = [w / 2, postH + 0.08, depth], D = [-w / 2, postH + 0.08, depth];
	const m0 = [0, postH + 0.08 + rise, 0], m1 = [0, postH + 0.08 + rise, depth];
	const slopes = new THREE.Mesh(trisToGeometry([[A, D, m1], [A, m1, m0], [B, C, m1], [B, m1, m0]]), roofMat);
	slopes.name = 'Canopy roof';
	const front = new THREE.Mesh(trisToGeometry([[D, C, m1]]), trimMat);
	local.add(slopes, front);
	local.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
	local.rotation.y = Math.atan2(door.nx, door.nz);
	local.position.set(door.x + door.nx * 0.12, 0, door.z + door.nz * 0.12);
	g.add(local);
	return g;
}

// ---------------------------------------------------------------------------
// Option effects

const toColor = (hex) => new THREE.Color(hex);

function applyToMaterial(material, effect, base) {
	if (effect.color) {
		const target = toColor(effect.color);
		if (base && material.map) {
			// Recolour a textured floor: scale the texture's own base colour to the target.
			const b = toColor(base);
			material.color.setRGB(Math.min(1, target.r / Math.max(b.r, 0.05)), Math.min(1, target.g / Math.max(b.g, 0.05)), Math.min(1, target.b / Math.max(b.b, 0.05)));
		} else material.color.copy(target);
	}
	if (typeof effect.roughness === 'number') material.roughness = effect.roughness;
	if (typeof effect.metalness === 'number') material.metalness = effect.metalness;
	material.needsUpdate = true;
}

/**
 * Apply a `material` effect to every surface it names. Targets:
 *   floors:<kind>   floors of that room kind (floors:living covers every wood-floored room)
 *   walls, ceilings, trim, facade, roof, cabinets, counters, fixtures
 * Returns how many meshes it touched.
 */
export function applyMaterialEffect(root, effect) {
	if (effect.type !== 'material') return 0;
	const [kind, sub] = String(effect.target).split(':');
	let touched = 0;
	const seen = new Set();
	root.traverse((o) => {
		if (!o.isMesh || !o.material) return;
		const materials = Array.isArray(o.material) ? o.material : [o.material];
		for (const m of materials) {
			let hit = false;
			let base = null;
			if (kind === 'floors') {
				const k = o.userData?.kind;
				if (k && /^Floor /.test(m.name || '')) {
					hit = sub === k || (sub === 'living' && WOOD_KINDS.has(k)) || sub === 'all';
					base = FLOOR_BASE[k];
				}
			} else if (kind === 'walls') hit = m.name === 'Wall';
			else hit = (m.userData?.target || o.userData?.target) === kind;
			if (!hit) continue;
			touched++;
			if (seen.has(m)) continue;
			seen.add(m);
			applyToMaterial(m, effect, base);
		}
	});
	return touched;
}

/** View modes: dollhouse hides ceilings and roof, orbit shows the roof, walk shows ceilings only. */
export function setViewMode(shell, mode) {
	shell.roof.visible = mode === 'orbit';
	shell.ceilings.visible = mode === 'walk';
	shell.cladding.visible = mode !== 'dollhouse';
	if (shell.canopy) shell.canopy.visible = mode !== 'dollhouse';
}
