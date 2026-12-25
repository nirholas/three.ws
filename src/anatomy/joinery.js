// Anatomy joinery: find the parts of a machine that touch nothing, and join
// them up.
//
// A model writing a spec places every part by coordinates, and the common slip
// is a part that hangs in space: a bridge plate above the wheels it carries, a
// bracket short of the frame. The renderer draws exactly what it is given, so
// the machine reads as sparse and unfinished.
//
// joinSpec() runs once, on a spec a model has just written (parseSpecText in
// stream.js). It never runs on a saved machine, a featured design or a spec an
// agent publishes: those render exactly as they were authored. It is a backstop
// for thin output: a machine with 30 or more parts was written to the guide's
// density and is trusted as drawn, gaps included. It only adds
// parts, it never moves or edits one, and it holds back wherever a support
// could say something false about the machine: both parts must be still, the
// gap small, and the part it grows from either structural (a frame, plate,
// casing) or the loose part's own parent in the spec.
//
// specNotes() reports the same gaps in words, so an agent publishing its own
// spec can fix them itself.
//
// Pure arithmetic on a normalized spec, no three.js, so it runs in the API
// server and in the browser alike.

import { LIMITS } from './spec.js';

const DEG = Math.PI / 180;

// All distances are fractions of the machine's bounding-box diagonal.
const TOUCH = 0.004; // closer than this reads as touching
const MAX_GAP = 0.1; // farther apart than this was probably meant
const SUPPORT_RADIUS = 0.006;
const MAX_SUPPORTS = 8;
const JOIN_BELOW = 30; // parts; the floor the guide sets for a full machine
const MAX_INSTANCES = 600; // enough to judge a machine; bounds the pair search

// Parts other parts are mounted on, by the names writers give them.
const STRUCTURE_RE = /\b(base|bed|block|body|bracket|bridge|bulkhead|case|casing|chassis|cock|cover|crankcase|deck|envelope|flange|frames?|head|housing|manifold|mount|nacelle|pedestal|pillar|plate|platform|rail|shell|sump|tower|wall)\b/i;
// Things that are rightly apart from the machine around them.
const FREE_RE = /\b(ball|booster|bullet|cartridge|cloud|crystal|dust|ground|hook|load|particles?|payload|projectile|rocket|satellites?|ship|target|tyres?|tires?|vehicle|wafer|wheels?)\b/i;

/** Fewer authored parts than this, with few repeats, reads as sparse. */
export const SPARSE_PARTS = 25;
export const SPARSE_INSTANCES = 60;

// ------------------------------------------------------------------ transforms
// A transform is { m: 3x3 row-major, t: [x, y, z] }.

const IDENTITY = Object.freeze({ m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });

const mul3 = (a, b) => {
	const out = new Array(9);
	for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
	return out;
};
const apply3 = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const compose = (a, b) => ({ m: mul3(a.m, b.m), t: add(apply3(a.m, b.t), a.t) });

function rotation(axis, degrees) {
	const c = Math.cos(degrees * DEG);
	const s = Math.sin(degrees * DEG);
	if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
	if (axis === 'z') return [c, -s, 0, s, c, 0, 0, 0, 1];
	return [c, 0, s, 0, 1, 0, -s, 0, c];
}

function inverse3(m) {
	const [a, b, c, d, e, f, g, h, i] = m;
	const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
	if (Math.abs(det) < 1e-9) return null;
	return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det);
}

// The same order the viewer uses: repeat group, then position, Euler XYZ, scale.
function pivotOf(part) {
	const [rx, ry, rz] = part.rotation;
	const r = mul3(mul3(rotation('x', rx), rotation('y', ry)), rotation('z', rz));
	const s = part.scale;
	return { m: r.map((v, i) => v * s[i % 3]), t: part.position };
}

function repeatOf(rep, k) {
	if (!rep || !k) return IDENTITY;
	if (rep.mode === 'linear') return { m: IDENTITY.m, t: rep.offset.map((o) => o * k) };
	const step = rep.angle >= 360 ? rep.angle / rep.count : rep.angle / (rep.count - 1);
	return { m: rotation(rep.axis, step * k), t: [0, 0, 0] };
}

// ---------------------------------------------------------------------- bounds

