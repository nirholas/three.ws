// Office files to factory twin: the mapper, the diff, the optimizer objective,
// the shift simulation against a hand calculation, the USD export and the whole
// pipeline on the committed fixtures (a real PPTX plan and a real XLSX list).

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as napi from '@napi-rs/canvas';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { vectorizePlan } from '../src/floorplan/vectorize.js';
import { applyChanges, describeChange, diffItems } from '../src/twin/diff.js';
import { guessMapping, guessUnits, normalizeRows, recallMapping, rememberMapping, shapeKey } from '../src/twin/mapper.js';
import { classifyFile, extractPptxImages } from '../src/twin/office.js';
import { assignmentCost, buildProblem, isFeasible, optimizeLayout, solveLocal, travelCost } from '../src/twin/optimize.js';
import { buildLayout, planFromVectorized } from '../src/twin/pipeline.js';
import { parseCsv, readSheets } from '../src/twin/sheet.js';
import { capacityPerHour, simulateShift, stationsFromItems } from '../src/twin/simulate.js';
import { dominantState, exportFactoryUsd, heatColor } from '../src/twin/usd.js';

const FX = new URL('./fixtures/twin/', import.meta.url).pathname;

async function fixtureSheet(file = 'machine-shop.xlsx') {
	const [sheet] = await readSheets(fs.readFileSync(FX + file), file, { ExcelJS });
	const { mapping } = guessMapping(sheet.headers, sheet.rows);
	return { sheet, mapping, ...normalizeRows(sheet.headers, sheet.rows, mapping, undefined, { file }) };
}

async function fixturePlan() {
	const { images } = extractPptxImages(fs.readFileSync(FX + 'machine-shop-plan.pptx'));
	const img = await napi.loadImage(Buffer.from(images[0].bytes));
	const canvas = napi.createCanvas(img.width, img.height);
	const g = canvas.getContext('2d');
	g.drawImage(img, 0, 0);
	return planFromVectorized(vectorizePlan(g.getImageData(0, 0, img.width, img.height).data, img.width, img.height), { name: 'Machine shop' });
}

describe('classifyFile', () => {
	it('tells the dropped files apart', () => {
		expect(classifyFile('a.XLSX')).toBe('sheet');
		expect(classifyFile('a.csv')).toBe('sheet');
		expect(classifyFile('plan.pptx')).toBe('pptx');
		expect(classifyFile('brief.pdf')).toBe('pdf');
		expect(classifyFile('x', 'application/pdf')).toBe('pdf');
		expect(classifyFile('plan.png')).toBe('image');
		expect(classifyFile('notes.docx')).toBe('unknown');
	});
});

