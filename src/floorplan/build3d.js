// Floor plan -> Three.js scene graph, in metres, Y up, centred on the plan.
//
// Walls are boxes cut around their openings: a door leaves a lintel above
// 2.1 m and gets an open door leaf; a window leaves a sill below 0.9 m, a
// lintel above 2.1 m and a glass pane. Floors are one shape per room with a
// procedural finish chosen by the room's kind (wood for living spaces, tile
// for kitchens and baths, stone outside). Everything is real geometry with
// named nodes, so the GLTFExporter output opens cleanly in Blender, Scene
// Studio, Omniverse (through the OpenUSD exporter) and game engines.
//
// Also returns the solid wall pieces as 2D segments for walk-mode collision.

import * as THREE from 'three';
import { DOOR_HEIGHT_M, SILL_HEIGHT_M, effectiveScale, openingsOnWall, wallBounds } from './plan.js';
import { wallLength } from './vectorize.js';

// Door leaves: 4 cm thick, drawn open at 70 degrees, hinged this far inside
// the opening so the leaf clears the jamb at every angle (half the leaf plus
// 5 mm).
const DOOR_LEAF_M = 0.04;
const DOOR_OPEN_DEG = 70;
const DOOR_HINGE_INSET_M = DOOR_LEAF_M / 2 + 0.005;

const FLOOR_FINISH = {
	living: { pattern: 'planks', base: '#b98a5e', line: '#8a6440', size: 1.6 },
	bedroom: { pattern: 'planks', base: '#c49a6c', line: '#94704a', size: 1.6 },
	kitchen: { pattern: 'tiles', base: '#e7e2d8', line: '#b9b1a3', size: 0.6 },
	bath: { pattern: 'tiles', base: '#dfe8ec', line: '#a7b7bf', size: 0.3 },
	utility: { pattern: 'tiles', base: '#cfcac2', line: '#a29c92', size: 0.5 },
	circulation: { pattern: 'planks', base: '#a87d55', line: '#7c5a38', size: 1.6 },
	outdoor: { pattern: 'pavers', base: '#9a9690', line: '#6f6b65', size: 0.8 },
	other: { pattern: 'planks', base: '#bc946a', line: '#8d6a45', size: 1.6 },
};

const textureCache = new Map();

/** A seamless procedural floor texture (canvas), cached per finish. */
function floorTexture(kind) {
	if (textureCache.has(kind)) return textureCache.get(kind);
	if (typeof document === 'undefined') return null;
	const f = FLOOR_FINISH[kind] || FLOOR_FINISH.other;
	const S = 256;
	const c = document.createElement('canvas');
	c.width = c.height = S;
	const g = c.getContext('2d');
	g.fillStyle = f.base;
	g.fillRect(0, 0, S, S);
	// Deterministic variation so the same plan always exports the same texture.
	let seed = kind.length * 9301 + 49297;
	const rand = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
	g.strokeStyle = f.line;
	if (f.pattern === 'planks') {
		const rows = 8;
		const h = S / rows;
		for (let r = 0; r < rows; r++) {
			g.fillStyle = `rgba(0,0,0,${(rand() * 0.12).toFixed(3)})`;
			g.fillRect(0, r * h, S, h);
			g.lineWidth = 2;
			g.beginPath();
			g.moveTo(0, r * h);
			g.lineTo(S, r * h);
			g.stroke();
			const joint = (r % 2 ? 0.5 : 0) * S + rand() * 40;
			g.beginPath();
			g.moveTo(joint % S, r * h);
			g.lineTo(joint % S, (r + 1) * h);
			g.stroke();
			g.lineWidth = 0.6;
			for (let k = 0; k < 3; k++) {
				const y = r * h + rand() * h;
				g.globalAlpha = 0.25;
				g.beginPath();
				g.moveTo(0, y);
				g.bezierCurveTo(S * 0.3, y + rand() * 4 - 2, S * 0.7, y + rand() * 4 - 2, S, y);
				g.stroke();
				g.globalAlpha = 1;
			}
		}
	} else {
		const n = f.pattern === 'pavers' ? 3 : 4;
		const step = S / n;
		for (let y = 0; y < n; y++) {
			for (let x = 0; x < n; x++) {
				g.fillStyle = `rgba(0,0,0,${(rand() * 0.07).toFixed(3)})`;
				const off = f.pattern === 'pavers' && y % 2 ? step / 2 : 0;
				g.fillRect(x * step + off, y * step, step, step);
			}
		}
		g.lineWidth = f.pattern === 'pavers' ? 4 : 3;
		for (let i = 0; i <= n; i++) {
			g.beginPath();
			g.moveTo(0, i * step);
			g.lineTo(S, i * step);
			g.stroke();
			if (f.pattern !== 'pavers') {
				g.beginPath();
				g.moveTo(i * step, 0);
				g.lineTo(i * step, S);
				g.stroke();
			}
		}
		if (f.pattern === 'pavers') {
			for (let y = 0; y < n; y++) {
				const off = y % 2 ? step / 2 : 0;
				for (let x = 0; x <= n; x++) {
					g.beginPath();
					g.moveTo((x * step + off) % (S + 1), y * step);
					g.lineTo((x * step + off) % (S + 1), (y + 1) * step);
					g.stroke();
				}
			}
		}
	}
	const tex = new THREE.CanvasTexture(c);
	tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	tex.userData.size = f.size;
	textureCache.set(kind, tex);
	return tex;
}

