// Placement for the factory twin: turns machine items plus the floor plan's
// measured walls into a placed layout in metres.
//
// Frame (same as src/floorplan/build3d.js, so the 3D builder and this module
// agree): origin at the centre of the walls' bounding box, x east, z south.
// Sheet coordinates (what an XLSX holds) are metres from the walls' top-left
// corner, east and south, the way a CAD printout reads.

import { wallBounds, effectiveScale, validatePlan } from '../floorplan/plan.js';

const HEIGHT_BY_TYPE = [
	[/rack|shelf|shelving|pallet/, 2.4],
	[/paint|booth|oven|furnace|tank/, 2.4],
	[/cnc|mill|lathe|press|saw|machine|robot|cell|printer/, 1.6],
	[/bench|table|inspection|qc|packing|station|desk|assembly/, 1.0],
];
const AUTO_GAP = 0.8;

/** Height in metres for a machine of this type. */
export function heightFor(item) {
	if (item.rack) return 2.4;
	const hay = `${item.type} ${item.name}`.toLowerCase();
	for (const [re, h] of HEIGHT_BY_TYPE) if (re.test(hay)) return h;
	return 1.4;
}

/** A hall plan around the items, for sheets uploaded without any floor plan image. */
export function synthesizePlan(items, { name = 'Hall' } = {}) {
	let maxX = 12;
	let maxY = 8;
	for (const it of items) {
		const r = Math.max(it.w, it.d) / 2;
		if (it.x != null) maxX = Math.max(maxX, it.x + r + 1.5);
		if (it.y != null) maxY = Math.max(maxY, it.y + r + 1.5);
	}
	const total = items.reduce((s, it) => s + it.w * it.d * it.quantity, 0);
	if (items.some((it) => it.x == null)) {
		const need = Math.sqrt(total * 4);
		maxX = Math.max(maxX, Math.ceil(need * 1.4));
		maxY = Math.max(maxY, Math.ceil(need));
	}
	const ppm = 100;
	const x0 = 100;
	const y0 = 100;
	const x1 = x0 + Math.round(maxX * ppm);
	const y1 = y0 + Math.round(maxY * ppm);
	const wall = (id, a, b, c, d) => ({ id, x1: a, y1: b, x2: c, y2: d, t: 20 });
	return validatePlan({
		name,
		width: x1 + 100,
		height: y1 + 100,
		pxPerM: ppm,
		scaleSource: 'calibrated',
		walls: [wall('w1', x0, y0, x1, y0), wall('w2', x1, y0, x1, y1), wall('w3', x1, y1, x0, y1), wall('w4', x0, y1, x0, y0)],
		openings: [{ id: 'o1', type: 'door', x1: x0 + 200, y1, x2: x0 + 290, y2: y1 }],
		labels: [{ name: 'Hall', x: (x0 + x1) / 2, y: (y0 + y1) / 2 }],
	});
}

/**
 * The plan in the twin frame: walls, openings and rooms in metres.
 * @param {object} plan validated plan (src/floorplan/plan.js)
 * @param {object[]} rooms from computeRooms(plan)
 */
export function planGeometry(plan, rooms) {
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	const cx = (b.minX + b.maxX) / 2;
	const cy = (b.minY + b.maxY) / 2;
	const X = (px) => (px - cx) / ppm;
	const Z = (py) => (py - cy) / ppm;
	return {
		ppm,
		scaleSource: plan.scaleSource,
		widthM: (b.maxX - b.minX) / ppm,
		depthM: (b.maxY - b.minY) / ppm,
		walls: plan.walls.map((w) => ({ id: w.id, x1: X(w.x1), z1: Z(w.y1), x2: X(w.x2), z2: Z(w.y2), t: w.t / ppm })),
		openings: plan.openings.map((o) => ({ id: o.id, type: o.type, x1: X(o.x1), z1: Z(o.y1), x2: X(o.x2), z2: Z(o.y2) })),
		rooms: rooms.map((r) => ({
			id: r.id,
			name: r.name,
			kind: r.kind,
			areaM2: r.areaM2,
			poly: r.polygon.map(([px, py]) => [X(px), Z(py)]),
		})),
	};
}

