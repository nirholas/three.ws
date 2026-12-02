// OpenUSD (text .usda) export for the factory twin: one layer per source file
// and a variant set per layout option, written directly so it works in the
// browser with no worker.
//
//   factory_twin.usda            root layer: sublayers, the "layout" variant set
//   layers/plan_<file>.usda      walls and floors, from the plan file (PPTX, PDF, image)
//   layers/machines_<file>.usda  machines, racks and inventory boxes, from the sheet
//
// The machines layer authors every machine where the sheet put it. The root
// layer carries the variant set `layout` on /Factory/Machines: `current` leaves
// that alone, `optimized` (and any further option) overrides the translate of
// each machine that moved. Switching the variant in any USD viewer swaps the
// whole layout. Y is up, units are metres, as in the glTF the rest of the site
// uses.

import { extents } from './layout.js';

const f = (n) => (Math.abs(n) < 5e-5 ? '0' : String(Math.round(n * 1e4) / 1e4));
const v3 = (a, b, c) => `(${f(a)}, ${f(b)}, ${f(c)})`;
const q = (s) => JSON.stringify(String(s));

/** A legal USD prim name; `taken` keeps the names unique within one parent. */
export function primName(raw, taken) {
	let base = String(raw).replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_');
	if (!base || /^[0-9]/.test(base)) base = `m_${base}`;
	let name = base;
	for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
	taken.add(name);
	return name;
}

const slug = (s) => String(s || 'source').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'source';

const COLORS = { rack: [0.85, 0.55, 0.2], default: [0.25, 0.5, 0.85], box: [0.72, 0.58, 0.38], wall: [0.78, 0.78, 0.8], floor: [0.55, 0.57, 0.6] };

function cube(indent, name, { x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, ry = 0 }, color, extra = '') {
	const t = '\t'.repeat(indent);
	const ops = ry ? '["xformOp:translate", "xformOp:rotateY", "xformOp:scale"]' : '["xformOp:translate", "xformOp:scale"]';
	return [
		`${t}def Cube ${q(name)}`,
		`${t}{`,
		`${t}\tdouble size = 1`,
		`${t}\tfloat3[] extent = [(-0.5, -0.5, -0.5), (0.5, 0.5, 0.5)]`,
		`${t}\tcolor3f[] primvars:displayColor = [${v3(...color)}]`,
		extra ? `${t}\t${extra}` : null,
		`${t}\tdouble3 xformOp:translate = ${v3(x, y, z)}`,
		ry ? `${t}\tfloat xformOp:rotateY = ${f(ry)}` : null,
		`${t}\tfloat3 xformOp:scale = ${v3(sx, sy, sz)}`,
		`${t}\tuniform token[] xformOpOrder = ${ops}`,
		`${t}}`,
	]
		.filter(Boolean)
		.join('\n');
}

const header = (doc, extra = '') =>
	`#usda 1.0\n(\n\tdoc = ${q(doc)}\n\tmetersPerUnit = 1\n\tupAxis = "Y"\n${extra})\n`;

/** The plan layer: walls as boxes and each room's floor as a mesh. */
export function planLayer(geom, { wallHeight = 2.7, source = '' } = {}) {
	const out = [header(`Walls and floors read from ${source || 'the floor plan'} by three.ws.`)];
	out.push('def Xform "Factory"\n{');
	out.push('\tdef Xform "Building" (\n\t\tkind = "component"\n\t)\n\t{');
	const taken = new Set();
	geom.walls.forEach((w, i) => {
		const dx = w.x2 - w.x1;
		const dz = w.z2 - w.z1;
		const len = Math.hypot(dx, dz);
		if (len < 0.01) return;
		out.push(
			cube(2, primName(`wall_${i + 1}`, taken), {
				x: (w.x1 + w.x2) / 2, y: wallHeight / 2, z: (w.z1 + w.z2) / 2,
				sx: len, sy: wallHeight, sz: Math.max(0.05, w.t),
				ry: (-Math.atan2(dz, dx) * 180) / Math.PI,
			}, COLORS.wall),
		);
	});
	geom.rooms.forEach((r, i) => {
		let pts = r.poly;
		let s = 0;
		for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) s += pts[b][0] * pts[a][1] - pts[a][0] * pts[b][1];
		if (s > 0) pts = [...pts].reverse();
		const xs = pts.map((p) => p[0]);
		const zs = pts.map((p) => p[1]);
		out.push(
			[
				`\t\tdef Mesh ${q(primName(`floor_${r.name || i + 1}`, taken))}`,
				'\t\t{',
				`\t\t\tint[] faceVertexCounts = [${pts.length}]`,
				`\t\t\tint[] faceVertexIndices = [${pts.map((_, k) => k).join(', ')}]`,
				`\t\t\tpoint3f[] points = [${pts.map((p) => v3(p[0], 0.001, p[1])).join(', ')}]`,
				`\t\t\tfloat3[] extent = [${v3(Math.min(...xs), 0.001, Math.min(...zs))}, ${v3(Math.max(...xs), 0.001, Math.max(...zs))}]`,
				`\t\t\tnormal3f[] normals = [${v3(0, 1, 0)}] (\n\t\t\t\tinterpolation = "constant"\n\t\t\t)`,
				`\t\t\tcolor3f[] primvars:displayColor = [${v3(...COLORS.floor)}]`,
				`\t\t\tcustom string twin:room = ${q(r.name)}`,
				'\t\t}',
			].join('\n'),
		);
	});
	out.push('\t}\n}\n');
	return out.join('\n');
}