function materials() {
	return {
		wall: new THREE.MeshStandardMaterial({ name: 'Wall', color: 0xf1eee8, roughness: 0.92 }),
		wallTop: new THREE.MeshStandardMaterial({ name: 'WallCap', color: 0x2a2a2e, roughness: 0.8 }),
		glass: new THREE.MeshPhysicalMaterial({
			name: 'Glass',
			color: 0xbfd9e6,
			roughness: 0.05,
			metalness: 0,
			transmission: 0.9,
			transparent: true,
			opacity: 0.35,
			ior: 1.45,
			thickness: 0.01,
		}),
		frame: new THREE.MeshStandardMaterial({ name: 'Frame', color: 0x3b3b40, roughness: 0.5, metalness: 0.2 }),
		door: new THREE.MeshStandardMaterial({ name: 'Door', color: 0x8a6a4a, roughness: 0.6 }),
		base: new THREE.MeshStandardMaterial({ name: 'Ground', color: 0x55585e, roughness: 1 }),
	};
}

/**
 * Build the plan. `wallHeight` overrides the plan's own (the dollhouse slider).
 * @returns {{ group: THREE.Group, colliders: {x1,z1,x2,z2,r}[], size: {x:number,z:number}, center: {x:number,z:number}, ppm: number }}
 */
