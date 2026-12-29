// Procedural buildings. A rectangular footprint is split
// into floors and bays; each bay on each facade is a window (with reveal,
// frame and recessed glass), a door or a blank panel, with optional ledges
// between floors and a flat, gable, hip or shed roof. UVs are in metres
// divided by TILE_METRES, so a material that covers TILE_METRES per repeat
// lands at real-world scale.

import * as THREE from 'three';
import { createRng, clamp } from './rng.js';
import { MeshBuilder } from './geometry.js';

export const TILE_METRES = 2;

const r = (key, label, min, max, step, group) => ({ key, label, type: 'range', min, max, step, group });
const s = (key, label, options, group) => ({ key, label, type: 'select', options, group });
const c = (key, label, group) => ({ key, label, type: 'color', group });
const b = (key, label, group) => ({ key, label, type: 'bool', group });

const WALL_FAMILIES = [
	{ id: 'bricks', label: 'Bricks' },
	{ id: 'concrete', label: 'Concrete' },
	{ id: 'planks', label: 'Wood siding' },
	{ id: 'stone', label: 'Stone' },
	{ id: 'tiles', label: 'Tiles' },
	{ id: 'metal', label: 'Metal panels' },
];
const ROOF_FAMILIES = [
	{ id: 'shingles', label: 'Shingles' },
	{ id: 'metal', label: 'Metal' },
	{ id: 'concrete', label: 'Concrete' },
	{ id: 'planks', label: 'Wood' },
	{ id: 'tiles', label: 'Tiles' },
];

export const BUILDING_SCHEMA = [
	r('width', 'Width (m)', 3, 60, 0.5, 'Shape'),
	r('depth', 'Depth (m)', 3, 60, 0.5, 'Shape'),
	r('floors', 'Floors', 1, 30, 1, 'Shape'),
	r('floorHeight', 'Floor height (m)', 2.4, 8, 0.1, 'Shape'),
	s('roof', 'Roof', [
		{ id: 'flat', label: 'Flat with parapet' },
		{ id: 'gable', label: 'Gable' },
		{ id: 'hip', label: 'Hip' },
		{ id: 'shed', label: 'Shed (one slope)' },
	], 'Shape'),
	r('roofPitch', 'Roof pitch (deg)', 5, 60, 1, 'Shape'),
	r('overhang', 'Overhang (m)', 0, 1.5, 0.05, 'Shape'),
	r('windowWidth', 'Window width (m)', 0.4, 4, 0.05, 'Openings'),
	r('windowHeight', 'Window height (m)', 0.4, 4, 0.05, 'Openings'),
	r('sill', 'Sill height (m)', 0, 6, 0.05, 'Openings'),
	r('bay', 'Window spacing (m)', 1, 8, 0.1, 'Openings'),
	r('blank', 'Blank bays', 0, 1, 0.01, 'Openings'),
	r('doorWidth', 'Door width (m)', 0.8, 4, 0.05, 'Openings'),
	r('doorHeight', 'Door height (m)', 1.8, 6, 0.05, 'Openings'),
	b('shopfront', 'Shop front on ground floor', 'Openings'),
	r('ledge', 'Floor ledges (m)', 0, 0.4, 0.01, 'Details'),
	r('reveal', 'Window depth (m)', 0.02, 0.5, 0.01, 'Details'),
	s('wall', 'Wall material', WALL_FAMILIES, 'Materials'),
	c('wallColor', 'Wall colour', 'Materials'),
	s('roofMaterial', 'Roof material', ROOF_FAMILIES, 'Materials'),
	c('roofColor', 'Roof colour', 'Materials'),
	c('trimColor', 'Frames and ledges', 'Materials'),
	c('glassColor', 'Glass tint', 'Materials'),
];

const base = (o) => ({
	kind: 'building',
	width: 10,
	depth: 8,
	floors: 3,
	floorHeight: 3.1,
	roof: 'gable',
	roofPitch: 32,
	overhang: 0.35,
	windowWidth: 1.1,
	windowHeight: 1.5,
	sill: 0.9,
	bay: 2.6,
	blank: 0.05,
	doorWidth: 1.1,
	doorHeight: 2.2,
	shopfront: false,
	ledge: 0.08,
	reveal: 0.18,
	wall: 'bricks',
	wallColor: '#9a4a32',
	roofMaterial: 'shingles',
	roofColor: '#4a3a34',
	trimColor: '#e8e2d4',
	glassColor: '#7f97a8',
	...o,
});

