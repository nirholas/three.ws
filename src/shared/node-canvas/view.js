// Node-canvas view math, shared by every node-graph editor on the site: Forge
// Workflows (src/forge-workflows/editor.js) and the Scene Studio material
// canvas (src/scene-studio/tsl-canvas.js).
//
// A view is { x, y, z }: the world is drawn translated by (x, y) and scaled by
// z, in canvas-local pixels. Everything here is pure, so the gesture math is
// tested without a DOM (tests/node-canvas-view.test.js).

export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 2;

export function clampZoom(z) {
	return Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : MIN_ZOOM;
}

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** Canvas-local point to world coordinates under `view`. */
export function toWorldPoint(view, p) {
	return { x: (p.x - view.x) / view.z, y: (p.y - view.y) / view.z };
}

/**
 * The view after zooming by `factor` around a canvas-local point: the world
 * point under `at` stays under `at`, which is what wheel and button zoom need.
 * @param {{x:number,y:number,z:number}} view
 * @param {number} factor
 * @param {{x:number,y:number}} at canvas-local
 */
export function zoomAround(view, factor, at) {
	const before = toWorldPoint(view, at);
	const z = clampZoom(view.z * factor);
	return { x: at.x - before.x * z, y: at.y - before.y * z, z };
}

/**
 * The view that fits a world-space box inside a canvas of `size`, centred,
 * never zoomed past `maxZoom` (a two-node graph should not fill the screen).
 * @param {{minX:number,minY:number,maxX:number,maxY:number}} box
 * @param {{width:number,height:number}} size
 * @param {{pad?:number, maxZoom?:number}} [opts]
 */
export function fitView(box, size, { pad = 48, maxZoom = 1.1 } = {}) {
	const w = Math.max(1, box.maxX - box.minX);
	const h = Math.max(1, box.maxY - box.minY);
	const z = Math.min(maxZoom, clampZoom(Math.min((size.width - pad * 2) / w, (size.height - pad * 2) / h)));
	return { x: (size.width - w * z) / 2 - box.minX * z, y: (size.height - h * z) / 2 - box.minY * z, z };
}

/**
 * SVG path data for a wire from an output port at `a` to an input port at `b`:
 * a horizontal-tangent cubic, so wires leave and enter ports level.
 */
export function wirePath(a, b) {
	const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
	return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
}

/**
 * The view after a two-finger gesture. Zoom follows the change in distance
 * between the fingers, and the world point that was under their midpoint at the
 * start stays under their midpoint now, so pinching zooms and pans together.
 * @param {{x:number,y:number,z:number}} start view when the second finger landed
 * @param {[{x:number,y:number},{x:number,y:number}]} from the two fingers then (canvas-local)
 * @param {[{x:number,y:number},{x:number,y:number}]} to the two fingers now (canvas-local)
 */
export function pinchView(start, [a0, b0], [a1, b1]) {
	const d0 = dist(a0, b0);
	const z = d0 > 0 ? clampZoom(start.z * (dist(a1, b1) / d0)) : start.z;
	const m0 = mid(a0, b0);
	const m1 = mid(a1, b1);
	const wx = (m0.x - start.x) / start.z;
	const wy = (m0.y - start.y) / start.z;
	return { x: m1.x - wx * z, y: m1.y - wy * z, z };
}
