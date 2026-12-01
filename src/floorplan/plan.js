// The editable floor plan model behind /floor-plan-to-3d, shared by the page
// (src/floor-plan-to-3d.js), the 3D builder (src/floorplan/build3d.js) and the
// API (api/floorplan.js), so a saved plan is validated by the same code that
// produced it.
//
// Geometry stays in the source image's pixel space; `pxPerM` converts to
// metres. Rooms are never stored: they are recomputed from the walls and
// openings after every edit (src/floorplan/vectorize.js detectRooms), and room
// names live on label points, so a name follows its room through any edit.
//
//   { v, name, width, height, pxPerM, scaleSource, wallHeight,
//     walls:    [{ id, x1, y1, x2, y2, t }],
//     openings: [{ id, type: 'door'|'window', x1, y1, x2, y2 }],
//     labels:   [{ name, x, y }] }

import { detectRooms, pointInPolygon, pointToSegment, wallLength } from './vectorize.js';

export const PLAN_VERSION = 1;
export const DEFAULT_WALL_HEIGHT_M = 2.7;
export const DOOR_HEIGHT_M = 2.1;
export const SILL_HEIGHT_M = 0.9;
export const LIMITS = Object.freeze({ maxSide: 8192, walls: 3000, openings: 1500, labels: 400, name: 80, label: 40 });

/** A plan that fails validation, with a message the person can act on. */
export class PlanError extends Error {
	constructor(message) {
		super(message);
		this.name = 'PlanError';
		this.code = 'invalid_plan';
		this.status = 400;
	}
}

let seq = 0;
/** A short id unique within a session (plans from the vectorizer carry their own). */
export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(++seq).toString(36)}`;

/** Wrap a vectorizer result as an editable plan. */
export function createPlan(vec, { name = 'Floor plan' } = {}) {
	return {
		v: PLAN_VERSION,
		name,
		width: vec.width,
		height: vec.height,
		pxPerM: vec.scale?.pxPerM || null,
		scaleSource: vec.scale?.source || null,
		wallHeight: DEFAULT_WALL_HEIGHT_M,
		walls: vec.walls.map((w) => ({ id: w.id, x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, t: w.t })),
		openings: vec.openings.map((o) => ({ id: o.id, type: o.type, x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2 })),
		labels: [],
	};
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const round2 = (v) => Math.round(v * 100) / 100;

function cleanText(v, max) {
	return String(v ?? '')
		.replace(/[\u0000-\u001f\u007f<>]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, max);
}

function inside(v, max) {
	return finite(v) && v >= -max && v <= max * 2;
}

/**
 * Normalise an untrusted plan (a saved file, a request body) or throw PlanError.
 * Coordinates are rounded to 0.01 px and every string is stripped of markup.
 */
export function validatePlan(input) {
	if (!input || typeof input !== 'object') throw new PlanError('The plan must be an object.');
	const width = Math.round(Number(input.width));
	const height = Math.round(Number(input.height));
	if (!(width >= 16 && width <= LIMITS.maxSide && height >= 16 && height <= LIMITS.maxSide))
		throw new PlanError(`The plan's width and height must be between 16 and ${LIMITS.maxSide} pixels.`);
	const side = Math.max(width, height);
	const walls = Array.isArray(input.walls) ? input.walls : [];
	const openings = Array.isArray(input.openings) ? input.openings : [];
	const labels = Array.isArray(input.labels) ? input.labels : [];
	if (!walls.length) throw new PlanError('The plan has no walls.');
	if (walls.length > LIMITS.walls) throw new PlanError(`A plan can hold at most ${LIMITS.walls} walls.`);
	if (openings.length > LIMITS.openings) throw new PlanError(`A plan can hold at most ${LIMITS.openings} doors and windows.`);
	if (labels.length > LIMITS.labels) throw new PlanError(`A plan can hold at most ${LIMITS.labels} room names.`);
	const ids = new Set();
	const id = (raw, prefix, i) => {
		let v = /^[A-Za-z0-9_-]{1,32}$/.test(String(raw ?? '')) ? String(raw) : `${prefix}${i}`;
		while (ids.has(v)) v = `${v}_`;
		ids.add(v);
		return v;
	};
	const seg = (s, what, i) => {
		for (const k of ['x1', 'y1', 'x2', 'y2'])
			if (!inside(s[k], side)) throw new PlanError(`${what} ${i + 1} has an invalid ${k}.`);
		return { x1: round2(s.x1), y1: round2(s.y1), x2: round2(s.x2), y2: round2(s.y2) };
	};
	const pxPerM = input.pxPerM == null ? null : Number(input.pxPerM);
	if (pxPerM !== null && !(pxPerM > 0.5 && pxPerM < 10000)) throw new PlanError('The scale (pixels per metre) is out of range.');
	const wallHeight = input.wallHeight == null ? DEFAULT_WALL_HEIGHT_M : Number(input.wallHeight);
	if (!(wallHeight >= 1.8 && wallHeight <= 8)) throw new PlanError('Wall height must be between 1.8 and 8 metres.');
	return {
		v: PLAN_VERSION,
		name: cleanText(input.name, LIMITS.name) || 'Floor plan',
		width,
		height,
		pxPerM: pxPerM === null ? null : round2(pxPerM),
		scaleSource: ['doors', 'walls', 'dimensions', 'calibrated'].includes(input.scaleSource) ? input.scaleSource : null,
		wallHeight: round2(wallHeight),
		walls: walls.map((w, i) => {
			const s = seg(w || {}, 'Wall', i);
			const t = Number(w.t);
			if (!(t > 0 && t <= side / 4)) throw new PlanError(`Wall ${i + 1} has an invalid thickness.`);
			return { id: id(w.id, 'w', i), ...s, t: round2(t) };
		}),
		openings: openings.map((o, i) => {
			if (o?.type !== 'door' && o?.type !== 'window') throw new PlanError(`Opening ${i + 1} must be a door or a window.`);
			return { id: id(o.id, 'o', i), type: o.type, ...seg(o, 'Opening', i) };
		}),
		labels: labels
			.map((l, i) => {
				if (!inside(l?.x, side) || !inside(l?.y, side)) throw new PlanError(`Room name ${i + 1} has an invalid position.`);
				return { name: cleanText(l.name, LIMITS.label), x: round2(l.x), y: round2(l.y) };
			})
			.filter((l) => l.name),
	};
}