/** A shape's bounding box in its own space, as { min, max }. */
export function shapeBounds(shape) {
	const along = (radius, from, to = -from) => {
		const lo = Math.min(from, to);
		const hi = Math.max(from, to);
		if (shape.axis === 'x') return { min: [lo, -radius, -radius], max: [hi, radius, radius] };
		if (shape.axis === 'z') return { min: [-radius, -radius, lo], max: [radius, radius, hi] };
		return { min: [-radius, lo, -radius], max: [radius, hi, radius] };
	};
	switch (shape.type) {
		case 'box':
			return { min: shape.size.map((s) => -s / 2), max: shape.size.map((s) => s / 2) };
		case 'cylinder':
			return along(Math.max(shape.radiusTop, shape.radiusBottom), -shape.length / 2);
		case 'tube':
			return along(shape.outerRadius, -shape.length / 2);
		case 'cone':
			return along(shape.radius, -shape.length / 2);
		case 'capsule':
			return along(shape.radius, -Math.max(shape.length / 2, shape.radius));
		case 'sphere':
			return along(shape.radius, shape.hemisphere ? 0 : -shape.radius, shape.radius);
		case 'torus':
			return along(shape.radius + shape.tube, -shape.tube);
		case 'gear':
			return along(shape.radius, -shape.thickness / 2);
		case 'rotor':
			return along(shape.radius, -Math.max(shape.hubLength, shape.chord * 1.1) / 2);
		case 'spring':
			return along(shape.radius + shape.wire, -shape.length / 2 - shape.wire);
		case 'lathe': {
			const at = shape.profile.map((p) => p[1]);
			return along(Math.max(...shape.profile.map((p) => p[0])), Math.min(...at), Math.max(...at));
		}
		case 'extrude': {
			const u = shape.points.map((p) => p[0]);
			const v = shape.points.map((p) => p[1]);
			const d = shape.depth / 2;
			const [u0, u1, v0, v1] = [Math.min(...u), Math.max(...u), Math.min(...v), Math.max(...v)];
			// The viewer turns the outline: (u, v, d) on z, (u, d, -v) on y, (d, v, -u) on x.
			if (shape.axis === 'y') return { min: [u0, -d, -v1], max: [u1, d, -v0] };
			if (shape.axis === 'x') return { min: [-d, v0, -u1], max: [d, v1, -u0] };
			return { min: [u0, v0, -d], max: [u1, v1, d] };
		}
		case 'pipe': {
			const r = shape.radius;
			const col = (i) => shape.path.map((p) => p[i]);
			return { min: [0, 1, 2].map((i) => Math.min(...col(i)) - r), max: [0, 1, 2].map((i) => Math.max(...col(i)) + r) };
		}
		default:
			return { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] };
	}
}

function worldBounds(box, world) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let c = 0; c < 8; c++) {
		const p = add(apply3(world.m, [c & 1 ? box.max[0] : box.min[0], c & 2 ? box.max[1] : box.min[1], c & 4 ? box.max[2] : box.min[2]]), world.t);
		for (let i = 0; i < 3; i++) {
			min[i] = Math.min(min[i], p[i]);
			max[i] = Math.max(max[i], p[i]);
		}
	}
	return { min, max };
}

function gapBetween(a, b) {
	let sum = 0;
	for (let i = 0; i < 3; i++) {
		const d = Math.max(a.min[i] - b.max[i], b.min[i] - a.max[i]);
		if (d > 0) sum += d * d;
	}
	return Math.sqrt(sum);
}

function touching(a, b, slack) {
	for (let i = 0; i < 3; i++) if (a.min[i] - b.max[i] > slack || b.min[i] - a.max[i] > slack) return false;
	return true;
}

// ------------------------------------------------------------------- clusters

/** Every placed copy of every part, at rest: { part, world, box, moving, repeated }. */
function placeParts(spec) {
	const childrenOf = new Map();
	for (const p of spec.parts) {
		if (!childrenOf.has(p.parent)) childrenOf.set(p.parent, []);
		childrenOf.get(p.parent).push(p);
	}
	// A part some tour step moves is a vehicle or an arm, not loose.
	const posed = new Set(spec.steps.flatMap((s) => Object.keys(s.moves || {})));
	const placed = [];
	const visit = (part, parentWorld, moving, repeated) => {
		const pivot = pivotOf(part);
		const box = shapeBounds(part.shape);
		const moves = moving || part.motion.length > 0 || posed.has(part.id);
		const count = part.repeat?.count || 1;
		for (let k = 0; k < count; k++) {
			if (placed.length >= MAX_INSTANCES) return;
			const world = compose(compose(parentWorld, repeatOf(part.repeat, k)), pivot);
			placed.push({ part, world, box: worldBounds(box, world), moving: moves, repeated: repeated || count > 1 });
			for (const child of childrenOf.get(part.id) || []) visit(child, world, moves, repeated || count > 1);
		}
	};
	for (const p of childrenOf.get(null) || []) visit(p, IDENTITY, false, false);
	return placed;
}

function survey(spec) {
	const placed = placeParts(spec);
	const min = [0, 1, 2].map((i) => Math.min(...placed.map((p) => p.box.min[i])));
	const max = [0, 1, 2].map((i) => Math.max(...placed.map((p) => p.box.max[i])));
	const size = Math.hypot(...sub(max, min)) || 1;
	const root = placed.map((_, i) => i);
	const find = (i) => {
		while (root[i] !== i) i = root[i] = root[root[i]];
		return i;
	};
	for (let i = 0; i < placed.length; i++) for (let j = 0; j < i; j++) if (touching(placed[i].box, placed[j].box, size * TOUCH)) root[find(i)] = find(j);
	const byRoot = new Map();
	placed.forEach((p, i) => {
		const r = find(i);
		if (!byRoot.has(r)) byRoot.set(r, []);
		byRoot.get(r).push(p);
	});
	const clusters = [...byRoot.values()].sort((a, b) => b.length - a.length);
	return { size, clusters };
}

