// Read a G-code file into the lines of plastic it lays down, layer by layer.
//
// Pure and dependency-free, so it runs in a worker (gcode-worker.js) and in the
// tests. It understands what OrcaSlicer writes for the printers on /print:
// G0 to G3 (arcs become short lines), absolute and relative moves, and the
// ;TYPE:, ;LAYER_CHANGE, ;Z:, ;WIDTH: and ;HEIGHT: notes. Moves that lay no
// plastic are left out.

/** What a line is for. The order is the number stored in `kinds`. */
export const LINE_KINDS = Object.freeze(['outer', 'inner', 'infill', 'solid', 'bridge', 'support', 'other']);

const KIND_OF = {
	'Outer wall': 'outer',
	'Inner wall': 'inner',
	'Overhang wall': 'bridge',
	Bridge: 'bridge',
	'Internal Bridge': 'bridge',
	'Sparse infill': 'infill',
	'Internal solid infill': 'solid',
	'Top surface': 'solid',
	'Bottom surface': 'solid',
	'Gap infill': 'solid',
	Support: 'support',
	'Support interface': 'support',
	'Support transition': 'support',
};
const OTHER = LINE_KINDS.indexOf('other');
const OUTER = LINE_KINDS.indexOf('outer');
/** Longest straight piece an arc is drawn with, mm. */
const ARC_STEP_MM = 0.8;

/** Lines behind the walls: nobody sees them except in the layers on top. */
const INSIDE = new Set(['inner', 'infill'].map((k) => LINE_KINDS.indexOf(k)));

/** Part a file in what shows from outside and what the walls hide, each with its own layer ends. */
export function splitInside({ count, lines, kinds, layers }) {
	const hidden = kinds.reduce((n, k) => n + (INSIDE.has(k) ? 1 : 0), 0);
	const part = (n) => ({ lines: new Float32Array(n * 8), kinds: new Uint8Array(n), ends: [], count: 0 });
	const [outside, inside] = [part(count - hidden), part(hidden)];
	let from = 0;
	for (const { end } of layers) {
		for (let i = from; i < end; i += 1) {
			const to = INSIDE.has(kinds[i]) ? inside : outside;
			to.lines.set(lines.subarray(i * 8, i * 8 + 8), to.count * 8);
			to.kinds[to.count] = kinds[i];
			to.count += 1;
		}
		from = end;
		outside.ends.push(outside.count);
		inside.ends.push(inside.count);
	}
	return { outside, inside };
}

const growF = (a) => { const b = new Float32Array(a.length * 2); b.set(a); return b; };
const growB = (a) => { const b = new Uint8Array(a.length * 2); b.set(a); return b; };

/**
 * @param {string} text
 * @returns {{
 *   count: number,
 *   lines: Float32Array,    x1 y1 z1 x2 y2 z2 width height, per line
 *   kinds: Uint8Array,      index into LINE_KINDS, per line
 *   layers: { z: number, end: number }[],   lines before `end` belong to this layer or one below
 *   box: { min: number[], max: number[] } | null,   the model's outer walls, without brim and supports
 * }}
 */