export function pointInPoly(x, z, poly) {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, zi] = poly[i];
		const [xj, zj] = poly[j];
		if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
	}
	return inside;
}

/** The room (index into geom.rooms) containing the point, or -1. */
export function roomAt(geom, x, z) {
	return geom.rooms.findIndex((r) => pointInPoly(x, z, r.poly));
}

/** Axis-aligned extents of a footprint after rotation (quarter turns are exact). */
export function extents(w, d, rotationDeg) {
	const a = (rotationDeg * Math.PI) / 180;
	const c = Math.abs(Math.cos(a));
	const s = Math.abs(Math.sin(a));
	return { ex: w * c + d * s, ez: w * s + d * c };
}

/** Does the segment cross the box (Liang-Barsky)? */
export function segmentHitsBox(x1, z1, x2, z2, minX, minZ, maxX, maxZ) {
	let t0 = 0;
	let t1 = 1;
	const dx = x2 - x1;
	const dz = z2 - z1;
	const clip = (p, q) => {
		if (p === 0) return q >= 0;
		const r = q / p;
		if (p < 0) {
			if (r > t1) return false;
			if (r > t0) t0 = r;
		} else {
			if (r < t0) return false;
			if (r < t1) t1 = r;
		}
		return true;
	};
	return clip(-dx, x1 - minX) && clip(dx, maxX - x1) && clip(-dz, z1 - minZ) && clip(dz, maxZ - z1);
}

/** Is a footprint centred at (x, z) clear of every wall by `clear` metres and inside room `roomIdx`? */
export function fitsAt(geom, roomIdx, x, z, ex, ez, clear) {
	const hx = ex / 2;
	const hz = ez / 2;
	const room = geom.rooms[roomIdx];
	if (room) {
		for (const [px, pz] of [[x - hx, z - hz], [x + hx, z - hz], [x + hx, z + hz], [x - hx, z + hz]]) {
			if (!pointInPoly(px, pz, room.poly)) return false;
		}
	}
	for (const w of geom.walls) {
		const m = w.t / 2 + clear;
		if (segmentHitsBox(w.x1, w.z1, w.x2, w.z2, x - hx - m, z - hz - m, x + hx + m, z + hz + m)) return false;
	}
	return true;
}

/** Inventory boxes stacked on a rack, positions local to the rack centre (unrotated). */
export function fillRack(rack, height) {
	const box = rack.box || { l: 0.5, w: 0.4, h: 0.35 };
	const pad = 0.03;
	const along = Math.max(1, Math.floor((rack.w - pad) / (box.l + pad)));
	const across = Math.max(1, Math.floor((rack.d - pad) / (box.w + pad)));
	const levels = Math.max(1, Math.floor((height - 0.15) / (box.h + 0.08)));
	const out = [];
	const target = rack.boxes;
	for (let lv = 0; lv < levels && out.length < target; lv++) {
		for (let k = 0; k < across && out.length < target; k++) {
			for (let i = 0; i < along && out.length < target; i++) {
				out.push({
					x: (i - (along - 1) / 2) * (box.l + pad),
					y: 0.1 + lv * (box.h + 0.08) + box.h / 2,
					z: (k - (across - 1) / 2) * (box.w + pad),
					l: box.l,
					w: box.w,
					h: box.h,
				});
			}
		}
	}
	return out;
}

/**
 * Place items in the plan.
 * @returns {{ geom, machines: object[], issues: {id:string,message:string}[] }}
 */
