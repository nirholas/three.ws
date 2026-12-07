// Canvas view math shared by the editor's wheel, button and touch zoom.
// A view is { x, y, z }: the world is drawn translated by (x, y) and scaled by z,
// in canvas-local pixels. Pure, so the gesture math is tested without a DOM.

export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 2;

export function clampZoom(z) {
	return Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : MIN_ZOOM;
}

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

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