export function readGcode(text) {
	let lines = new Float32Array(8 * 4096);
	let kinds = new Uint8Array(4096);
	let count = 0;
	const layers = [];
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];

	let [x, y, z, e] = [0, 0, 0, 0];
	let absolute = true;
	let eAbsolute = true;
	let kind = OTHER;
	let custom = false;
	let width = 0.45;
	let height = 0.2;

	const add = (x2, y2, z2) => {
		if (count === kinds.length) {
			lines = growF(lines);
			kinds = growB(kinds);
		}
		lines.set([x, y, z, x2, y2, z2, width, height], count * 8);
		kinds[count] = kind;
		count += 1;
		if (kind === OUTER) {
			for (const [i, a, b] of [[0, x, x2], [1, y, y2], [2, z, z2]]) {
				min[i] = Math.min(min[i], a, b);
				max[i] = Math.max(max[i], a, b);
			}
		}
	};

	let at = 0;
	while (at < text.length) {
		let end = text.indexOf('\n', at);
		if (end < 0) end = text.length;
		const first = text.charCodeAt(at);
		if (first === 59 /* ; */) {
			note(text.slice(at + 1, end).trim());
		} else if (first === 71 /* G */ || first === 77 /* M */) {
			command(text.slice(at, end));
		}
		at = end + 1;
	}
	if (layers.length) layers.at(-1).end = count;

	function note(s) {
		if (s.startsWith('TYPE:')) {
			const name = s.slice(5);
			custom = name === 'Custom';
			kind = LINE_KINDS.indexOf(KIND_OF[name] || 'other');
		} else if (s === 'LAYER_CHANGE') {
			if (layers.length) layers.at(-1).end = count;
			layers.push({ z, end: count });
		} else if (s.startsWith('Z:') && layers.length) layers.at(-1).z = Number(s.slice(2)) || layers.at(-1).z;
		else if (s.startsWith('WIDTH:')) width = Number(s.slice(6)) || width;
		else if (s.startsWith('HEIGHT:')) height = Number(s.slice(7)) || height;
	}

	function command(raw) {
		const cut = raw.indexOf(';');
		const words = (cut < 0 ? raw : raw.slice(0, cut)).trim().split(/\s+/);
		const op = words[0];
		if (op === 'G90') absolute = true;
		else if (op === 'G91') absolute = false;
		else if (op === 'M82') eAbsolute = true;
		else if (op === 'M83') eAbsolute = false;
		if (op !== 'G0' && op !== 'G1' && op !== 'G2' && op !== 'G3' && op !== 'G92') return;

		let [nx, ny, nz, ne, i, j] = [null, null, null, null, 0, 0];
		for (let w = 1; w < words.length; w += 1) {
			const value = Number(words[w].slice(1));
			if (!Number.isFinite(value)) continue;
			const letter = words[w][0];
			if (letter === 'X') nx = value;
			else if (letter === 'Y') ny = value;
			else if (letter === 'Z') nz = value;
			else if (letter === 'E') ne = value;
			else if (letter === 'I') i = value;
			else if (letter === 'J') j = value;
		}
		if (op === 'G92') {
			if (nx !== null) x = nx;
			if (ny !== null) y = ny;
			if (nz !== null) z = nz;
			if (ne !== null) e = ne;
			return;
		}
		const tx = nx === null ? x : absolute ? nx : x + nx;
		const ty = ny === null ? y : absolute ? ny : y + ny;
		const tz = nz === null ? z : absolute ? nz : z + nz;
		const pushed = ne === null ? 0 : eAbsolute ? ne - e : ne;
		if (ne !== null) e = eAbsolute ? ne : e + ne;

		// The maker's own start and end code primes the nozzle off to the side.
		const lays = pushed > 0 && !custom && layers.length > 0 && (tx !== x || ty !== y || i !== 0 || j !== 0);
		if (lays && (op === 'G2' || op === 'G3')) arc(tx, ty, tz, i, j, op === 'G2');
		else if (lays) add(tx, ty, tz);
		[x, y, z] = [tx, ty, tz];
	}

	function arc(tx, ty, tz, i, j, clockwise) {
		const [cx, cy, z0] = [x + i, y + j, z];
		const radius = Math.hypot(i, j);
		const from = Math.atan2(y - cy, x - cx);
		let sweep = Math.atan2(ty - cy, tx - cx) - from;
		if (clockwise && sweep >= -1e-6) sweep -= 2 * Math.PI;
		if (!clockwise && sweep <= 1e-6) sweep += 2 * Math.PI;
		const steps = Math.max(1, Math.min(180, Math.ceil(Math.abs(sweep) * Math.max(radius / ARC_STEP_MM, 2))));
		for (let s = 1; s <= steps; s += 1) {
			const t = s / steps;
			const last = s === steps;
			const px = last ? tx : cx + radius * Math.cos(from + sweep * t);
			const py = last ? ty : cy + radius * Math.sin(from + sweep * t);
			const pz = z0 + (tz - z0) * t;
			add(px, py, pz);
			[x, y, z] = [px, py, pz];
		}
	}

	return {
		count,
		lines: lines.slice(0, count * 8),
		kinds: kinds.slice(0, count),
		layers,
		box: Number.isFinite(min[0]) ? { min, max } : null,
	};
}
