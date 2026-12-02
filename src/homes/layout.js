// Furniture layout for one room: pure geometry, no three.js, so it runs in
// tests and on the server as well as the buyer page.
//
// Works in world metres on the room polygon. Each role from furnish-roles.js is
// placed against a wall (or in front of, beside, or in the middle of the room)
// at the first spot where all four corners are inside the room, the piece
// clears every door, and it overlaps nothing already placed. Output rotation is
// about Y, with the piece's front (+Z) pointing into the room.

import { effectiveScale, wallBounds } from '../floorplan/plan.js';

const EPS = 1e-9;

export function polygonAreaM2(poly) {
	let a = 0;
	for (let i = 0; i < poly.length; i++) {
		const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
		a += x1 * y2 - x2 * y1;
	}
	return Math.abs(a) / 2;
}

function inside(px, pz, poly) {
	let c = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, zi] = poly[i], [xj, zj] = poly[j];
		if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + EPS) + xi) c = !c;
	}
	return c;
}

/** The four corners of a w x d box centred at (x, z) rotated by rotY (front = +Z). */
export function corners(x, z, w, d, rotY) {
	const c = Math.cos(rotY), s = Math.sin(rotY);
	return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([lx, lz]) => [x + lx * c + lz * s, z - lx * s + lz * c]);
}

function axes(pts) {
	const out = [];
	for (let i = 0; i < 4; i++) {
		const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % 4];
		const ex = x2 - x1, ez = z2 - z1;
		const l = Math.hypot(ex, ez) || 1;
		out.push([-ez / l, ex / l]);
	}
	return out;
}

/** Separating-axis test: do two oriented boxes overlap by more than `gap`? */
export function boxesOverlap(a, b, gap = 0) {
	for (const [ax, az] of [...axes(a), ...axes(b)]) {
		let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
		for (const [x, z] of a) { const p = x * ax + z * az; aMin = Math.min(aMin, p); aMax = Math.max(aMax, p); }
		for (const [x, z] of b) { const p = x * ax + z * az; bMin = Math.min(bMin, p); bMax = Math.max(bMax, p); }
		if (aMax + gap <= bMin || bMax + gap <= aMin) return false;
	}
	return true;
}

function edgesOf(poly) {
	const out = [];
	for (let i = 0; i < poly.length; i++) {
		const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % poly.length];
		const len = Math.hypot(x2 - x1, z2 - z1);
		if (len < 0.3) continue;
		const ux = (x2 - x1) / len, uz = (z2 - z1) / len;
		let nx = -uz, nz = ux;
		// Inward normal: step a little along it from the midpoint and test.
		if (!inside((x1 + x2) / 2 + nx * 0.05, (z1 + z2) / 2 + nz * 0.05, poly)) { nx = -nx; nz = -nz; }
		out.push({ x1, z1, ux, uz, nx, nz, len });
	}
	return out.sort((a, b) => b.len - a.len);
}

function fits(poly, doors, placed, x, z, w, d, rotY, { gap = 0.04, wallMargin = 0.01 } = {}) {
	const pts = corners(x, z, w, d, rotY);
	for (const [px, pz] of pts) if (!inside(px, pz, poly)) return false;
	// A piece flush with a wall puts corners exactly on the polygon: also test just inside each edge midpoint.
	for (const door of doors) {
		// Keep a clear zone in front of each door: a box the door's width, 0.9 m deep, plus the swing.
		const zone = corners(door.x + door.nx * 0.5, door.z + door.nz * 0.5, door.width + 0.3, 1.0, Math.atan2(door.nx, door.nz));
		if (boxesOverlap(pts, zone)) return false;
	}
	for (const p of placed) if (boxesOverlap(pts, p.box, gap)) return false;
	return wallMargin >= 0;
}

/**
 * Lay out one room.
 * @param {{ polygon: number[][], kind: string }} room  polygon in world metres
 * @param {{ x:number, z:number, nx:number, nz:number, width:number }[]} doors  door centres on the room's walls, normal pointing into the room
 * @param {{ role:string, w:number, d:number, h:number, place:string, minArea?:number }[]} spec
 * @returns {{ placements: {role:string,x:number,z:number,rotY:number,w:number,d:number,h:number}[], skipped: string[] }}
 */