/** The machines layer: every machine at its sheet position. Returns the text and the prim name of each machine. */
export function machinesLayer(machines, { source = '' } = {}) {
	const out = [header(`Machines, racks and stock read from ${source || 'the machine list'} by three.ws.`)];
	out.push('def Xform "Factory" (\n\tkind = "assembly"\n)\n{');
	out.push('\tdef Xform "Machines" (\n\t\tkind = "group"\n\t)\n\t{');
	const taken = new Set();
	const names = new Map();
	for (const m of machines) {
		const name = primName(m.uid, taken);
		names.set(m.uid, name);
		const ry = (-m.rotation * 1) || 0;
		out.push(`\t\tdef Xform ${q(name)} (\n\t\t\tkind = "component"\n\t\t)\n\t\t{`);
		out.push(`\t\t\tcustom string twin:name = ${q(m.name)}`);
		out.push(`\t\t\tcustom string twin:type = ${q(m.type || (m.rack ? 'rack' : 'machine'))}`);
		out.push(`\t\t\tcustom string twin:id = ${q(m.id)}`);
		if (m.source?.file) out.push(`\t\t\tcustom string twin:sourceFile = ${q(m.source.file)}`);
		if (m.source?.row) out.push(`\t\t\tcustom int twin:sourceRow = ${m.source.row}`);
		if (m.step != null) out.push(`\t\t\tcustom int twin:processStep = ${Math.round(m.step)}`);
		if (m.cycle != null) out.push(`\t\t\tcustom double twin:cycleSeconds = ${f(m.cycle)}`);
		if (m.freq) out.push(`\t\t\tcustom double twin:visitsPerShift = ${f(m.freq)}`);
		out.push(`\t\t\tdouble3 xformOp:translate = ${v3(m.x, 0, m.z)}`);
		out.push(`\t\t\tfloat xformOp:rotateY = ${f(ry)}`);
		out.push('\t\t\tuniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateY"]');
		out.push(cube(3, 'body', { y: m.h / 2, sx: m.w, sy: m.h, sz: m.d }, m.rack ? COLORS.rack : COLORS.default));
		if (m.boxes?.length) {
			out.push('\t\t\tdef Xform "Inventory"\n\t\t\t{');
			m.boxes.forEach((b, i) => out.push(cube(4, `box_${i + 1}`, { x: b.x, y: b.y, z: b.z, sx: b.l, sy: b.h, sz: b.w }, COLORS.box)));
			out.push('\t\t\t}');
		}
		out.push('\t\t}');
	}
	out.push('\t}\n}\n');
	return { text: out.join('\n'), names };
}

/**
 * The whole export.
 * @param {{ machines: object[], geom: object }} base layout the layers describe (positions as the sheet had them)
 * @param {{ name: string, machines: object[] }[]} options layout options; the first is `current`
 * @param {{ planFile?: string, sheetFile?: string, wallHeight?: number, select?: string }} sources
 * @returns {{ files: Record<string, string>, root: string, variants: string[] }}
 */
export function exportFactoryUsd(base, options, { planFile = '', sheetFile = '', wallHeight = 2.7, select } = {}) {
	const planPath = `layers/plan_${slug(planFile || 'hall')}.usda`;
	const sheetPath = `layers/machines_${slug(sheetFile || 'machines')}.usda`;
	const machines = machinesLayer(base.machines, { source: sheetFile });
	const variants = [];
	const used = new Set();
	for (const opt of options) {
		let name = primName(opt.name || 'layout', used);
		variants.push({ name, machines: opt.machines });
	}
	const baseAt = new Map(base.machines.map((m) => [m.uid, m]));
	const lines = [];
	for (const v of variants) {
		const moved = v.machines.filter((m) => {
			const b = baseAt.get(m.uid);
			return b && (Math.abs(b.x - m.x) > 1e-4 || Math.abs(b.z - m.z) > 1e-4);
		});
		lines.push(`\t\t\t\t${q(v.name)} {`);
		for (const m of moved) lines.push(`\t\t\t\t\tover ${q(machines.names.get(m.uid))}\n\t\t\t\t\t{\n\t\t\t\t\t\tdouble3 xformOp:translate = ${v3(m.x, 0, m.z)}\n\t\t\t\t\t}`);
		lines.push('\t\t\t\t}');
	}
	const chosen = variants.some((v) => v.name === select) ? select : variants.at(-1)?.name || 'current';
	const root = [
		header(
			'Factory twin built by three.ws from office files: one layer per source file, layout options as a variant set.',
			`\tdefaultPrim = "Factory"\n\tsubLayers = [\n\t\t@./${sheetPath}@,\n\t\t@./${planPath}@\n\t]\n`,
		),
		'over "Factory"\n{',
		'\tover "Machines" (',
		'\t\tprepend variantSets = "layout"',
		`\t\tvariants = {\n\t\t\tstring layout = ${q(chosen)}\n\t\t}`,
		'\t)\n\t{',
		'\t\tvariantSet "layout" = {',
		...lines,
		'\t\t}',
		'\t}',
		'}',
		'',
	].join('\n');
	return {
		root: 'factory_twin.usda',
		variants: variants.map((v) => v.name),
		files: {
			'factory_twin.usda': root,
			[planPath]: planLayer(base.geom, { wallHeight, source: planFile }),
			[sheetPath]: machines.text,
		},
	};
}