/** Pixels per metre for display and 3D, falling back to a nominal scale when none is known. */
export function effectiveScale(plan) {
	if (plan.pxPerM) return plan.pxPerM;
	// No scale signal at all: assume the drawing spans about 12 m.
	return Math.max(plan.width, plan.height) / 12;
}

/** Dominant wall thickness in pixels (median), used for openings and the room grid. */
export function typicalThickness(plan) {
	const ts = plan.walls.map((w) => w.t).sort((a, b) => a - b);
	return ts.length ? ts[Math.floor(ts.length / 2)] : 4;
}

const KINDS = [
	['bath', /\b(bath|bathroom|wc|toilet|lav|lavatory|powder|shower|ensuite|en-suite)\b/i],
	['kitchen', /\b(kitchen|kit|pantry|kitchenette|galley|scullery|k)\b/i],
	['bedroom', /\b(bed|bedroom|br\d*|master|guest|nursery|bdrm|dormitory)\b|\bbr\s*\d/i],
	['living', /\b(living|lounge|family|lr|dr|dining|den|great|sitting|study|office|library|media|play)\b/i],
	['outdoor', /\b(patio|terrace|deck|balcony|porch|garden|yard|veranda|courtyard|loggia)\b/i],
	['utility', /\b(laundry|utility|mech|mechanical|garage|service|boiler|storage|store|closet|cl|wic|w\.i\.c|cloak|pantry)\b/i],
	['circulation', /\b(hall|hallway|corridor|entry|foyer|vestibule|lobby|landing|stair|stairs|passage|gallery)\b/i],
];