describe('column mapper', () => {
	it('guesses the columns of the real fixture and reads every row', async () => {
		const { sheet, mapping, items, issues } = await fixtureSheet();
		expect(sheet.headers).toContain('Visits per shift');
		expect(sheet.headers[mapping.x]).toBe('X (m)');
		expect(sheet.headers[mapping.cycle]).toBe('Cycle time (s)');
		expect(sheet.headers[mapping.box]).toBe('Box size (m)');
		expect(items).toHaveLength(10);
		expect(issues).toEqual([]);
		const mill = items.find((i) => i.name === 'CNC mill');
		expect(mill).toMatchObject({ quantity: 2, cycle: 120, operators: 2 });
		expect(items.filter((i) => i.rack).map((i) => i.name)).toEqual(['Raw stock rack', 'WIP rack', 'Finished goods rack']);
	});

	it('reads millimetre columns and a combined footprint column', () => {
		const headers = ['Asset', 'Description', 'Position X (mm)', 'Position Y (mm)', 'Size'];
		const rows = [
			['P1', 'Press', 3000, 2000, '2400 x 1200'],
			['P2', 'Lathe', 6000, 2000, '1800 x 900'],
		];
		const { mapping } = guessMapping(headers, rows);
		const units = guessUnits(headers, mapping, rows);
		const { items } = normalizeRows(headers, rows, mapping, units);
		expect(items[0]).toMatchObject({ x: 3, y: 2, w: 2.4, d: 1.2 });
		expect(items[1]).toMatchObject({ x: 6, w: 1.8, d: 0.9 });
	});

	it('flags rows it cannot use instead of dropping them silently', () => {
		const headers = ['ID', 'Machine', 'Width (m)', 'Depth (m)'];
		const { mapping } = guessMapping(headers, [['A', 'Saw', 1, 1]]);
		const { items, issues } = normalizeRows(headers, [['A', 'Saw', 1, 1], ['', '', '', ''], ['B', 'Mill', 'wide', 1]], mapping, undefined);
		expect(items.map((i) => i.id)).toContain('A');
		expect(issues.length).toBeGreaterThan(0);
	});

	it('remembers a corrected mapping per file shape and ignores one that no longer fits', () => {
		const store = new Map();
		const kv = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
		const headers = ['Code', 'Thing', 'Easting', 'Northing'];
		const mapping = { id: 0, name: 1, x: 2, y: 3 };
		expect(recallMapping(kv, headers)).toBeNull();
		expect(rememberMapping(kv, headers, mapping, { dims: 'm', pos: 'm' })).toBe(true);
		expect(recallMapping(kv, headers).mapping).toEqual(mapping);
		expect(shapeKey(headers)).toBe(shapeKey(['code', 'THING', 'easting ', 'northing']));
		expect(recallMapping(kv, headers.slice(0, 3))).toBeNull();
		expect(rememberMapping({ setItem() { throw new Error('quota'); } }, headers, mapping, {})).toBe(false);
	});
});

describe('sheet reading', () => {
	it('reads CSV with quotes, embedded commas and newlines', () => {
		const rows = parseCsv('a,b\n"x, y","line\nbreak"\n3,4\n');
		expect(rows).toEqual([['a', 'b'], ['x, y', 'line\nbreak'], [3, 4]]);
	});

	it('reads every sheet of the XLSX and keeps cell values as numbers', async () => {
		const sheets = await readSheets(fs.readFileSync(FX + 'machine-shop.xlsx'), 'machine-shop.xlsx', { ExcelJS });
		expect(sheets.map((s) => s.name)).toContain('Machines');
		expect(typeof sheets[0].rows[0][3]).toBe('number');
	});
});

describe('live re-import diff', () => {
	it('moves exactly one machine when one row changes, and applies only accepted changes', async () => {
		const { items } = await fixtureSheet();
		const edited = items.map((i) => (i.id === 'M05' ? { ...i, x: i.x + 2 } : { ...i }));
		const changes = diffItems(items, edited);
		expect(changes).toHaveLength(1);
		expect(changes[0]).toMatchObject({ key: 'M05', kind: 'moved' });
		expect(describeChange(changes[0])).toMatch(/Paint booth moved from/);
		expect(applyChanges(items, changes, new Set())).toEqual(items);
		const next = applyChanges(items, changes, new Set(['M05']));
		expect(next.find((i) => i.id === 'M05').x).toBeCloseTo(items.find((i) => i.id === 'M05').x + 2);
		expect(next.filter((i, n) => i === items[n])).toHaveLength(items.length - 1);
	});

	it('reports added, removed and changed rows', async () => {
		const { items } = await fixtureSheet();
		const edited = items.filter((i) => i.id !== 'M07').map((i) => (i.id === 'M02' ? { ...i, cycle: 99 } : i));
		edited.push({ ...items[0], id: 'M99', name: 'New press' });
		const kinds = Object.fromEntries(diffItems(items, edited).map((c) => [c.key, c.kind]));
		expect(kinds).toEqual({ M02: 'changed', M07: 'removed', M99: 'added' });
	});
});

