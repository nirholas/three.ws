// OpenUSD (text .usda) export for the factory twin: one layer per source file
// and a variant set per layout option, written directly so it works in the
// browser with no worker.
//
//   factory_twin.usda            root layer: sublayers, the "layout" variant set
//   layers/plan_<file>.usda      walls and floors, from the plan file (PPTX, PDF, image)
//   layers/machines_<file>.usda  machines, racks and inventory boxes, from the sheet
//
// Machine positions live in the variant set `layout` on /Factory/Machines,
// never as plain opinions: a plain opinion anywhere in the layer stack is
// stronger than every variant, so it would pin each machine and switching the
// variant would move nothing. The machines layer holds the `current` variant
// (where the sheet put each machine, selected by default, so the layer opens
// on its own); the root layer adds `optimized` (and any further option) with
// the position of every machine, and picks the selection. Switching the
// variant in any USD viewer swaps the whole layout. Y is up, units are
// metres, as in the glTF the rest of the site uses.
//
//   layers/simulation_shift.usda the simulated shift as animation (optional)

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
	out.push('\tdef Xform "Machines" (\n\t\tkind = "group"\n\t\tprepend variantSets = "layout"\n\t\tvariants = {\n\t\t\tstring layout = "current"\n\t\t}\n\t)\n\t{');
	const taken = new Set();
	const names = new Map();
	const positions = [];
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
		positions.push(`\t\t\t\tover ${q(name)}\n\t\t\t\t{\n\t\t\t\t\tdouble3 xformOp:translate = ${v3(m.x, 0, m.z)}\n\t\t\t\t}`);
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
	out.push('\t\tvariantSet "layout" = {\n\t\t\t"current" {');
	out.push(...positions);
	out.push('\t\t\t}\n\t\t}');
	out.push('\t}\n}\n');
	return { text: out.join('\n'), names };
}

// The simulated shift as animation. One time code is one minute of the shift
// and the stage plays at 24 time codes per second, so an 8 hour shift runs in
// 20 seconds in any USD viewer with a timeline.
export const SIM_TIME_CODES_PER_SECOND = 24;
const BUFFER_PART_HEIGHT = 0.12;
const BUFFER_FOOTPRINT = 0.5;

function hslToRgb(h, s, l) {
	const k = (n) => (n + h / 30) % 12;
	const a = s * Math.min(l, 1 - l);
	const c = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
	return [c(0), c(8), c(4)];
}

/**
 * The heat colour the /twin/new page paints a machine with: blue when idle to
 * amber when saturated, red for the bottleneck. Returned as RGB in 0..1.
 */
export function heatColor(busy, bottleneck) {
	if (bottleneck) return hslToRgb(2, 0.8, 0.52);
	return hslToRgb(215 - 175 * Math.min(1, Math.max(0, busy)), 0.65, 0.5);
}

/** The state a machine spent most of a bucket in. */
export function dominantState(s) {
	if (s.busy >= s.blocked && s.busy >= s.starved) return 'busy';
	return s.blocked >= s.starved ? 'blocked' : 'starved';
}

/** A timeSamples dictionary; `depth` is the indent of the attribute that owns it. */
const samples = (pairs, fmt, depth) => {
	const t = '\t'.repeat(depth);
	return `{\n${pairs.map(([tc, v]) => `${t}\t${f(tc)}: ${fmt(v)},`).join('\n')}\n${t}}`;
};

/**
 * The simulation layer: overs on the machines layer that animate each process
 * machine's colour and state through the shift, a buffer stack per station
 * that grows with the parts queued in front of it, and the line's running
 * part count. Buffer stacks are children of the station's first machine, so
 * they follow it when the layout variant moves it.
 *
 * @param {object} sim a simulateShift result (or the same shape from the SimPy worker)
 * @param {object[]} machines the machines of the base layout
 * @param {Map<string, string>} names machine uid to prim name, from machinesLayer
 * @returns {{ text: string, endTimeCode: number, animated: number }}
 */
