import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeRooms, validatePlan } from '../src/floorplan/plan.js';
import { validateOptions, defaultSelection, applyChoice, priceSelection } from '../src/homes/rules.js';
import { exportHomeUsd } from '../src/homes/usd.js';
import { scanLayerText } from '../src/usd/usd-loader.js';

const home = JSON.parse(readFileSync(new URL('../data/homes/two-bed-apartment/home.json', import.meta.url), 'utf8'));
const plan = validatePlan(home.plan);
const rooms = computeRooms(plan);
const options = validateOptions(home.options);
const run = (selection) => exportHomeUsd({ options, plan, rooms, selection, name: home.name });

describe('exportHomeUsd', () => {
	const sel = defaultSelection(options);
	const text = run(sel);

	it('writes a Y-up metre stage with a default prim', () => {
		expect(text.startsWith('#usda 1.0')).toBe(true);
		expect(text).toContain('upAxis = "Y"');
		expect(text).toContain('defaultPrim = "Home"');
	});

	it('carries one variant set per single-choice group, selected as the buyer chose', () => {
		const { variantSets } = scanLayerText(text);
		const names = variantSets.map((v) => v.name);
		for (const g of options.groups.filter((x) => x.select === 'one')) {
			expect(names.some((n) => n.startsWith(g.id.replace(/[^A-Za-z0-9]/g, '_')))).toBe(true);
		}
		const next = applyChoice(options, sel, 'ceiling', 'ceil-9ft', { plan }).selection;
		expect(run(next)).toContain('ceil_9ft');
	});

	it('cuts real openings: more wall pieces than walls, and the price rides on the stage', () => {
		const pieces = (text.match(/def Cube "wall_/g) || []).length;
		expect(pieces).toBeGreaterThan(plan.walls.length);
		expect(text).toContain(`home:totalCents = ${Math.round(priceSelection(options, sel).total * 100)}`);
	});

	it('changing the ceiling variant moves lintels, not just a label', () => {
		const tall = applyChoice(options, sel, 'ceiling', 'ceil-9ft', { plan }).selection;
		expect(run(tall)).not.toBe(text);
		expect(text).toContain('xformOp:translate');
	});
});