describe('placement on the real fixtures', () => {
	it('reads the plan, takes the scale from it and places every machine and rack box', async () => {
		const plan = await fixturePlan();
		expect(plan.pxPerM).toBeCloseTo(40, 0);
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		expect(layout.geom.widthM).toBeGreaterThan(23.5);
		expect(layout.geom.widthM).toBeLessThan(25);
		expect(layout.machines).toHaveLength(11); // CNC mill has quantity 2
		expect(layout.issues).toEqual([]);
		const rack = layout.machines.find((m) => m.id === 'M01');
		expect(rack.boxes.length).toBeGreaterThan(0);
	});

	it('packs rows without coordinates onto free floor, and keeps the rest where the sheet put them', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const withoutPos = items.map((i) => (i.id === 'M02' ? { ...i, x: null, y: null } : i));
		const layout = buildLayout(plan, withoutPos);
		const saw = layout.machines.find((m) => m.id === 'M02');
		expect(saw.placed).toBe('auto');
		expect(layout.machines.filter((m) => m.placed === 'sheet')).toHaveLength(10);
	});
});

describe('layout optimizer', () => {
	it('improves the travel metric on the fixture, never worsens it, and its answer is feasible', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		const result = await optimizeLayout(layout);
		expect(result.ok).toBe(true);
		expect(result.after).toBeLessThan(result.before);
		expect(result.improvementPct).toBeGreaterThan(20);
		// The reported numbers are the objective evaluated on the real positions.
		const built = buildProblem(layout);
		expect(travelCost(layout.machines, built.problem.depot)).toBeCloseTo(result.before, 6);
		expect(travelCost(result.layout.machines, built.problem.depot)).toBeCloseTo(result.after, 6);
		// No two machines overlap and every one stays inside its room.
		const { machines } = result.layout;
		for (let i = 0; i < machines.length; i++) {
			expect(machines[i].room).toBeGreaterThanOrEqual(0);
			for (let j = i + 1; j < machines.length; j++) {
				const a = machines[i];
				const b = machines[j];
				const sep = Math.hypot(a.x - b.x, a.z - b.z);
				expect(sep).toBeGreaterThan(0.5);
			}
		}
	});

	it('matches the slot assignment cost to the placed travel cost', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		const { problem } = buildProblem(layout);
		const assign = solveLocal(problem);
		expect(isFeasible(problem, assign)).toBe(true);
		expect(isFeasible(problem, assign.map(() => assign[0]))).toBe(false);
		expect(assignmentCost(problem, assign)).toBeGreaterThan(0);
	});

	it('refuses an unusable remote answer and falls back to the local solver', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		const bad = await optimizeLayout(layout, { remote: async () => ({ assign: [0, 0, 0] }) });
		expect(bad.ok).toBe(true);
		expect(bad.engine).toBe('local');
		expect(bad.note).toMatch(/unusable/);
		const down = await optimizeLayout(layout, { remote: async () => { throw new Error('offline'); } });
		expect(down.engine).toBe('local');
		expect(down.note).toMatch(/unavailable/);
	});

	it('does not move machines that are marked fixed', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items.map((i) => ({ ...i, fixed: true })));
		const result = await optimizeLayout(layout);
		expect(result.ok === false || result.unchanged === true).toBe(true);
	});
});

