// OpenUSD (.usda text) export of a configured home: the shell with real door
// and window openings, a floor per room, and one variant set per option group
// so any USD viewer (the /usd page included) can switch the buyer's choices.
//
//   /Home                       kind = assembly, the price and options version as custom data
//   /Home/Shell/Walls           wall pieces cut around every opening
//   /Home/Shell/Floors          one mesh per room
//
// A single-choice group is one variant set named after the group. A
// multi-choice group becomes one on/off variant set per option. A variant
// carries its price, and the geometry it changes: a ceiling height moves the
// wall pieces above each opening (written as overrides, since a plain opinion
// would be stronger than every variant), a floor or wall material overrides the
// display colour of the surfaces it targets. Options that only swap furniture or
// a facade in the 3D page carry their effect as custom data. Y is up and units
// are metres, the same frame the rest of the site uses.

import { effectiveScale, openingsOnWall, wallBounds, DOOR_HEIGHT_M, SILL_HEIGHT_M, DEFAULT_WALL_HEIGHT_M } from '../floorplan/plan.js';
import { priceSelection, selectedIds } from './rules.js';

const f = (n) => (Math.abs(n) < 5e-5 ? '0' : String(Math.round(n * 1e4) / 1e4));
const v3 = (a, b, c) => `(${f(a)}, ${f(b)}, ${f(c)})`;
const q = (s) => JSON.stringify(String(s));
const WOOD_KINDS = new Set(['living', 'bedroom', 'circulation', 'other']);
const WALL_COLOR = [0.93, 0.92, 0.9];
const FLOOR_COLOR = { living: '#b98a5e', bedroom: '#c49a6c', circulation: '#a87d55', other: '#bc946a', kitchen: '#e7e2d8', bath: '#dfe8ec', utility: '#cfcac2', outdoor: '#9a9690' };

function usdName(raw, taken) {
	let base = String(raw).replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_');
	if (!base || /^[0-9]/.test(base)) base = `n_${base}`;
	let name = base;
	for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
	taken.add(name);
	return name;
}

function rgb(hex) {
	const n = parseInt(hex.slice(1), 16);
	return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Wall pieces in world metres for a given wall height: full-height runs between
 * openings, a lintel over each door, and a sill and a head around each window.
 */
function wallPieces(plan, H) {
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
	const X = (px) => (px - cx) / ppm, Z = (py) => (py - cy) / ppm;
	const out = [];
	plan.walls.forEach((w, wi) => {
		const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
		if (len < 1) return;
		const ux = (w.x2 - w.x1) / len, uy = (w.y2 - w.y1) / len;
		const t = Math.max(0.05, w.t / ppm);
		const ry = (-Math.atan2(uy, ux) * 180) / Math.PI;
		const piece = (key, s, e, y0, y1) => {
			if (e - s < 1 || y1 - y0 < 0.01) return;
			const mid = (s + e) / 2;
			out.push({ key: `wall_${wi + 1}_${key}`, x: X(w.x1 + ux * mid), y: (y0 + y1) / 2, z: Z(w.y1 + uy * mid), sx: (e - s) / ppm, sy: y1 - y0, sz: t, ry });
		};
		let cursor = 0;
		openingsOnWall(plan, w).forEach(({ opening, s, e }, oi) => {
			piece(`run${oi}`, cursor, s, 0, H);
			if (opening.type === 'window') {
				piece(`sill${oi}`, s, e, 0, SILL_HEIGHT_M);
				piece(`head${oi}`, s, e, DOOR_HEIGHT_M, H);
			} else piece(`head${oi}`, s, e, DOOR_HEIGHT_M, H);
			cursor = Math.max(cursor, e);
		});
		piece('tail', cursor, len, 0, H);
	});
	return out;
}

function cube(t, name, p, color) {
	return [
		`${t}def Cube ${q(name)}`,
		`${t}{`,
		`${t}\tdouble size = 1`,
		`${t}\tfloat3[] extent = [(-0.5, -0.5, -0.5), (0.5, 0.5, 0.5)]`,
		color ? `${t}\tcolor3f[] primvars:displayColor = [${v3(...color)}]` : null,
		`${t}\tdouble3 xformOp:translate = ${v3(p.x, p.y, p.z)}`,
		`${t}\tfloat xformOp:rotateY = ${f(p.ry)}`,
		`${t}\tfloat3 xformOp:scale = ${v3(p.sx, p.sy, p.sz)}`,
		`${t}\tuniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateY", "xformOp:scale"]`,
		`${t}}`,
	]
		.filter(Boolean)
		.join('\n');
}

function floorSurface(room) {
	let pts = room.polygon;
	let area = 0;
	for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) area += pts[b][0] * pts[a][1] - pts[a][0] * pts[b][1];
	if (area > 0) pts = [...pts].reverse();
	return pts;
}

