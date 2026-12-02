// Glue between the files and the twin: a vectorizer result and the sheet rows
// become one plan, its rooms and the placed layout. Used by the /twin/new page
// and by the tests, so both run exactly the same steps.

import { computeRooms, createPlan, validatePlan, wallBounds } from '../floorplan/plan.js';
import { placeItems, planGeometry, synthesizePlan } from './layout.js';

/**
 * Plan from a vectorizer result. `hallWidthM` calibrates the scale from the
 * outer width of the walls (door widths are only a guess).
 */
export function planFromVectorized(vec, { name = 'Hall', hallWidthM = 0 } = {}) {
	const plan = createPlan(vec, { name });
	if (hallWidthM > 0 && plan.walls.length) {
		const b = wallBounds(plan);
		const px = b.maxX - b.minX;
		if (px > 0) {
			plan.pxPerM = px / hallWidthM;
			plan.scaleSource = 'calibrated';
		}
	}
	return validatePlan(plan);
}

/** Rooms, geometry and the placed machines for a plan and the sheet items. */
export function buildLayout(plan, items) {
	const rooms = computeRooms(plan);
	const geom = planGeometry(plan, rooms);
	return { plan, rooms, geom, ...placeItems(items, geom) };
}

/** The same, for a sheet dropped without any plan: a hall is drawn around the items. */
export function buildLayoutWithoutPlan(items) {
	return buildLayout(synthesizePlan(items), items);
}