export function layoutRoom(room, doors, spec) {
	const poly = room.polygon;
	const area = polygonAreaM2(poly);
	const edges = edgesOf(poly);
	const placed = [];
	const skipped = [];

	const commit = (item, x, z, rotY) => {
		const box = corners(x, z, item.w, item.d, rotY);
		const p = { role: item.role, x, z, rotY, w: item.w, d: item.d, h: item.h, box };
		placed.push(p);
		return p;
	};

	const wallSpots = (item) => {
		const out = [];
		for (const e of edges) {
			if (e.len < item.w + 0.1) continue;
			const rotY = Math.atan2(e.nx, e.nz);
			const step = 0.2;
			for (let s = item.w / 2 + 0.05; s <= e.len - item.w / 2 - 0.05 + 1e-6; s += step) {
				const x = e.x1 + e.ux * s + e.nx * (item.d / 2 + 0.03);
				const z = e.z1 + e.uz * s + e.nz * (item.d / 2 + 0.03);
				out.push({ x, z, rotY, edge: e, s });
			}
		}
		return out;
	};

	const tryWall = (item, preferCorner) => {
		const spots = wallSpots(item);
		if (preferCorner) {
			// Corners first: spots closest to either end of their edge, then by edge length.
			spots.sort((a, b) => Math.min(a.s, a.edge.len - a.s) - Math.min(b.s, b.edge.len - b.s));
		}
		for (const s of spots) if (fits(poly, doors, placed, s.x, s.z, item.w, item.d, s.rotY)) return commit(item, s.x, s.z, s.rotY);
		return null;
	};

	for (const item of spec) {
		if (item.minArea && area < item.minArea) {
			skipped.push(`${item.role}: room is ${area.toFixed(1)} m2, needs ${item.minArea}`);
			continue;
		}
		const [mode, ref] = item.place.split(':');
		let p = null;
		if (mode === 'wall' || mode === 'headboard') {
			p = tryWall(item, mode === 'wall' && item.role !== 'sofa');
		} else if (mode === 'before') {
			const base = placed.find((q) => q.role === ref);
			if (base) {
				for (const gap of [0.4, 0.5, 0.35]) {
					const dist = base.d / 2 + gap + item.d / 2;
					const x = base.x + Math.sin(base.rotY) * dist, z = base.z + Math.cos(base.rotY) * dist;
					if (fits(poly, doors, placed, x, z, item.w, item.d, base.rotY)) { p = commit(item, x, z, base.rotY); break; }
				}
			}
		} else if (mode === 'beside') {
			const base = placed.find((q) => q.role === ref);
			if (base) {
				const rx = Math.cos(base.rotY), rz = -Math.sin(base.rotY);
				for (const sign of [1, -1]) {
					const dist = base.w / 2 + 0.05 + item.w / 2;
					const x = base.x + rx * dist * sign + Math.sin(base.rotY) * (item.d - base.d) / 2;
					const z = base.z + rz * dist * sign + Math.cos(base.rotY) * (item.d - base.d) / 2;
					if (fits(poly, doors, placed, x, z, item.w, item.d, base.rotY)) { p = commit(item, x, z, base.rotY); break; }
				}
			}
		} else if (mode === 'center') {
			let cx = 0, cz = 0;
			for (const [x, z] of poly) { cx += x; cz += z; }
			cx /= poly.length; cz /= poly.length;
			const rot = edges[0] ? Math.atan2(edges[0].nx, edges[0].nz) : 0;
			outer: for (let r = 0; r <= 2.5; r += 0.25) {
				for (let a = 0; a < (r ? 12 : 1); a++) {
					const x = cx + Math.cos((a / 12) * Math.PI * 2) * r, z = cz + Math.sin((a / 12) * Math.PI * 2) * r;
					for (const rotY of [rot, rot + Math.PI / 2]) {
						if (fits(poly, doors, placed, x, z, item.w, item.d, rotY, { gap: 0.9 })) { p = commit(item, x, z, rotY); break outer; }
					}
				}
			}
		}
		if (!p) skipped.push(`${item.role}: no clear spot`);
	}
	return { placements: placed.map(({ box, ...rest }) => rest), skipped };
}

/**
 * Rooms and doors in world metres, matching buildPlan3D's frame (centred on
 * the wall bounds, Y up, plan y mapped to world z).
 * @returns {{ id:string, name:string, kind:string, polygon:number[][], areaM2:number, doors:{x:number,z:number,nx:number,nz:number,width:number}[] }[]}
 */
export function metricRooms(plan, rooms) {
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
	const X = (px) => (px - cx) / ppm, Z = (py) => (py - cy) / ppm;
	const doorsM = plan.openings.filter((o) => o.type === 'door').map((o) => ({
		x: X((o.x1 + o.x2) / 2),
		z: Z((o.y1 + o.y2) / 2),
		width: Math.hypot(o.x2 - o.x1, o.y2 - o.y1) / ppm,
	}));
	return rooms.map((r) => {
		const polygon = r.polygon.map(([x, y]) => [X(x), Z(y)]);
		const doors = [];
		const edges = edgesOf(polygon);
		for (const d of doorsM) {
			let best = null;
			for (const e of edges) {
				const t = Math.max(0, Math.min(e.len, (d.x - e.x1) * e.ux + (d.z - e.z1) * e.uz));
				const qx = e.x1 + e.ux * t, qz = e.z1 + e.uz * t;
				const dist = Math.hypot(d.x - qx, d.z - qz);
				if (!best || dist < best.dist) best = { dist, e };
			}
			if (best && best.dist < 0.25) doors.push({ ...d, nx: best.e.nx, nz: best.e.nz });
		}
		return { id: r.id, name: r.name, kind: r.kind, polygon, areaM2: polygonAreaM2(polygon), doors };
	});
}