describe('shift simulation', () => {
	// Hand calculation: capacities per hour are A 3600/30 = 120, B 3600/60 = 60,
	// C 2 x 3600/40 = 180. B is the slowest, so the line makes 60 an hour: 480 in 8 h.
	const line = [
		{ id: 'A', name: 'Saw', cycle: 30, quantity: 1, operators: 1, buffer: 5 },
		{ id: 'B', name: 'Mill', cycle: 60, quantity: 1, operators: 1, buffer: 5 },
		{ id: 'C', name: 'Paint', cycle: 40, quantity: 2, operators: 2, buffer: 5 },
	];

	it('finds the bottleneck and the throughput a hand calculation gives', () => {
		expect(line.map(capacityPerHour)).toEqual([120, 60, 180]);
		const r = simulateShift(line);
		expect(r.bottleneck).toBe('B');
		expect(r.theoreticalPerHour).toBe(60);
		expect(r.completed).toBeGreaterThanOrEqual(8 * 60 - 3);
		expect(r.completed).toBeLessThanOrEqual(8 * 60);
		const util = Object.fromEntries(r.stations.map((s) => [s.id, s.utilization]));
		expect(util.B).toBeGreaterThan(0.98);
		expect(util.A).toBeLessThan(0.6);
		expect(r.timeline.length).toBeGreaterThan(10);
	});

	it('names the paint booth as the bottleneck of the fixture line (40 an hour)', async () => {
		const { items } = await fixtureSheet();
		const r = simulateShift(stationsFromItems(items));
		expect(r.bottleneck).toBe('M05');
		expect(r.theoreticalPerHour).toBeCloseTo(40, 6);
		expect(r.completed).toBeGreaterThanOrEqual(8 * 40 - 8);
		expect(r.completed).toBeLessThanOrEqual(8 * 40);
	});
});

