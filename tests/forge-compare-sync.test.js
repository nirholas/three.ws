// Camera linking for the side-by-side compare (src/forge-compare.js).
//
// A comparison is only fair when both panes show their model from the same
// angle and at the same framing. These tests drive linkCameras() with a
// stand-in for the <model-viewer> element that follows model-viewer 4.4's own
// camera contract, read from its source (lib/features/controls.js and
// lib/three-components/SmoothControls.js):
//
// - getCameraOrbit() and getFieldOfView() report where the camera IS, which
//   trails the goal while the camera interpolates.
// - Writing cameraOrbit or fieldOfView sets a goal and resets changeSource to
//   'none'. The camera then eases toward the goal over several frames, and
//   every one of those frames fires camera-change carrying changeSource.
// - A drag, wheel or arrow key sets changeSource to 'user-interaction'.
// - Writing fieldOfView X does not give a field of view of X: model-viewer
//   widens it for the pane's aspect ratio (ModelScene.adjustedFoV), the same
//   factor that turned the default 30 degrees into the framed field of view.
// - cameraOrbit and fieldOfView are lit properties: writing the value they
//   already hold is a no-op, even if the user has since moved the camera.
// - A radius of 'auto' (and a field of view of 'auto' or 30deg) means the
//   framing model-viewer chose for the model.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { linkCameras, mirrorCamera } from '../src/forge-compare.js';

const DEG = Math.PI / 180;
const FRAMED_DEG = 30; // model-viewer's default field-of-view basis

class FakeViewer extends EventTarget {
	constructor({ radius = 4, fov = 30, theta = 0, phi = 75 * DEG, minFov = 12 } = {}) {
		super();
		this.loaded = true;
		this.updateComplete = Promise.resolve(true);
		this.changeSource = 'none';
		this.minFov = minFov;
		this.maxFov = fov;
		// The aspect factor model-viewer applied to reach this framed fov.
		this.aspectFactor = Math.tan((fov / 2) * DEG) / Math.tan((FRAMED_DEG / 2) * DEG);
		this.autoRadius = radius;
		this.cur = { theta, phi, radius, fov };
		this.goal = { ...this.cur };
		this.jumps = 0;
		this.orbitProp = '0deg 75deg 105%';
		this.fovProp = 'auto';
	}
	get cameraOrbit() {
		return this.orbitProp;
	}
	get fieldOfView() {
		return this.fovProp;
	}
	getCameraOrbit() {
		const { theta, phi, radius } = this.cur;
		return { theta, phi, radius };
	}
	getFieldOfView() {
		return this.cur.fov;
	}
	getMinimumFieldOfView() {
		return this.minFov;
	}
	set cameraOrbit(value) {
		if (value === this.orbitProp) return;
		this.orbitProp = value;
		const m = /^(-?[\d.e+-]+)rad (-?[\d.e+-]+)rad (?:([\d.e+-]+)m|auto)$/.exec(value);
		if (!m) throw new Error(`unparsed cameraOrbit ${value}`);
		this.changeSource = 'none';
		this.goal = { ...this.goal, theta: +m[1], phi: +m[2], radius: m[3] == null ? this.autoRadius : +m[3] };
	}
	set fieldOfView(value) {
		if (value === this.fovProp) return;
		this.fovProp = value;
		this.changeSource = 'none';
		if (value === 'auto') {
			this.goal = { ...this.goal, fov: this.maxFov };
			return;
		}
		const m = /^([\d.e+-]+)deg$/.exec(value);
		if (!m) throw new Error(`unparsed fieldOfView ${value}`);
		const adjusted = 2 * Math.atan(Math.tan((+m[1] / 2) * DEG) * this.aspectFactor) / DEG;
		this.goal = { ...this.goal, fov: Math.min(this.maxFov, Math.max(this.minFov, adjusted)) };
	}
	jumpCameraToGoal() {
		this.jumps++;
		this.cur = { ...this.goal };
		this.emit();
	}
	/** One interpolation frame toward the goal. */
	tick() {
		for (const k of Object.keys(this.cur)) this.cur[k] += (this.goal[k] - this.cur[k]) / 2;
		this.emit();
	}
	/** What a pointer drag or wheel does: moves the camera as the user. */
	userMove(next) {
		this.changeSource = 'user-interaction';
		this.cur = { ...this.cur, ...next };
		this.goal = { ...this.cur };
		this.emit();
	}
	emit() {
		this.dispatchEvent(new CustomEvent('camera-change', { detail: { source: this.changeSource } }));
	}
}