export function placeItems(items, geom) {
	const issues = [];
	const machines = [];
	const ox = geom.widthM / 2;
	const oz = geom.depthM / 2;
	const pending = [];
	for (const it of items) {
		const h = heightFor(it);
		for (let n = 0; n < it.quantity; n++) {
			const m = {
				uid: it.quantity > 1 ? `${it.id}.${n + 1}` : it.id,
				id: it.id,
				name: it.quantity > 1 ? `${it.name} ${n + 1}` : it.name,
				type: it.type,
				w: it.w,
				d: it.d,
				h,
				rotation: it.rotation,
				rack: it.rack,
				fixed: it.fixed,
				freq: it.freq,
				step: it.step,
				cycle: it.cycle,
				x: 0,
				z: 0,
				placed: 'sheet',
				boxes: [],
				source: it.source,
			};
			if (it.x != null && it.y != null) {
				const a = (it.rotation * Math.PI) / 180;
				const off = n * (it.w + 0.3);
				m.x = it.x - ox + Math.cos(a) * off;
				m.z = it.y - oz + Math.sin(a) * off;
			} else {
				m.placed = 'auto';
				pending.push(m);
			}
			if (it.rack && it.boxes) m.boxes = fillRack({ w: it.w, d: it.d, boxes: it.boxes, box: it.box }, h);
			machines.push(m);
		}
	}
	autoPlace(pending, machines, geom, issues);
	for (const m of machines) {
		const { ex, ez } = extents(m.w, m.d, m.rotation);
		m.room = roomAt(geom, m.x, m.z);
		if (m.room < 0) issues.push({ id: m.uid, message: `${m.name} sits outside every room.` });
		else if (!fitsAt(geom, m.room, m.x, m.z, ex, ez, 0)) issues.push({ id: m.uid, message: `${m.name} touches a wall or leaves its room.` });
	}
	return { geom, machines, issues };
}

/** Row-by-row packing of items that have no coordinates, in the largest room, clear of placed machines. */
function autoPlace(pending, all, geom, issues) {
	if (!pending.length) return;
	const room = geom.rooms.reduce((best, r, i) => (!best || r.areaM2 > geom.rooms[best.i].areaM2 ? { i } : best), null);
	const placed = all.filter((m) => m.placed === 'sheet');
	const target = room ? room.i : -1;
	const poly = room ? geom.rooms[target].poly : null;
	const xs = poly ? poly.map((p) => p[0]) : [-geom.widthM / 2, geom.widthM / 2];
	const zs = poly ? poly.map((p) => p[1]) : [-geom.depthM / 2, geom.depthM / 2];
	const minX = Math.min(...xs) + 0.6;
	const maxX = Math.max(...xs) - 0.6;
	const minZ = Math.min(...zs) + 0.6;
	const maxZ = Math.max(...zs) - 0.6;
	const overlaps = (m, x, z) => {
		const a = extents(m.w, m.d, m.rotation);
		return [...placed].some((p) => {
			const b = extents(p.w, p.d, p.rotation);
			return Math.abs(p.x - x) < (a.ex + b.ex) / 2 + AUTO_GAP * 0.5 && Math.abs(p.z - z) < (a.ez + b.ez) / 2 + AUTO_GAP * 0.5;
		});
	};
	const step = 0.4;
	for (const m of pending) {
		const { ex, ez } = extents(m.w, m.d, m.rotation);
		let done = false;
		for (let z = minZ + ez / 2; z <= maxZ - ez / 2 && !done; z += step) {
			for (let x = minX + ex / 2; x <= maxX - ex / 2 && !done; x += step) {
				if (overlaps(m, x, z)) continue;
				if (target >= 0 && !fitsAt(geom, target, x, z, ex, ez, 0.3)) continue;
				m.x = x;
				m.z = z;
				placed.push(m);
				done = true;
			}
		}
		if (!done) {
			issues.push({ id: m.uid, message: `There is no free floor for ${m.name}; it was left at the room centre.` });
			m.x = (minX + maxX) / 2;
			m.z = (minZ + maxZ) / 2;
		}
	}
}
