// Builds the factory twin from the committed fixtures (a PPTX plan and an XLSX
// machine list), optimises the layout and writes the USD export to a folder, so
// the OpenUSD compliance checker can be run on the real output. The simulated
// shift is written too, as the animated layer layers/simulation_shift.usda:
//
//   node scripts/twin-export-fixture-usd.mjs <outDir>
//   python -m pxr.UsdUtils.complianceChecker <outDir>/factory_twin.usda
//
// Prints one JSON line: the travel metric before and after, the variants and files.

import fs from 'node:fs';
import path from 'node:path';
import * as napi from '@napi-rs/canvas';
import ExcelJS from 'exceljs';
import { vectorizePlan } from '../src/floorplan/vectorize.js';
import { guessMapping, normalizeRows } from '../src/twin/mapper.js';
import { extractPptxImages } from '../src/twin/office.js';
import { optimizeLayout } from '../src/twin/optimize.js';
import { buildLayout, planFromVectorized } from '../src/twin/pipeline.js';
import { readSheets } from '../src/twin/sheet.js';
import { simulateShift, stationsFromItems } from '../src/twin/simulate.js';
import { exportFactoryUsd } from '../src/twin/usd.js';

const out = process.argv[2];
if (!out) {
	console.error('usage: node scripts/twin-export-fixture-usd.mjs <outDir>');
	process.exit(2);
}
const fx = new URL('../tests/fixtures/twin/', import.meta.url).pathname;

export async function loadFixtureLayout() {
	const { images } = extractPptxImages(fs.readFileSync(fx + 'machine-shop-plan.pptx'));
	const img = await napi.loadImage(Buffer.from(images[0].bytes));
	const canvas = napi.createCanvas(img.width, img.height);
	const g = canvas.getContext('2d');
	g.drawImage(img, 0, 0);
	const vec = vectorizePlan(g.getImageData(0, 0, img.width, img.height).data, img.width, img.height);
	const plan = planFromVectorized(vec, { name: 'Machine shop' });
	const [sheet] = await readSheets(fs.readFileSync(fx + 'machine-shop.xlsx'), 'machine-shop.xlsx', { ExcelJS });
	const { mapping } = guessMapping(sheet.headers, sheet.rows);
	const { items } = normalizeRows(sheet.headers, sheet.rows, mapping, undefined, { file: 'machine-shop.xlsx' });
	return { layout: buildLayout(plan, items), items };
}

const { layout, items } = await loadFixtureLayout();
const simulation = simulateShift(stationsFromItems(items));
const result = await optimizeLayout(layout);
const options = [{ name: 'current', machines: layout.machines }];
if (result.ok && !result.unchanged) options.push({ name: 'optimized', machines: result.layout.machines });
const usd = exportFactoryUsd(layout, options, { planFile: 'machine-shop-plan.pptx', sheetFile: 'machine-shop.xlsx', simulation });
for (const [file, text] of Object.entries(usd.files)) {
	fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true });
	fs.writeFileSync(path.join(out, file), text);
}
console.log(JSON.stringify({ root: usd.root, variants: usd.variants, files: Object.keys(usd.files), simulation: usd.simulation, completed: simulation.completed, bottleneck: simulation.bottleneck, before: result.before, after: result.after, improvementPct: result.improvementPct }));