/** What kind of space a room name describes; drives the floor finish in 3D. */
export function roomKind(name) {
	const n = String(name || '').trim();
	if (!n) return 'other';
	for (const [kind, re] of KINDS) if (re.test(n)) return kind;
	return 'other';
}

/**
 * Rooms for the current geometry, largest first: enclosed regions with their
 * name (the label point inside each one), kind and area in square metres.
 */
export function computeRooms(plan) {
	if (!plan.walls.length) return [];
	const t = typicalThickness(plan);
	const ppm = effectiveScale(plan);
	const cell = Math.max(1, Math.round(t / 3));
	const raw = detectRooms(plan.walls, plan.openings, plan.width, plan.height, {
		cell,
		// Smallest room worth reporting: about 0.8 m2 (a closet).
		minArea: ppm * ppm * 0.8,
		defaultThickness: t,
	});
	const used = new Set();
	let unnamed = 0;
	// Largest first, so "Room 1" is the biggest room and lists read in order.
	const bySize = [...raw].sort((a, b) => b.area - a.area);
	return bySize.map((r, i) => {
		const li = plan.labels.findIndex((l, k) => !used.has(k) && pointInPolygon(l.x, l.y, r.polygon));
		if (li >= 0) used.add(li);
		const name = li >= 0 ? plan.labels[li].name : `Room ${++unnamed}`;
		return {
			id: `r${i + 1}`,
			name,
			named: li >= 0,
			kind: roomKind(li >= 0 ? name : ''),
			polygon: r.polygon,
			cx: r.cx,
			cy: r.cy,
			areaPx: r.area,
			areaM2: r.area / (ppm * ppm),
		};
	});
}

/** Name a room, replacing any name it already had. */
export function renameRoom(plan, room, name) {
	const clean = cleanText(name, LIMITS.label);
	plan.labels = plan.labels.filter((l) => !pointInPolygon(l.x, l.y, room.polygon));
	if (clean) plan.labels.push({ name: clean, x: room.cx, y: room.cy });
	return plan;
}

/** Bounding box of the walls in pixels. */
export function wallBounds(plan) {
	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for (const w of plan.walls) {
		const h = w.t / 2;
		minX = Math.min(minX, w.x1 - h, w.x2 - h);
		minY = Math.min(minY, w.y1 - h, w.y2 - h);
		maxX = Math.max(maxX, w.x1 + h, w.x2 + h);
		maxY = Math.max(maxY, w.y1 + h, w.y2 + h);
	}
	if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: plan.width, maxY: plan.height };
	return { minX, minY, maxX, maxY };
}

/**
 * Fold the vision model's reading into the plan: room names placed at the
 * points it gave (0-1000 grid, [y, x] like box_2d), and the scale from the
 * written overall dimensions when they agree with the wall footprint.
 * Returns what changed so the page can say where the scale came from.
 */
export function applySemantics(plan, sem) {
	const out = { names: 0, scaleFromDimensions: false };
	if (!sem || typeof sem !== 'object') return out;
	if (Array.isArray(sem.rooms)) {
		for (const r of sem.rooms.slice(0, LIMITS.labels)) {
			const name = cleanText(r?.name, LIMITS.label);
			const p = Array.isArray(r?.point) ? r.point.map(Number) : null;
			if (!name || !p || p.length !== 2 || !p.every((v) => v >= 0 && v <= 1000)) continue;
			plan.labels.push({ name, x: (p[1] / 1000) * plan.width, y: (p[0] / 1000) * plan.height });
			out.names++;
		}
	}
	const fw = Number(sem.footprint?.width_m);
	const fd = Number(sem.footprint?.depth_m);
	if (fw > 1 && fw < 500 && fd > 1 && fd < 500) {
		const b = wallBounds(plan);
		const sx = (b.maxX - b.minX) / fw;
		const sy = (b.maxY - b.minY) / fd;
		// Both axes must agree within 15%, or the numbers describe something else.
		if (sx > 0 && sy > 0 && Math.abs(sx - sy) / Math.max(sx, sy) <= 0.15) {
			plan.pxPerM = (sx + sy) / 2;
			plan.scaleSource = 'dimensions';
			out.scaleFromDimensions = true;
		}
	}
	return out;
}