export function buildPlan3D(plan, rooms, { wallHeight = plan.wallHeight } = {}) {
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	const cx = (b.minX + b.maxX) / 2;
	const cy = (b.minY + b.maxY) / 2;
	const X = (px) => (px - cx) / ppm;
	const Z = (py) => (py - cy) / ppm;
	const mat = materials();
	const group = new THREE.Group();
	group.name = plan.name || 'Floor plan';
	const wallsGroup = new THREE.Group();
	wallsGroup.name = 'Walls';
	const openingsGroup = new THREE.Group();
	openingsGroup.name = 'Openings';
	const floorsGroup = new THREE.Group();
	floorsGroup.name = 'Floors';
	group.add(floorsGroup, wallsGroup, openingsGroup);
	const colliders = [];
	const H = wallHeight;
	const doorH = Math.min(DOOR_HEIGHT_M, H - 0.05);
	const sillH = Math.min(SILL_HEIGHT_M, doorH - 0.3);

	// A box from s to e along the wall, between heights y0 and y1.
	const piece = (w, s, e, y0, y1, material, name) => {
		const len = wallLength(w);
		const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
		const t = w.t / ppm;
		const lm = (e - s) / ppm;
		if (lm <= 0.005 || y1 - y0 <= 0.005) return null;
		const mid = (s + e) / 2;
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(lm, y1 - y0, t), material);
		mesh.name = name;
		mesh.position.set(X(w.x1 + ux * mid), (y0 + y1) / 2, Z(w.y1 + uy * mid));
		mesh.rotation.y = -Math.atan2(uy, ux);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		return mesh;
	};

	plan.walls.forEach((w, wi) => {
		const len = wallLength(w);
		if (len < 1) return;
		const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
		const cuts = openingsOnWall(plan, w);
		// Extend free ends by half a thickness so corners close without notches.
		const ext = w.t / 2;
		let cursor = -ext;
		const solid = [];
		for (const c of cuts) {
			if (c.s > cursor) solid.push([cursor, c.s]);
			cursor = Math.max(cursor, c.e);
		}
		if (len + ext > cursor) solid.push([cursor, len + ext]);
		solid.forEach(([s, e], k) => {
			const m = piece(w, s, e, 0, H, mat.wall, `Wall ${wi + 1}${solid.length > 1 ? `.${k + 1}` : ''}`);
			if (!m) return;
			wallsGroup.add(m);
			colliders.push({
				x1: X(w.x1 + ux * s), z1: Z(w.y1 + uy * s),
				x2: X(w.x1 + ux * e), z2: Z(w.y1 + uy * e),
				r: w.t / ppm / 2,
			});
		});
		cuts.forEach((c, k) => {
			const o = c.opening;
			const label = `${o.type === 'door' ? 'Door' : 'Window'} ${wi + 1}.${k + 1}`;
			const top = piece(w, c.s, c.e, doorH, H, mat.wall, `${label} lintel`);
			if (top) wallsGroup.add(top);
			if (o.type === 'window') {
				const sill = piece(w, c.s, c.e, 0, sillH, mat.wall, `${label} sill`);
				if (sill) wallsGroup.add(sill);
				const glassWall = { ...w, t: Math.max(ppm * 0.02, 1) };
				const pane = piece(glassWall, c.s, c.e, sillH, doorH, mat.glass, `${label} glass`);
				if (pane) {
					pane.castShadow = false;
					openingsGroup.add(pane);
				}
				// Windows block walking like the wall they sit in.
				colliders.push({
					x1: X(w.x1 + ux * c.s), z1: Z(w.y1 + uy * c.s),
					x2: X(w.x1 + ux * c.e), z2: Z(w.y1 + uy * c.e),
					r: w.t / ppm / 2,
				});
			} else {
				// An open door leaf, hinged just inside the opening's start and
				// swung 70 degrees. The hinge sits half a leaf plus 5 mm into the
				// opening and the leaf clears the floor by 1 cm, so in a physics
				// simulation the leaf never starts inside the jamb or the floor.
				const width = (c.e - c.s) / ppm;
				const leafW = Math.max(width - 2 * DOOR_HINGE_INSET_M, 0.1);
				const leafH = doorH - 0.03;
				const leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, DOOR_LEAF_M), mat.door);
				leaf.name = `${label} leaf`;
				leaf.position.set(leafW / 2, 0, 0);
				leaf.castShadow = true;
				const hinge = new THREE.Group();
				hinge.name = `${label} hinge`;
				const at = c.s + DOOR_HINGE_INSET_M * ppm;
				hinge.position.set(X(w.x1 + ux * at), 0.01 + leafH / 2, Z(w.y1 + uy * at));
				hinge.rotation.y = -Math.atan2(uy, ux) + (DOOR_OPEN_DEG * Math.PI) / 180;
				// Read by the OpenUSD exporter (workers/usd-export): the leaf becomes
				// its own rigid body on a revolute joint about the hinge's local Y,
				// free from closed (-70 deg from here) to 90 deg open.
				hinge.userData = {
					threews_physics: {
						joint: 'revolute',
						axis: [0, 1, 0],
						lower_deg: -DOOR_OPEN_DEG,
						upper_deg: 90 - DOOR_OPEN_DEG,
						label: 'door',
						density: 500,
					},
				};
				hinge.add(leaf);
				openingsGroup.add(hinge);
			}
		});
	});

	// Floors, one per room, textured in world metres.
	for (const r of rooms) {
		if (r.polygon.length < 3) continue;
		const shape = new THREE.Shape(r.polygon.map(([x, y]) => new THREE.Vector2(X(x), -Z(y))));
		const geo = new THREE.ShapeGeometry(shape);
		geo.rotateX(-Math.PI / 2);
		const tex = floorTexture(r.kind);
		const material = new THREE.MeshStandardMaterial({
			name: `Floor ${r.kind}`,
			color: tex ? 0xffffff : FLOOR_FINISH[r.kind]?.base || FLOOR_FINISH.other.base,
			roughness: r.kind === 'bath' || r.kind === 'kitchen' ? 0.45 : 0.75,
		});
		if (tex) {
			// UVs straight from world X/Z so the pattern keeps real-world scale.
			const pos = geo.attributes.position;
			const uv = new Float32Array(pos.count * 2);
			const size = tex.userData.size;
			for (let i = 0; i < pos.count; i++) {
				uv[i * 2] = pos.getX(i) / size;
				uv[i * 2 + 1] = pos.getZ(i) / size;
			}
			geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
			material.map = tex;
		}
		const floor = new THREE.Mesh(geo, material);
		floor.name = r.name;
		floor.position.y = 0.002;
		floor.receiveShadow = true;
		floor.userData = { room: r.name, kind: r.kind, area_m2: Math.round(r.areaM2 * 10) / 10 };
		floorsGroup.add(floor);
	}

	// A ground slab under the whole footprint, so gaps between rooms read as slab, not void.
	const sx = (b.maxX - b.minX) / ppm;
	const sz = (b.maxY - b.minY) / ppm;
	const slab = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.6, 0.1, sz + 0.6), mat.base);
	slab.name = 'Slab';
	slab.position.y = -0.05;
	slab.receiveShadow = true;
	group.add(slab);

	return { group, colliders, size: { x: sx, z: sz }, center: { x: cx, y: cy }, ppm };
}

/**
 * Push a walker (circle of `radius` at x, z) out of every wall it overlaps.
 * Returns the corrected position.
 */
export function collide(x, z, radius, colliders) {
	let px = x, pz = z;
	for (let pass = 0; pass < 3; pass++) {
		let moved = false;
		for (const c of colliders) {
			const dx = c.x2 - c.x1, dz = c.z2 - c.z1;
			const l2 = dx * dx + dz * dz;
			let u = l2 ? ((px - c.x1) * dx + (pz - c.z1) * dz) / l2 : 0;
			u = Math.max(0, Math.min(1, u));
			const qx = c.x1 + u * dx, qz = c.z1 + u * dz;
			const ddx = px - qx, ddz = pz - qz;
			const d = Math.hypot(ddx, ddz);
			const min = radius + c.r;
			if (d < min) {
				const nx = d > 1e-6 ? ddx / d : 1, nz = d > 1e-6 ? ddz / d : 0;
				px = qx + nx * min;
				pz = qz + nz * min;
				moved = true;
			}
		}
		if (!moved) break;
	}
	return { x: px, z: pz };
}