export function simulationLayer(sim, machines, names) {
	const minute = (t) => t / 60;
	const bucketMin = sim.bucketSeconds / 60;
	const endTimeCode = minute(sim.shiftSeconds);
	const out = [
		header(
			`Simulated ${f(sim.shiftSeconds / 3600)} h shift written by three.ws: one time code per minute, machine heat, buffer levels and parts completed.`,
			`\tstartTimeCode = 0\n\tendTimeCode = ${f(endTimeCode)}\n\ttimeCodesPerSecond = ${SIM_TIME_CODES_PER_SECOND}\n\tframesPerSecond = ${SIM_TIME_CODES_PER_SECOND}\n`,
		),
	];
	out.push('over "Factory"\n{');
	out.push('\tdef Scope "Simulation"\n\t{');
	const bottleneckName = sim.stations.find((s) => s.id === sim.bottleneck)?.name || sim.bottleneck;
	out.push(`\t\tcustom string twin:sim:engine = ${q(sim.engine || 'local')}`);
	out.push(`\t\tcustom double twin:sim:shiftSeconds = ${f(sim.shiftSeconds)}`);
	out.push(`\t\tcustom double twin:sim:bucketSeconds = ${f(sim.bucketSeconds)}`);
	out.push(`\t\tcustom string twin:sim:bottleneck = ${q(bottleneckName)}`);
	out.push(`\t\tcustom int twin:sim:completedTotal = ${Math.round(sim.completed)}`);
	out.push(`\t\tcustom double twin:sim:throughputPerHour = ${f(sim.throughputPerHour)}`);
	out.push(`\t\tcustom double twin:sim:theoreticalPerHour = ${f(sim.theoreticalPerHour)}`);
	const completed = [[0, 0], ...sim.timeline.map((b, i) => [Math.min(endTimeCode, (i + 1) * bucketMin), b.completed])];
	out.push(`\t\tcustom int twin:sim:completed.timeSamples = ${samples(completed, (v) => String(Math.round(v)), 2)}`);
	out.push('\t}');

	out.push('\tover "Machines"\n\t{');
	let animated = 0;
	sim.stations.forEach((st, k) => {
		const group = machines.filter((m) => m.id === st.id && names.has(m.uid));
		if (!group.length) return;
		const bottleneck = st.id === sim.bottleneck;
		const heat = sim.timeline.map((b, i) => [i * bucketMin, b.stations[k]]);
		heat.push([endTimeCode, sim.timeline.at(-1).stations[k]]);
		group.forEach((m, gi) => {
			animated++;
			out.push(`\t\tover ${q(names.get(m.uid))}\n\t\t{`);
			out.push(`\t\t\tcustom string twin:sim:station = ${q(st.name)}`);
			out.push(`\t\t\tcustom bool twin:sim:bottleneck = ${bottleneck ? 'true' : 'false'}`);
			out.push(`\t\t\tcustom double twin:sim:utilization = ${f(st.utilization)}`);
			for (const key of ['busy', 'blocked', 'starved']) {
				out.push(`\t\t\tcustom double twin:sim:${key}.timeSamples = ${samples(heat, (s) => f(s[key]), 3)}`);
			}
			out.push(`\t\t\tcustom token twin:sim:state.timeSamples = ${samples(heat, (s) => q(dominantState(s)), 3)}`);
			out.push('\t\t\tover "body"\n\t\t\t{');
			out.push(`\t\t\t\tcolor3f[] primvars:displayColor.timeSamples = ${samples(heat, (s) => `[${v3(...heatColor(s.busy, bottleneck))}]`, 4)}`);
			out.push('\t\t\t}');
			// The input buffer of a station sits in front of its first machine.
			if (gi === 0 && k > 0 && st.buffer) {
				const levels = [[0, 0], ...sim.timeline.map((b, i) => [Math.min(endTimeCode, (i + 1) * bucketMin), b.buffers?.[k] ?? 0])];
				const height = (n) => Math.max(0.001, n * BUFFER_PART_HEIGHT);
				const z = m.d / 2 + BUFFER_FOOTPRINT / 2 + 0.15;
				const fullHeight = st.buffer * BUFFER_PART_HEIGHT;
				out.push('\t\t\tdef Cube "SimBuffer"\n\t\t\t{');
				out.push('\t\t\t\tdouble size = 1');
				out.push('\t\t\t\tfloat3[] extent = [(-0.5, -0.5, -0.5), (0.5, 0.5, 0.5)]');
				out.push(`\t\t\t\tcolor3f[] primvars:displayColor = [${v3(...COLORS.box)}]`);
				out.push(`\t\t\t\tcustom int twin:sim:bufferCapacity = ${Math.round(st.buffer)}`);
				out.push(`\t\t\t\tcustom double twin:sim:fullHeight = ${f(fullHeight)}`);
				out.push(`\t\t\t\tcustom int twin:sim:bufferLevel.timeSamples = ${samples(levels, (v) => String(Math.round(v)), 4)}`);
				out.push(`\t\t\t\tdouble3 xformOp:translate.timeSamples = ${samples(levels, (v) => v3(0, height(v) / 2, z), 4)}`);
				out.push(`\t\t\t\tfloat3 xformOp:scale.timeSamples = ${samples(levels, (v) => v3(BUFFER_FOOTPRINT, height(v), BUFFER_FOOTPRINT), 4)}`);
				out.push('\t\t\t\tuniform token[] xformOpOrder = ["xformOp:translate", "xformOp:scale"]');
				out.push('\t\t\t}');
			}
			out.push('\t\t}');
		});
	});
	out.push('\t}\n}\n');
	return { text: out.join('\n'), endTimeCode, animated };
}