/** Labels that fall in no room drift to the nearest room's centre, so a slightly-off point still names something. */
export function snapLabelsToRooms(plan, rooms) {
	const taken = new Set();
	for (const l of plan.labels) {
		const host = rooms.find((r) => pointInPolygon(l.x, l.y, r.polygon));
		if (host) {
			taken.add(host.id);
			continue;
		}
		let best = null;
		for (const r of rooms) {
			if (taken.has(r.id)) continue;
			const d = Math.hypot(r.cx - l.x, r.cy - l.y);
			if (!best || d < best.d) best = { r, d };
		}
		// Only when the room is close: within the room's own rough radius.
		if (best && best.d <= Math.sqrt(best.r.areaPx) * 0.75) {
			l.x = best.r.cx;
			l.y = best.r.cy;
			taken.add(best.r.id);
		}
	}
	return plan;
}

/** The wall nearest a point, within `maxDist` pixels, with the projection onto it. */
export function nearestWall(plan, x, y, maxDist = Infinity) {
	let best = null;
	for (const w of plan.walls) {
		const hit = pointToSegment(x, y, w.x1, w.y1, w.x2, w.y2);
		if (hit.d <= maxDist && (!best || hit.d < best.hit.d)) best = { wall: w, hit };
	}
	return best;
}

/**
 * A door or window of `widthPx` centred where the person clicked on a wall,
 * clamped so it stays inside the wall. Returns null when the wall is too short.
 */
export function openingOnWall(wall, u, type, widthPx) {
	const len = wallLength(wall);
	if (len < widthPx + wall.t) return null;
	const half = widthPx / 2;
	const c = Math.min(Math.max(u * len, half + wall.t / 2), len - half - wall.t / 2);
	const ux = (wall.x2 - wall.x1) / len, uy = (wall.y2 - wall.y1) / len;
	return {
		id: newId('o'),
		type,
		x1: wall.x1 + ux * (c - half),
		y1: wall.y1 + uy * (c - half),
		x2: wall.x1 + ux * (c + half),
		y2: wall.y1 + uy * (c + half),
	};
}

/** Openings that sit on a wall, as [start, end] distances along it, sorted. */
export function openingsOnWall(plan, wall) {
	const len = wallLength(wall);
	if (len < 1e-6) return [];
	const ux = (wall.x2 - wall.x1) / len, uy = (wall.y2 - wall.y1) / len;
	const out = [];
	for (const o of plan.openings) {
		const ol = Math.hypot(o.x2 - o.x1, o.y2 - o.y1);
		if (ol < 1e-6) continue;
		// Parallel to the wall and on its centreline.
		const cross = Math.abs(((o.x2 - o.x1) / ol) * uy - ((o.y2 - o.y1) / ol) * ux);
		if (cross > 0.08) continue;
		const mx = (o.x1 + o.x2) / 2, my = (o.y1 + o.y2) / 2;
		const hit = pointToSegment(mx, my, wall.x1, wall.y1, wall.x2, wall.y2);
		if (hit.d > wall.t / 2 + 2) continue;
		const a = (o.x1 - wall.x1) * ux + (o.y1 - wall.y1) * uy;
		const b = (o.x2 - wall.x1) * ux + (o.y2 - wall.y1) * uy;
		const s = Math.max(0, Math.min(a, b));
		const e = Math.min(len, Math.max(a, b));
		if (e - s > 1) out.push({ opening: o, s, e });
	}
	return out.sort((p, q) => p.s - q.s);
}

/** Total floor area, room count and footprint in metres: the page's headline numbers. */
export function planStats(plan, rooms) {
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	return {
		walls: plan.walls.length,
		doors: plan.openings.filter((o) => o.type === 'door').length,
		windows: plan.openings.filter((o) => o.type === 'window').length,
		rooms: rooms.length,
		areaM2: rooms.reduce((s, r) => s + r.areaM2, 0),
		widthM: (b.maxX - b.minX) / ppm,
		depthM: (b.maxY - b.minY) / ppm,
	};
}