export const BUILDING_PRESETS = Object.freeze([
	{ id: 'townhouse', name: 'Brick townhouse', params: base({}) },
	{ id: 'cottage', name: 'Cottage', params: base({ width: 8, depth: 6, floors: 1, floorHeight: 2.8, roofPitch: 42, wall: 'stone', wallColor: '#a09a8c', roofColor: '#5a4030', bay: 2.4, windowHeight: 1.2, trimColor: '#f0ebe0' }) },
	{ id: 'shop-row', name: 'Shops with flats', params: base({ width: 18, depth: 10, floors: 4, roof: 'flat', wall: 'concrete', wallColor: '#c9c2b2', shopfront: true, bay: 3, windowWidth: 1.4, trimColor: '#3a3a3a', glassColor: '#5f7a8c' }) },
	{ id: 'office', name: 'Office block', params: base({ width: 24, depth: 18, floors: 10, floorHeight: 3.6, roof: 'flat', wall: 'metal', wallColor: '#8e949a', bay: 1.6, windowWidth: 1.4, windowHeight: 2.6, sill: 0.5, blank: 0, ledge: 0.05, reveal: 0.06, trimColor: '#2b2f33', glassColor: '#4c6a80' }) },
	{ id: 'barn', name: 'Wooden barn', params: base({ width: 12, depth: 18, floors: 1, floorHeight: 5, roof: 'gable', roofPitch: 38, wall: 'planks', wallColor: '#8a3a2a', roofMaterial: 'metal', roofColor: '#6e7378', bay: 4, windowWidth: 0.9, windowHeight: 0.9, sill: 2.8, blank: 0.4, doorWidth: 3.4, doorHeight: 3.6, ledge: 0, trimColor: '#efe6d6' }) },
	{ id: 'tower', name: 'Stone tower', params: base({ width: 6, depth: 6, floors: 6, floorHeight: 3.4, roof: 'hip', roofPitch: 55, wall: 'stone', wallColor: '#8a857b', roofColor: '#3c3a3a', bay: 3, windowWidth: 0.6, windowHeight: 1.3, blank: 0.3, reveal: 0.35, ledge: 0.12 }) },
	{ id: 'warehouse', name: 'Warehouse', params: base({ width: 30, depth: 20, floors: 1, floorHeight: 7, roof: 'shed', roofPitch: 8, wall: 'metal', wallColor: '#6f7d86', roofMaterial: 'metal', roofColor: '#8a9096', bay: 5, windowWidth: 3, windowHeight: 1, sill: 5, blank: 0.2, doorWidth: 4, doorHeight: 4.5, ledge: 0, reveal: 0.05, trimColor: '#c8a032' }) },
	{ id: 'villa', name: 'Plaster villa', params: base({ width: 14, depth: 10, floors: 2, floorHeight: 3.3, roof: 'hip', roofPitch: 24, overhang: 0.7, wall: 'concrete', wallColor: '#e6d2b0', roofMaterial: 'tiles', roofColor: '#b0583a', bay: 3, windowWidth: 1.2, windowHeight: 1.8, sill: 0.6, ledge: 0.1, trimColor: '#ffffff', glassColor: '#6f8a98' }) },
]);

const _n = new THREE.Vector3();

/** Adds a quad p0..p3 (counter-clockwise seen from the front) with metre UVs. */
function quad(mb, p0, p1, p2, p3) {
	_n.subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p3, p0)).normalize();
	const n = _n.clone();
	const uvFor = (p) => {
		// Project along the face's dominant axis so every face tiles at scale.
		if (Math.abs(n.y) > 0.5) return [p.x / TILE_METRES, -p.z / TILE_METRES];
		const horiz = Math.abs(n.x) > Math.abs(n.z) ? p.z : p.x;
		return [horiz / TILE_METRES, p.y / TILE_METRES];
	};
	const w = [0, 0, 0, 0];
	const ids = [p0, p1, p2, p3].map((p) => {
		const [u, v] = uvFor(p);
		return mb.vertex(p, n, u, v, w);
	});
	mb.quad(ids[0], ids[1], ids[2], ids[3]);
}