/** Does a material effect target this room's floor? Same rule as the 3D page. */
function hitsFloor(sub, kind) {
	return sub === kind || sub === 'all' || (sub === 'living' && WOOD_KINDS.has(kind));
}

/**
 * @param {{ options:object, plan:object, rooms:object[], selection:object, name?:string }} input
 *   `rooms` are the rooms computeRooms() returned for `plan`, in pixel space.
 * @returns {string} the .usda text
 */
export function exportHomeUsd({ options, plan, rooms, selection, name = 'Home' }) {
	const H0 = plan.wallHeight || DEFAULT_WALL_HEIGHT_M;
	const ppm = effectiveScale(plan);
	const b = wallBounds(plan);
	const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
	const taken = new Set();
	const base = wallPieces(plan, H0).map((p) => ({ ...p, name: usdName(p.key, taken) }));
	const floorTaken = new Set();
	const floors = rooms
		.filter((r) => r.polygon.length >= 3)
		.map((r) => ({ name: usdName(`floor_${r.name || r.id}`, floorTaken), kind: r.kind, label: r.name, pts: floorSurface({ polygon: r.polygon.map(([x, y]) => [(x - cx) / ppm, (y - cy) / ppm]) }) }));

	const quote = priceSelection(options, selection);
	const chosen = selectedIds(options, selection);

	const single = options.groups.filter((g) => g.select === 'one' && g.required !== false);
	const heightGroup = single.find((g) => g.options.some((o) => o.effect?.type === 'ceiling_height'));
	const wallColorGroup = single.find((g) => g.options.some((o) => o.effect?.type === 'material' && o.effect.target.split(':')[0] === 'walls'));
	const floorControl = (fl) => single.some((g) => g.options.some((o) => o.effect?.type === 'material' && o.effect.target.split(':')[0] === 'floors' && hitsFloor(o.effect.target.split(':')[1] || 'all', fl.kind)));

	// Every opinion that a variant must be able to change is authored only inside variants: a plain opinion in the
	// layer is stronger than every variant and would pin the value.
	const wallDefs = (tab, H) => {
		const lines = [`${tab}def Xform "Shell"`, `${tab}{`, `${tab}\tdef Xform "Walls"`, `${tab}\t{`];
		for (const p of wallPieces(plan, H)) lines.push(cube(`${tab}\t\t`, base.find((x) => x.key === p.key).name, p, wallColorGroup ? null : WALL_COLOR));
		lines.push(`${tab}\t}`, `${tab}}`);
		return lines.join('\n');
	};

	const variantBody = (option, group) => {
		const tab = '\t\t\t\t';
		const lines = [`${tab}custom string home:option = ${q(option.id)}`, `${tab}custom string home:label = ${q(option.label)}`, `${tab}custom int home:priceCents = ${Math.round(option.price * 100)}`];
		const e = option.effect;
		if (group === heightGroup) {
			const H = e?.type === 'ceiling_height' ? e.metres : H0;
			lines.push(`${tab}custom double home:wallHeight = ${f(H)}`, wallDefs(tab, H));
		}
		if (!e) return lines;
		if (e.type === 'material') {
			const [surface, sub] = e.target.split(':');
			const c = rgb(e.color);
			const paint = (cls, names) => `${tab}over "Shell"\n${tab}{\n${tab}\tover "${cls}"\n${tab}\t{\n${names.map((n) => `${tab}\t\tover ${q(n)}\n${tab}\t\t{\n${tab}\t\t\tcolor3f[] primvars:displayColor = [${v3(...c)}]\n${tab}\t\t}`).join('\n')}\n${tab}\t}\n${tab}}`;
			if (surface === 'floors') {
				const hit = floors.filter((fl) => hitsFloor(sub || 'all', fl.kind));
				if (hit.length) lines.push(paint('Floors', hit.map((fl) => fl.name)));
			} else if (surface === 'walls') lines.push(paint('Walls', base.map((p) => p.name)));
			else lines.push(`${tab}custom string home:material = ${q(`${e.target} ${e.color}`)}`);
		} else if (e.type === 'roof') lines.push(`${tab}custom string home:roof = ${q(`${e.style} ${e.pitch}`)}`);
		else if (e.type === 'facade') lines.push(`${tab}custom string home:facade = ${q(e.style)}`);
		else if (e.type === 'flag') lines.push(`${tab}custom string home:flag = ${q(e.name)}`);
		return lines;
	};

	const sets = [];
	const picks = [];
	const setNames = new Set();
	for (const g of options.groups) {
		if (g.select === 'many') {
			for (const o of g.options) {
				const setName = usdName(`${g.id}_${o.id}`, setNames);
				const on = chosen.has(o.id);
				picks.push(`string ${setName} = ${q(on ? 'on' : 'off')}`);
				sets.push({ setName, variants: [{ name: 'off', body: [`\t\t\t\tcustom int home:priceCents = 0`] }, { name: 'on', body: variantBody(o, g) }] });
			}
			continue;
		}
		const setName = usdName(g.id, setNames);
		const vTaken = new Set();
		const variants = g.options.map((o) => ({ id: o.id, name: usdName(o.id, vTaken), body: variantBody(o, g) }));
		const current = variants.find((v) => chosen.has(v.id)) || variants[0];
		picks.push(`string ${setName} = ${q(current.name)}`);
		sets.push({ setName, variants });
	}

	const out = [];
	out.push('#usda 1.0');
	out.push(`(\n\tdefaultPrim = "Home"\n\tdoc = ${q(`${name}, configured on three.ws. Pricing options version ${options.version}.`)}\n\tmetersPerUnit = 1\n\tupAxis = "Y"\n)\n`);
	out.push(
		`def Xform "Home" (\n\tkind = "assembly"\n\tvariants = {\n${picks.map((p) => `\t\t${p}`).join('\n')}\n\t}\n\tprepend variantSets = [${sets.map((s) => q(s.setName)).join(', ')}]\n)\n{`,
	);
	out.push(`\tcustom string home:name = ${q(name)}`);
	out.push(`\tcustom string home:optionsVersion = ${q(options.version)}`);
	out.push(`\tcustom string home:currency = ${q(quote.currency)}`);
	out.push(`\tcustom int home:totalCents = ${Math.round(quote.total * 100)}`);
	for (const s of sets) {
		out.push(`\tvariantSet ${q(s.setName)} = {`);
		for (const v of s.variants) out.push(`\t\t${q(v.name)} {\n${v.body.join('\n')}\n\t\t}`);
		out.push('\t}');
	}
	out.push('\tdef Xform "Shell"\n\t{');
	if (!heightGroup) {
		out.push('\t\tdef Xform "Walls"\n\t\t{');
		for (const p of base) out.push(cube('\t\t\t', p.name, p, wallColorGroup ? null : WALL_COLOR));
		out.push('\t\t}');
	}
	out.push('\t\tdef Xform "Floors"\n\t\t{');
	for (const fl of floors) {
		const xs = fl.pts.map((p) => p[0]), zs = fl.pts.map((p) => p[1]);
		const c = rgb(FLOOR_COLOR[fl.kind] || FLOOR_COLOR.other);
		out.push(
			[
				`\t\t\tdef Mesh ${q(fl.name)}`,
				'\t\t\t{',
				`\t\t\t\tint[] faceVertexCounts = [${fl.pts.length}]`,
				`\t\t\t\tint[] faceVertexIndices = [${fl.pts.map((_, k) => k).join(', ')}]`,
				`\t\t\t\tpoint3f[] points = [${fl.pts.map((p) => v3(p[0], 0.001, p[1])).join(', ')}]`,
				`\t\t\t\tfloat3[] extent = [${v3(Math.min(...xs), 0.001, Math.min(...zs))}, ${v3(Math.max(...xs), 0.001, Math.max(...zs))}]`,
				`\t\t\t\tnormal3f[] normals = [${v3(0, 1, 0)}] (\n\t\t\t\t\tinterpolation = "constant"\n\t\t\t\t)`,
				floorControl(fl) ? null : `\t\t\t\tcolor3f[] primvars:displayColor = [${v3(...c)}]`,
				`\t\t\t\tcustom string home:room = ${q(fl.label)}`,
				'\t\t\t}',
			].filter(Boolean).join('\n'),
		);
	}
	out.push('\t\t}\n\t}\n}\n');
	return out.join('\n');
}