const flush = () => new Promise((r) => setTimeout(r, 5));
const close = (a, b) => expect(a).toBeCloseTo(b, 6);
// Apparent size of the model: smaller means more zoomed in.
const framing = (v, base) =>
	(v.cur.radius * Math.tan((v.cur.fov / 2) * DEG)) / (base.radius * Math.tan((base.fov / 2) * DEG));

describe('linkCameras', () => {
	beforeEach(() => {
		vi.stubGlobal('requestAnimationFrame', (cb) => setTimeout(cb, 0));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('mirrors a user orbit on one side to the other side when linked', async () => {
		const a = new FakeViewer({ radius: 4, fov: 30 });
		const b = new FakeViewer({ radius: 9, fov: 34 });
		linkCameras([a, b], { isLinked: () => true });
		await flush();

		a.userMove({ theta: 1.2, phi: 1.1 });
		close(b.cur.theta, 1.2);
		close(b.cur.phi, 1.1);
		// Snapped, not eased: both panes show the same angle on the same frame.
		expect(b.jumps).toBeGreaterThan(0);
		// The other side keeps the distance that frames its own model.
		close(b.cur.radius, 9);
	});

	it('works in both directions', async () => {
		const a = new FakeViewer();
		const b = new FakeViewer();
		linkCameras([a, b], { isLinked: () => true });
		await flush();
		b.userMove({ theta: -0.7, phi: 0.9 });
		close(a.cur.theta, -0.7);
		close(a.cur.phi, 0.9);
	});

	it('never lets the follower write its own motion back to the leader', async () => {
		const a = new FakeViewer();
		const b = new FakeViewer();
		linkCameras([a, b], { isLinked: () => true });
		await flush();

		// The user drags A. B is told to follow and its camera eases along.
		a.userMove({ theta: 0.5 });
		b.goal = { ...b.goal, theta: 0.9 };
		b.cur = { ...b.cur, theta: 0.1 };
		await flush();
		// While A is still being dragged, B's own easing frames fire.
		a.userMove({ theta: 0.6 });
		await flush();
		b.tick();
		b.tick();
		// A must still be exactly where the user put it.
		close(a.cur.theta, 0.6);
		close(a.goal.theta, 0.6);
	});

	it('mirrors zoom as a share of each side’s own framing', async () => {
		const a = new FakeViewer({ radius: 4, fov: 30 });
		const b = new FakeViewer({ radius: 10, fov: 36 });
		const baseA = { radius: 4, fov: 30 };
		const baseB = { radius: 10, fov: 36 };
		linkCameras([a, b], { isLinked: () => true });
		await flush();

		// The wheel moves radius and field of view together.
		a.userMove({ radius: 2.6, fov: 19 });
		expect(framing(a, baseA)).toBeLessThan(0.7);
		close(framing(b, baseB), framing(a, baseA));
		// The field of view follows the same ratio, so the perspective matches.
		close(b.cur.fov / baseB.fov, 19 / 30);
	});

	it('keeps the framing equal when the follower hits its minimum field of view', async () => {
		const a = new FakeViewer({ radius: 4, fov: 40, minFov: 12 });
		const b = new FakeViewer({ radius: 4, fov: 30, minFov: 12 });
		linkCameras([a, b], { isLinked: () => true });
		await flush();
		a.userMove({ radius: 3, fov: 14 });
		// 14/40 of B's 30 would be 10.5, below its 12-degree floor.
		close(b.cur.fov, 12);
		close(framing(b, { radius: 4, fov: 30 }), framing(a, { radius: 4, fov: 40 }));
	});

	it('does nothing while unlinked', async () => {
		let linked = false;
		const a = new FakeViewer();
		const b = new FakeViewer();
		linkCameras([a, b], { isLinked: () => linked });
		await flush();
		a.userMove({ theta: 2, radius: 3, fov: 20 });
		close(b.cur.theta, 0);
		expect(b.jumps).toBe(0);
	});

	it('relink brings the other side to the side the user moved last', async () => {
		let linked = false;
		const a = new FakeViewer();
		const b = new FakeViewer();
		const link = linkCameras([a, b], { isLinked: () => linked });
		await flush();
		b.userMove({ theta: 1.4, phi: 0.8 });
		linked = true;
		link.relink();
		close(a.cur.theta, 1.4);
		close(a.cur.phi, 0.8);
	});

	it('resetView returns both sides to the same default angle and framing', async () => {
		const a = new FakeViewer({ radius: 4, fov: 30 });
		const b = new FakeViewer({ radius: 7, fov: 33 });
		const link = linkCameras([a, b], { isLinked: () => true });
		await flush();
		a.userMove({ theta: 2.2, phi: 0.4, radius: 2.5, fov: 18 });
		link.resetView();
		for (const [v, base] of [[a, { radius: 4, fov: 30 }], [b, { radius: 7, fov: 33 }]]) {
			close(v.cur.theta, 0);
			close(v.cur.phi, 75 * DEG);
			close(v.cur.radius, base.radius);
			close(v.cur.fov, base.fov);
		}
	});

	it('waits for a model that has not loaded before mirroring its zoom', async () => {
		const a = new FakeViewer({ radius: 4, fov: 30 });
		const b = new FakeViewer({ radius: 8, fov: 30 });
		b.loaded = false;
		linkCameras([a, b], { isLinked: () => true });
		await flush();
		a.userMove({ theta: 0.3, radius: 2, fov: 15 });
		// Angle follows at once; zoom has no framing to be a share of yet.
		close(b.cur.theta, 0.3);
		close(b.cur.radius, 8);
		b.loaded = true;
		b.dispatchEvent(new Event('load'));
		await flush();
		a.userMove({ theta: 0.4, radius: 2, fov: 15 });
		close(framing(b, { radius: 8, fov: 30 }), framing(a, { radius: 4, fov: 30 }));
	});

	it('applies a repeated zoom even when the value written repeats', async () => {
		const a = new FakeViewer({ radius: 4, fov: 30 });
		const b = new FakeViewer({ radius: 10, fov: 36 });
		linkCameras([a, b], { isLinked: () => true });
		await flush();
		a.userMove({ radius: 2.6, fov: 19 });
		// The user zooms B back out with the wheel, and A follows.
		b.userMove({ radius: 10, fov: 36 });
		close(a.cur.fov, 30);
		// Zooming A to the same place again must move B again.
		a.userMove({ radius: 2.6, fov: 19 });
		close(b.cur.fov / 36, 19 / 30);
		close(framing(b, { radius: 10, fov: 36 }), framing(a, { radius: 4, fov: 30 }));
	});

	it('resetView applies even when the field of view was never written', async () => {
		const a = new FakeViewer({ radius: 4, fov: 30 });
		const b = new FakeViewer({ radius: 6, fov: 30 });
		const link = linkCameras([a, b], { isLinked: () => false });
		await flush();
		// A wheel zoom moves the camera without touching the 'auto' property.
		a.userMove({ radius: 3, fov: 20 });
		link.resetView();
		close(a.cur.fov, 30);
		close(a.cur.radius, 4);
	});

	it('refit keeps the angle, returns zoom to each side’s framing and measures it again', async () => {
		const a = new FakeViewer({ radius: 4, fov: 30 });
		const b = new FakeViewer({ radius: 10, fov: 36 });
		const link = linkCameras([a, b], { isLinked: () => true });
		await flush();
		a.userMove({ theta: 0.8, phi: 1.0, radius: 2.6, fov: 19 });
		link.refit();
		await flush();
		for (const [v, base] of [[a, { radius: 4, fov: 30 }], [b, { radius: 10, fov: 36 }]]) {
			close(v.cur.theta, 0.8);
			close(v.cur.phi, 1.0);
			close(framing(v, base), 1);
		}
		// Zoom after the refit is a share of the re-measured framing.
		a.userMove({ radius: 2, fov: 15 });
		close(framing(b, { radius: 10, fov: 36 }), framing(a, { radius: 4, fov: 30 }));
	});

	it('dispose stops all mirroring', async () => {
		const a = new FakeViewer();
		const b = new FakeViewer();
		const link = linkCameras([a, b], { isLinked: () => true });
		await flush();
		link.dispose();
		a.userMove({ theta: 1 });
		close(b.cur.theta, 0);
	});
});

describe('mirrorCamera', () => {
	it('copies the angle and scales zoom by the leader’s share of its framing', () => {
		const out = mirrorCamera(
			{ theta: 0.4, phi: 1.2, radius: 2, fov: 15, base: { radius: 4, fov: 30 } },
			{ base: { radius: 10, fov: 30 }, minFov: 12 },
		);
		close(out.theta, 0.4);
		close(out.phi, 1.2);
		close(out.fov, 15);
		close(out.radius, 5);
	});

	it('mirrors only the angle when either framing is unknown', () => {
		const out = mirrorCamera(
			{ theta: 0.4, phi: 1.2, radius: 2, fov: 15, base: null },
			{ base: { radius: 10, fov: 30 }, minFov: 12 },
		);
		expect(out).toEqual({ theta: 0.4, phi: 1.2 });
	});
});