// ------------------------------------------------------------------- supports

const round = (v) => Math.round(v * 1e4) / 1e4;
const clip = (s, max) => (s.length > max ? s.slice(0, max).trimEnd() : s);

function newId(base, used) {
	let id = base;
	for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
	used.add(id);
	return id;
}

// A copy of a repeated part is one of a pattern, so a lone support would
// single it out; a moving part has nothing to be held by.
const isStill = (p) => !p.moving && !p.repeated && p.part.style !== 'ghost';
const isLoose = (p) => isStill(p) && !FREE_RE.test(p.part.name);
const canCarry = (a, b) => isStill(a) && !FREE_RE.test(a.part.name) && (b.part.parent === a.part.id || STRUCTURE_RE.test(a.part.name));

/** The closest pair a support may join, or null. */
function nearestMount(cluster, body) {
	let best = null;
	for (const b of cluster) {
		if (!isLoose(b)) continue;
		for (const a of body) {
			if (!canCarry(a, b)) continue;
			const gap = gapBetween(a.box, b.box);
			if (!best || gap < best.gap) best = { a, b, gap };
		}
	}
	return best;
}

function supportBetween({ a, b }, size, used) {
	const inverse = inverse3(a.world.m);
	if (!inverse) return null;
	// Meet in the middle of the overlap on axes the two share, and at the
	// facing sides on axes they do not, then run a little way into each so the
	// ends are buried in the parts.
	const from = [0, 0, 0];
	const to = [0, 0, 0];
	for (let i = 0; i < 3; i++) {
		const lo = Math.max(a.box.min[i], b.box.min[i]);
		const hi = Math.min(a.box.max[i], b.box.max[i]);
		if (lo <= hi) {
			from[i] = to[i] = (lo + hi) / 2;
			continue;
		}
		const sign = b.box.min[i] > a.box.max[i] ? 1 : -1;
		const bury = (box) => Math.min(size * 0.02, (box.max[i] - box.min[i]) / 2);
		from[i] = (sign > 0 ? a.box.max[i] : a.box.min[i]) - sign * bury(a.box);
		to[i] = (sign > 0 ? b.box.min[i] : b.box.max[i]) + sign * bury(b.box);
	}
	const local = (p) => apply3(inverse, sub(p, a.world.t)).map(round);
	// The support belongs to the part it grows from: it hides, explodes and is
	// focused with it. Its text says where it came from, because the writer
	// did not draw it.
	return {
		id: newId(`${a.part.id.slice(0, LIMITS.id - 12)}-support`, used),
		name: 'Support',
		description: clip(`Joins the ${b.part.name} to the ${a.part.name}. three.ws added it where the drawing left a gap.`, LIMITS.description),
		group: a.part.group,
		parent: a.part.id,
		shape: { type: 'pipe', path: [local(from), local(to)], radius: round(size * SUPPORT_RADIUS), closed: false },
		position: [0, 0, 0],
		rotation: [0, 0, 0],
		scale: [1, 1, 1],
		color: a.part.color,
		style: 'solid',
		glow: 0,
		repeat: null,
		motion: [],
		explode: null,
		label: false,
	};
}

/**
 * Join up a machine a model has just written. Returns { spec, added }: the
 * same spec object when nothing needed joining, otherwise a copy with the
 * supports appended to its parts. `added` lists the new parts.
 */
export function joinSpec(spec) {
	if (spec.parts.length < 2 || spec.parts.length >= JOIN_BELOW) return { spec, added: [] };
	const used = new Set([...spec.parts, ...spec.effects, ...spec.flows].map((x) => x.id));
	const { size, clusters } = survey(spec);
	const [main, ...loose] = clusters;
	const body = [...main];
	const added = [];
	for (const cluster of loose) {
		if (added.length >= MAX_SUPPORTS) break;
		const mount = nearestMount(cluster, body);
		if (!mount || mount.gap > size * MAX_GAP) continue;
		const support = supportBetween(mount, size, used);
		if (!support) continue;
		added.push(support);
		body.push(...cluster);
	}
	return added.length ? { spec: { ...spec, parts: [...spec.parts, ...added] }, added } : { spec, added };
}

/**
 * What would make this machine read as denser, in words an agent can act on.
 * Advice only: a spec with notes is still valid and still renders.
 */
export function specNotes(spec) {
	const notes = [];
	const instances = spec.parts.reduce((n, p) => n + (p.repeat?.count || 1), 0);
	if (spec.parts.length < SPARSE_PARTS && instances < SPARSE_INSTANCES) {
		notes.push(`only ${spec.parts.length} parts, which reads as sparse; add the bearings, seals, fasteners, housings and pipework that belong to it (aim for 40 or more)`);
	}
	const loose = [...new Set(survey(spec).clusters.slice(1).map((c) => c.find(isLoose)?.part.id).filter(Boolean))];
	if (loose.length) {
		notes.push(`touching nothing else: ${loose.slice(0, 8).join(', ')}${loose.length > 8 ? ` and ${loose.length - 8} more` : ''}; move into contact, or add the bracket, shaft or pipe that joins them`);
	}
	return notes;
}