/**
 * The whole export.
 * @param {{ machines: object[], geom: object }} base layout the layers describe (positions as the sheet had them)
 * @param {{ name: string, machines: object[] }[]} options layout options; the first is `current`
 * @param {{ planFile?: string, sheetFile?: string, wallHeight?: number, select?: string, simulation?: object }} sources
 *   simulation: a simulateShift result; when given, the shift is written as an animated layer
 * @returns {{ files: Record<string, string>, root: string, variants: string[], simulation: null | { file: string, endTimeCode: number, animated: number } }}
 */
export function exportFactoryUsd(base, options, { planFile = '', sheetFile = '', wallHeight = 2.7, select, simulation } = {}) {
	const planPath = `layers/plan_${slug(planFile || 'hall')}.usda`;
	const sheetPath = `layers/machines_${slug(sheetFile || 'machines')}.usda`;
	const simPath = 'layers/simulation_shift.usda';
	const machines = machinesLayer(base.machines, { source: sheetFile });
	const sim = simulation?.ok && simulation.timeline?.length ? simulationLayer(simulation, base.machines, machines.names) : null;
	const variants = [];
	const used = new Set();
	for (const opt of options) {
		let name = primName(opt.name || 'layout', used);
		variants.push({ name, machines: opt.machines });
	}
	// `current` is authored by the machines layer. Every other option places
	// every machine, since a variant only supplies positions while selected;
	// a machine the option does not list keeps its sheet position.
	const lines = [];
	for (const v of variants) {
		lines.push(`\t\t\t\t${q(v.name)} {`);
		if (v.name !== 'current') {
			const at = new Map(v.machines.map((m) => [m.uid, m]));
			for (const b of base.machines) {
				const m = at.get(b.uid) || b;
				lines.push(`\t\t\t\t\tover ${q(machines.names.get(b.uid))}\n\t\t\t\t\t{\n\t\t\t\t\t\tdouble3 xformOp:translate = ${v3(m.x, 0, m.z)}\n\t\t\t\t\t}`);
			}
		}
		lines.push('\t\t\t\t}');
	}
	const chosen = variants.some((v) => v.name === select) ? select : variants.at(-1)?.name || 'current';
	const root = [
		header(
			sim
				? 'Factory twin built by three.ws from office files: one layer per source file, layout options as a variant set, and the simulated shift as animation.'
				: 'Factory twin built by three.ws from office files: one layer per source file, layout options as a variant set.',
			(sim
				? `\tstartTimeCode = 0\n\tendTimeCode = ${f(sim.endTimeCode)}\n\ttimeCodesPerSecond = ${SIM_TIME_CODES_PER_SECOND}\n\tframesPerSecond = ${SIM_TIME_CODES_PER_SECOND}\n`
				: '') +
				`\tdefaultPrim = "Factory"\n\tsubLayers = [\n${sim ? `\t\t@./${simPath}@,\n` : ''}\t\t@./${sheetPath}@,\n\t\t@./${planPath}@\n\t]\n`,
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
		simulation: sim ? { file: simPath, endTimeCode: sim.endTimeCode, animated: sim.animated } : null,
		files: {
			'factory_twin.usda': root,
			[planPath]: planLayer(base.geom, { wallHeight, source: planFile }),
			[sheetPath]: machines.text,
			...(sim ? { [simPath]: sim.text } : {}),
		},
	};
}