describe('USD export', () => {
	it('writes one layer per source file and a layout variant set', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		const result = await optimizeLayout(layout);
		const usd = exportFactoryUsd(layout, [{ name: 'current', machines: layout.machines }, { name: 'optimized', machines: result.layout.machines }], { planFile: 'machine-shop-plan.pptx', sheetFile: 'machine-shop.xlsx' });
		expect(usd.variants).toEqual(['current', 'optimized']);
		expect(Object.keys(usd.files).sort()).toEqual(['factory_twin.usda', 'layers/machines_machine_shop.usda', 'layers/plan_machine_shop_plan.usda']);
		const root = usd.files['factory_twin.usda'];
		expect(root).toContain('variantSet "layout"');
		expect(root).toContain('subLayers');
		expect(usd.files['layers/machines_machine_shop.usda']).toContain('"M03_1"');
		expect(usd.files['layers/plan_machine_shop_plan.usda']).toContain('upAxis = "Y"');
		expect(usd.simulation).toBeNull();
	});

	it('keeps machine positions inside the layout variants so switching the variant moves machines', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		const result = await optimizeLayout(layout);
		const usd = exportFactoryUsd(layout, [{ name: 'current', machines: layout.machines }, { name: 'optimized', machines: result.layout.machines }], { sheetFile: 'machine-shop.xlsx' });
		const machinesText = usd.files['layers/machines_machine_shop.usda'];
		// A plain translate outside the variant set would beat every variant opinion.
		// (Inventory boxes keep their own local translate inside each machine.)
		const outsideVariant = machinesText.slice(0, machinesText.indexOf('variantSet "layout"'));
		expect(outsideVariant).not.toMatch(/^\t\t\tdouble3 xformOp:translate/m);
		expect(machinesText).toContain('string layout = "current"');
		// The optimized variant places every machine, not only the ones that moved.
		const root = usd.files['factory_twin.usda'];
		const optimized = root.slice(root.indexOf('"optimized" {'));
		expect((optimized.match(/xformOp:translate =/g) || []).length).toBe(layout.machines.length);
	});

	it('writes the simulated shift as an animated layer the root sublayers', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		const sim = simulateShift(stationsFromItems(items));
		const usd = exportFactoryUsd(layout, [{ name: 'current', machines: layout.machines }], { sheetFile: 'machine-shop.xlsx', simulation: sim });
		expect(usd.simulation).toEqual({ file: 'layers/simulation_shift.usda', endTimeCode: 480, animated: 8 });
		const root = usd.files['factory_twin.usda'];
		expect(root).toMatch(/endTimeCode = 480/);
		expect(root).toMatch(/timeCodesPerSecond = 24/);
		// Strongest first: the simulation overrides the machine colours it animates.
		expect(root.indexOf('simulation_shift.usda')).toBeLessThan(root.indexOf('machines_machine_shop.usda'));
		const layer = usd.files['layers/simulation_shift.usda'];
		expect(layer).toContain('custom string twin:sim:bottleneck = "Paint booth"');
		expect(layer).toContain(`custom int twin:sim:completedTotal = ${sim.completed}`);
		// One colour sample per bucket plus the end of the shift, on every animated machine.
		const colourBlocks = layer.split('primvars:displayColor.timeSamples').slice(1);
		expect(colourBlocks).toHaveLength(8);
		const firstBlock = colourBlocks[0].slice(0, colourBlocks[0].indexOf('}'));
		expect(firstBlock.match(/^\s*[\d.]+: \[/gm)).toHaveLength(sim.timeline.length + 1);
		// Buffer stacks sit in front of every station but the first.
		expect(layer.match(/def Cube "SimBuffer"/g)).toHaveLength(sim.stations.length - 1);
		const capacities = [...layer.matchAll(/twin:sim:bufferCapacity = (\d+)/g)].map((x) => Number(x[1]));
		expect(capacities).toEqual(sim.stations.slice(1).map((st) => st.buffer));
	});

	it('skips the simulation layer when the shift did not run', async () => {
		const plan = await fixturePlan();
		const { items } = await fixtureSheet();
		const layout = buildLayout(plan, items);
		const usd = exportFactoryUsd(layout, [{ name: 'current', machines: layout.machines }], { simulation: { ok: false, reason: 'No process rows.' } });
		expect(usd.simulation).toBeNull();
		expect(Object.keys(usd.files)).not.toContain('layers/simulation_shift.usda');
		expect(usd.files['factory_twin.usda']).not.toContain('endTimeCode');
	});

	it('paints the same heat colours as the page and picks the dominant state', () => {
		// hsl(215 65% 50%) idle blue, hsl(40 65% 50%) saturated amber, hsl(2 80% 52%) bottleneck red.
		const near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 0.005);
		expect(near(heatColor(0, false), [0.175, 0.446, 0.825])).toBe(true);
		expect(near(heatColor(1, false), [0.825, 0.608, 0.175])).toBe(true);
		expect(near(heatColor(0.2, true), [0.904, 0.162, 0.136])).toBe(true);
		expect(heatColor(-1, false)).toEqual(heatColor(0, false));
		expect(dominantState({ busy: 0.5, blocked: 0.3, starved: 0.2 })).toBe('busy');
		expect(dominantState({ busy: 0.1, blocked: 0.6, starved: 0.3 })).toBe('blocked');
		expect(dominantState({ busy: 0.1, blocked: 0.2, starved: 0.7 })).toBe('starved');
	});

	const python = process.env.TWIN_USD_PYTHON || 'python3';
	const hasPxr = spawnSync(python, ['-c', 'import pxr']).status === 0;
	it.skipIf(!hasPxr)('passes the OpenUSD validators with 0 errors and exposes the variant set', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twin-usd-'));
		try {
			execFileSync('node', ['scripts/twin-export-fixture-usd.mjs', dir], { cwd: path.resolve(FX, '../../..') });
			const out = execFileSync(python, ['scripts/twin-usd-check.py', path.join(dir, 'factory_twin.usda')], { cwd: path.resolve(FX, '../../..') }).toString();
			const report = JSON.parse(out.trim().split('\n').pop());
			expect(report.errors).toBe(0);
			expect(report.variants).toEqual(['current', 'optimized']);
			// Switching the variant must move the machines the optimizer moved.
			expect(report.variantMoves).toBeGreaterThan(0);
			// The simulated shift plays back: stage time range, animated machines, buffer stacks.
			expect(report.simulation.endTimeCode).toBe(480);
			expect(report.simulation.timeCodesPerSecond).toBe(24);
			expect(report.simulation.animatedBodies).toBeGreaterThan(0);
			expect(report.simulation.bufferStacks).toBeGreaterThan(0);
			expect(report.simulation.completedAtEnd).toBeGreaterThan(0);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}, 60000);
});