/** UVs for sloped roofs follow the slope so shingle rows run along the eaves. */
function roofQuad(mb, p0, p1, p2, p3) {
	const n = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p3, p0)).normalize();
	const along = new THREE.Vector3().subVectors(p1, p0).normalize();
	const up = new THREE.Vector3().crossVectors(n, along).normalize();
	const w = [0, 0, 0, 0];
	const ids = [p0, p1, p2, p3].map((p) => {
		const d = new THREE.Vector3().subVectors(p, p0);
		return mb.vertex(p, n, d.dot(along) / TILE_METRES, d.dot(up) / TILE_METRES, w);
	});
	mb.quad(ids[0], ids[1], ids[2], ids[3]);
}

/** The triangular end of a hip roof, with the same UVs as roofQuad. */
function roofTri(mb, p0, p1, p2) {
	const along = new THREE.Vector3().subVectors(p1, p0).normalize();
	const n = new THREE.Vector3().crossVectors(along, new THREE.Vector3().subVectors(p2, p0)).normalize();
	const up = new THREE.Vector3().crossVectors(n, along);
	const ids = [p0, p1, p2].map((p) => {
		const d = new THREE.Vector3().subVectors(p, p0);
		return mb.vertex(p, n, d.dot(along) / TILE_METRES, d.dot(up) / TILE_METRES, [0, 0, 0, 0]);
	});
	mb.tri(ids[0], ids[1], ids[2]);
}

function tri(mb, p0, p1, p2) {
	const n = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0)).normalize();
	const w = [0, 0, 0, 0];
	const uv = (p) => [(Math.abs(n.x) > Math.abs(n.z) ? p.z : p.x) / TILE_METRES, p.y / TILE_METRES];
	const a = mb.vertex(p0, n, ...uv(p0), w);
	const b2 = mb.vertex(p1, n, ...uv(p1), w);
	const c2 = mb.vertex(p2, n, ...uv(p2), w);
	mb.tri(a, b2, c2);
}

/** A box from min to max corners, all six faces outward. */
function box(mb, min, max) {
	const V = (x, y, z) => new THREE.Vector3(x, y, z);
	const [a, b2] = [min, max];
	quad(mb, V(a.x, a.y, b2.z), V(b2.x, a.y, b2.z), V(b2.x, b2.y, b2.z), V(a.x, b2.y, b2.z)); // +z
	quad(mb, V(b2.x, a.y, a.z), V(a.x, a.y, a.z), V(a.x, b2.y, a.z), V(b2.x, b2.y, a.z)); // -z
	quad(mb, V(b2.x, a.y, b2.z), V(b2.x, a.y, a.z), V(b2.x, b2.y, a.z), V(b2.x, b2.y, b2.z)); // +x
	quad(mb, V(a.x, a.y, a.z), V(a.x, a.y, b2.z), V(a.x, b2.y, b2.z), V(a.x, b2.y, a.z)); // -x
	quad(mb, V(a.x, b2.y, b2.z), V(b2.x, b2.y, b2.z), V(b2.x, b2.y, a.z), V(a.x, b2.y, a.z)); // top
	quad(mb, V(a.x, a.y, a.z), V(b2.x, a.y, a.z), V(b2.x, a.y, b2.z), V(a.x, a.y, b2.z)); // bottom
}

/**
 * Builds the meshes. Returns { walls, roof, glass, trim } as BufferGeometry
 * (glass may be null) and the window count.
 */
export function buildBuilding(p, seed) {
	const rng = createRng(`${seed}:building`);
	const walls = new MeshBuilder();
	const roof = new MeshBuilder();
	const glass = new MeshBuilder();
	const trim = new MeshBuilder();
	const W = p.width;
	const D = p.depth;
	const floors = Math.max(1, Math.round(p.floors));
	const FH = p.floorHeight;
	const top = floors * FH;
	const rev = clamp(p.reveal, 0.02, 0.5);
	let windows = 0;

	// Each facade: origin corner, the direction along it, its outward normal, its length.
	const facades = [
		{ o: new THREE.Vector3(-W / 2, 0, D / 2), along: new THREE.Vector3(1, 0, 0), out: new THREE.Vector3(0, 0, 1), len: W, front: true },
		{ o: new THREE.Vector3(W / 2, 0, D / 2), along: new THREE.Vector3(0, 0, -1), out: new THREE.Vector3(1, 0, 0), len: D },
		{ o: new THREE.Vector3(W / 2, 0, -D / 2), along: new THREE.Vector3(-1, 0, 0), out: new THREE.Vector3(0, 0, -1), len: W },
		{ o: new THREE.Vector3(-W / 2, 0, -D / 2), along: new THREE.Vector3(0, 0, 1), out: new THREE.Vector3(-1, 0, 0), len: D },
	];
	const P = (f, s2, y, d = 0) => f.o.clone().addScaledVector(f.along, s2).setY(y).addScaledVector(f.out, d);

	for (const f of facades) {
		const bays = Math.max(1, Math.floor(f.len / p.bay));
		const bw = f.len / bays;
		const doorBay = f.front ? Math.floor(bays / 2) : -1;
		for (let fl = 0; fl < floors; fl++) {
			const y0 = fl * FH;
			const y1 = y0 + FH;
			for (let bi = 0; bi < bays; bi++) {
				const s0 = bi * bw;
				const s1 = s0 + bw;
				let hole = null;
				let isDoor = false;
				if (fl === 0 && bi === doorBay) {
					const dw = Math.min(p.doorWidth, bw - 0.2);
					hole = { a: (s0 + s1) / 2 - dw / 2, b: (s0 + s1) / 2 + dw / 2, lo: 0, hi: Math.min(p.doorHeight, FH - 0.2) };
					isDoor = true;
				} else if (fl === 0 && p.shopfront && f.front) {
					hole = { a: s0 + 0.25, b: s1 - 0.25, lo: 0.45, hi: Math.min(FH - 0.35, 3) };
				} else if (rng.next() >= p.blank) {
					const ww = Math.min(p.windowWidth, bw - 0.2);
					const lo = Math.min(p.sill, FH - 0.4);
					hole = { a: (s0 + s1) / 2 - ww / 2, b: (s0 + s1) / 2 + ww / 2, lo: y0 + lo, hi: y0 + Math.min(lo + p.windowHeight, FH - 0.15) };
					hole.lo -= y0;
					hole.hi -= y0;
				}
				if (!hole || hole.hi - hole.lo < 0.2) {
					quad(walls, P(f, s0, y0), P(f, s1, y0), P(f, s1, y1), P(f, s0, y1));
					continue;
				}
				const ya = y0 + hole.lo;
				const yb = y0 + hole.hi;
				// Wall around the opening.
				if (hole.a > s0) quad(walls, P(f, s0, y0), P(f, hole.a, y0), P(f, hole.a, y1), P(f, s0, y1));
				if (hole.b < s1) quad(walls, P(f, hole.b, y0), P(f, s1, y0), P(f, s1, y1), P(f, hole.b, y1));
				if (ya > y0) quad(walls, P(f, hole.a, y0), P(f, hole.b, y0), P(f, hole.b, ya), P(f, hole.a, ya));
				if (yb < y1) quad(walls, P(f, hole.a, yb), P(f, hole.b, yb), P(f, hole.b, y1), P(f, hole.a, y1));
				// Reveal: four faces stepping in to the glass or door.
				// Sides face into the opening, the head faces down, the sill faces up.
				quad(trim, P(f, hole.a, ya), P(f, hole.a, ya, -rev), P(f, hole.a, yb, -rev), P(f, hole.a, yb));
				quad(trim, P(f, hole.b, ya, -rev), P(f, hole.b, ya), P(f, hole.b, yb), P(f, hole.b, yb, -rev));
				quad(trim, P(f, hole.a, yb), P(f, hole.a, yb, -rev), P(f, hole.b, yb, -rev), P(f, hole.b, yb));
				if (!isDoor) quad(trim, P(f, hole.a, ya, -rev), P(f, hole.a, ya), P(f, hole.b, ya), P(f, hole.b, ya, -rev));
				if (isDoor) {
					quad(trim, P(f, hole.a, ya, -rev), P(f, hole.b, ya, -rev), P(f, hole.b, yb, -rev), P(f, hole.a, yb, -rev));
				} else {
					// Glass with a mullion, and a crossbar on taller windows.
					quad(glass, P(f, hole.a, ya, -rev), P(f, hole.b, ya, -rev), P(f, hole.b, yb, -rev), P(f, hole.a, yb, -rev));
					const mid = (hole.a + hole.b) / 2;
					const t = 0.035;
					box(trim, minV(P(f, mid - t, ya, -rev), P(f, mid + t, yb, -rev + 0.04)), maxV(P(f, mid - t, ya, -rev), P(f, mid + t, yb, -rev + 0.04)));
					if (hole.hi - hole.lo > 1.1) {
						const ym = ya + (yb - ya) * 0.62;
						box(trim, minV(P(f, hole.a, ym - t, -rev), P(f, hole.b, ym + t, -rev + 0.04)), maxV(P(f, hole.a, ym - t, -rev), P(f, hole.b, ym + t, -rev + 0.04)));
					}
					// Sill.
					box(trim, minV(P(f, hole.a - 0.05, ya - 0.06, -0.02), P(f, hole.b + 0.05, ya, 0.06)), maxV(P(f, hole.a - 0.05, ya - 0.06, -0.02), P(f, hole.b + 0.05, ya, 0.06)));
					windows++;
				}
			}
			// Ledge at the top of each floor below the roof line.
			if (p.ledge > 0 && fl < floors - 1) {
				box(trim, minV(P(f, -p.ledge, y1 - 0.08), P(f, f.len + p.ledge, y1 + 0.08, p.ledge)), maxV(P(f, -p.ledge, y1 - 0.08), P(f, f.len + p.ledge, y1 + 0.08, p.ledge)));
			}
		}
	}

	// Roof.
	const o = p.overhang;
	const V = (x, y, z) => new THREE.Vector3(x, y, z);
	const pitch = THREE.MathUtils.degToRad(p.roofPitch);
	if (p.roof === 'flat') {
		quad(roof, V(-W / 2, top, D / 2), V(W / 2, top, D / 2), V(W / 2, top, -D / 2), V(-W / 2, top, -D / 2));
		const ph = 0.9;
		const t = 0.25;
		box(trim, V(-W / 2, top, D / 2 - t), V(W / 2, top + ph, D / 2));
		box(trim, V(-W / 2, top, -D / 2), V(W / 2, top + ph, -D / 2 + t));
		box(trim, V(W / 2 - t, top, -D / 2), V(W / 2, top + ph, D / 2));
		box(trim, V(-W / 2, top, -D / 2), V(-W / 2 + t, top + ph, D / 2));
	} else if (p.roof === 'gable') {
		// Ridge along the longer side.
		const alongX = W >= D;
		const span = alongX ? D : W;
		const run = alongX ? W : D;
		const rise = Math.tan(pitch) * (span / 2);
		const ridgeY = top + rise;
		const ex = span / 2 + o;
		const eaveY = top - Math.tan(pitch) * o;
		const pt = (a, b2, y) => (alongX ? V(a, y, b2) : V(b2, y, a));
		const hr = run / 2 + o;
		// Two slopes. Swapping x and z mirrors the shape, so the run flips to keep them facing up.
		const h0 = alongX ? -hr : hr;
		roofQuad(roof, pt(h0, ex, eaveY), pt(-h0, ex, eaveY), pt(-h0, 0, ridgeY), pt(h0, 0, ridgeY));
		roofQuad(roof, pt(-h0, -ex, eaveY), pt(h0, -ex, eaveY), pt(h0, 0, ridgeY), pt(-h0, 0, ridgeY));
		// Gable ends in wall material.
		for (const sgn of [-1, 1]) {
			const a = pt((sgn * run) / 2, span / 2, top);
			const b2 = pt((sgn * run) / 2, -span / 2, top);
			const cpt = pt((sgn * run) / 2, 0, ridgeY);
			if ((sgn > 0) === alongX) tri(walls, a, b2, cpt);
			else tri(walls, b2, a, cpt);
		}
	} else if (p.roof === 'hip') {
		const rise = Math.tan(pitch) * (Math.min(W, D) / 2);
		const ry = top + rise;
		const eave = top - Math.tan(pitch) * o;
		const hw = W / 2 + o;
		const hd = D / 2 + o;
		const ridgeHalf = Math.max(0, (Math.max(W, D) - Math.min(W, D)) / 2);
		const r1 = W >= D ? V(-ridgeHalf, ry, 0) : V(0, ry, -ridgeHalf);
		const r2 = W >= D ? V(ridgeHalf, ry, 0) : V(0, ry, ridgeHalf);
		const c00 = V(-hw, eave, -hd);
		const c10 = V(hw, eave, -hd);
		const c11 = V(hw, eave, hd);
		const c01 = V(-hw, eave, hd);
		if (W >= D) {
			roofQuad(roof, c01, c11, r2, r1);
			roofQuad(roof, c10, c00, r1, r2);
			roofTri(roof, c11, c10, r2);
			roofTri(roof, c00, c01, r1);
		} else {
			roofQuad(roof, c11, c10, r1, r2);
			roofQuad(roof, c00, c01, r2, r1);
			roofTri(roof, c01, c11, r2);
			roofTri(roof, c10, c00, r1);
		}
	} else {
		// Shed: one slope rising toward the back.
		const rise = Math.tan(pitch) * D;
		const hw = W / 2 + o;
		roofQuad(roof, V(-hw, top - Math.tan(pitch) * o, D / 2 + o), V(hw, top - Math.tan(pitch) * o, D / 2 + o), V(hw, top + rise + Math.tan(pitch) * o, -D / 2 - o), V(-hw, top + rise + Math.tan(pitch) * o, -D / 2 - o));
		quad(walls, V(W / 2, top, -D / 2), V(-W / 2, top, -D / 2), V(-W / 2, top + rise, -D / 2), V(W / 2, top + rise, -D / 2));
		tri(walls, V(W / 2, top, D / 2), V(W / 2, top, -D / 2), V(W / 2, top + rise, -D / 2));
		tri(walls, V(-W / 2, top, -D / 2), V(-W / 2, top, D / 2), V(-W / 2, top + rise, -D / 2));
	}
	// Roof underside, so overhangs are not see-through from below. A shed roof
	// has eaves at two heights, so its underside follows the slope.
	if (p.roof === 'shed' && o > 0) {
		const hw = W / 2 + o;
		const front = top - Math.tan(pitch) * o;
		const back = top + Math.tan(pitch) * (D + o);
		roofQuad(roof, V(hw, front, D / 2 + o), V(-hw, front, D / 2 + o), V(-hw, back, -D / 2 - o), V(hw, back, -D / 2 - o));
	} else if (p.roof !== 'flat' && o > 0) {
		const eave = top - Math.tan(pitch) * o;
		quad(roof, V(-W / 2 - o, eave, -D / 2 - o), V(W / 2 + o, eave, -D / 2 - o), V(W / 2 + o, eave, D / 2 + o), V(-W / 2 - o, eave, D / 2 + o));
	}
	// Plinth.
	box(trim, V(-W / 2 - 0.06, -0.3, -D / 2 - 0.06), V(W / 2 + 0.06, 0.25, D / 2 + 0.06));

	return {
		walls: walls.toGeometry(),
		roof: roof.vertexCount ? roof.toGeometry() : null,
		glass: glass.vertexCount ? glass.toGeometry() : null,
		trim: trim.vertexCount ? trim.toGeometry() : null,
		windows,
	};
}

function minV(a, b2) {
	return new THREE.Vector3(Math.min(a.x, b2.x), Math.min(a.y, b2.y), Math.min(a.z, b2.z));
}

function maxV(a, b2) {
	return new THREE.Vector3(Math.max(a.x, b2.x), Math.max(a.y, b2.y), Math.max(a.z, b2.z));
}
