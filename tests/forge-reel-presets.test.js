// The camera paths the Forge Workflows Video node plays on the device
// (src/forge-reel.js). Orbit and rise and Push in were added for that node, so
// they are pinned here: pure data sampled by a pure function, continuous (no
// frame ever jumps), starting and ending where their blurbs say, and the
// turntable they sit beside still loops without a seam.

import { describe, it, expect } from 'vitest';
import { REEL_PRESETS, sampleTrack, reelFrameT, reelFrameCount, durationFor, framingScale, scaleTrack } from '../src/forge-reel.js';
import { VIDEO_MOVES } from '../src/forge-workflows/video.js';

const preset = (id) => REEL_PRESETS.find((p) => p.id === id);

// The largest change between two frames at 30 fps over a 4 s clip (the
// shortest a node renders), so "continuous" means continuous at real speed.
function maxStep(track, frames = reelFrameCount(4)) {
	let worst = { theta: 0, phi: 0, radius: 0, fov: 0 };
	let prev = sampleTrack(track, 0);
	for (let i = 1; i <= frames; i++) {
		const cur = sampleTrack(track, i / frames);
		for (const k of Object.keys(worst)) worst[k] = Math.max(worst[k], Math.abs(cur[k] - prev[k]));
		prev = cur;
	}
	return worst;
}

describe('every move the Video node offers has a Reel preset', () => {
	it('maps each move onto a preset that exists', () => {
		for (const move of VIDEO_MOVES) expect(preset(move.reel), move.value).toBeTruthy();
	});
});

describe('Orbit and rise', () => {
	const orbit = preset('orbit_rise');

	it('is a settling shot, not a loop, with its stills at the arrival', () => {
		expect(orbit.loop).toBeFalsy();
		expect(orbit.heroT).toBe(1);
		expect(orbit.label).toBe('Orbit and rise');
	});

	it('starts at eye level facing the front and ends one full turn later, looking down', () => {
		const start = sampleTrack(orbit.track, 0);
		const end = sampleTrack(orbit.track, 1);
		expect(start.theta).toBe(0);
		expect(start.phi).toBeGreaterThanOrEqual(85);
		expect(end.theta - start.theta).toBe(360);
		expect(end.phi).toBeLessThan(60);
	});

	it('only climbs: the camera never dips back down on the way round', () => {
		let prev = sampleTrack(orbit.track, 0);
		for (let i = 1; i <= 120; i++) {
			const cur = sampleTrack(orbit.track, i / 120);
			expect(cur.phi).toBeLessThanOrEqual(prev.phi);
			expect(cur.theta).toBeGreaterThanOrEqual(prev.theta);
			prev = cur;
		}
	});

	it('moves smoothly at 30 fps over 4 s', () => {
		const step = maxStep(orbit.track);
		expect(step.theta).toBeLessThan(8);
		expect(step.phi).toBeLessThan(1.5);
		expect(step.radius).toBeLessThan(0.02);
	});
});

describe('Push in', () => {
	const push = preset('push_in');

	it('is a settling shot that lands on its last keyframe', () => {
		expect(push.loop).toBeFalsy();
		expect(push.heroT).toBe(1);
		expect(reelFrameT(push, 119, 120)).toBe(1);
	});

	it('is a straight dolly: the angle holds while the camera closes in', () => {
		const start = sampleTrack(push.track, 0);
		const end = sampleTrack(push.track, 1);
		for (let i = 0; i <= 20; i++) expect(sampleTrack(push.track, i / 20).theta).toBe(start.theta);
		expect(start.radius).toBeGreaterThan(1.5);
		expect(end.radius).toBeLessThan(1);
		expect(end.radius).toBeGreaterThan(0.5);
		expect(end.fov).toBeLessThan(start.fov);
	});

	it('closes in without ever backing out', () => {
		let prev = sampleTrack(push.track, 0).radius;
		for (let i = 1; i <= 120; i++) {
			const r = sampleTrack(push.track, i / 120).radius;
			expect(r).toBeLessThanOrEqual(prev);
			prev = r;
		}
	});

	it('moves smoothly at 30 fps over 4 s', () => {
		const step = maxStep(push.track);
		expect(step.radius).toBeLessThan(0.05);
		expect(step.phi).toBeLessThan(0.5);
	});
});

describe('the new paths are pure data', () => {
	it('samples the same frame for the same t, and sampling never mutates the track', () => {
		for (const id of ['orbit_rise', 'push_in']) {
			const p = preset(id);
			const before = JSON.stringify(p.track);
			const a = sampleTrack(p.track, 0.37);
			const b = sampleTrack(p.track, 0.37);
			expect(a).toEqual(b);
			expect(JSON.stringify(p.track)).toBe(before);
		}
	});

	it('render any length the node asks for, Grok fallback lengths included', () => {
		for (const id of ['orbit_rise', 'push_in']) {
			for (const s of [4, 6, 8, 10, 12]) expect(durationFor(preset(id), s)).toBe(s);
		}
	});
});

describe('the turntable still loops cleanly beside them', () => {
	it('the frame after the last one is the first one again', () => {
		const turntable = preset('turntable');
		const frames = reelFrameCount(4);
		const last = sampleTrack(turntable.track, reelFrameT(turntable, frames - 1, frames));
		const first = sampleTrack(turntable.track, 0);
		const step = 360 / frames;
		expect(((last.theta + step) % 360) - first.theta).toBeCloseTo(0, 9);
		expect(last.phi).toBe(first.phi);
		expect(last.radius).toBe(first.radius);
	});
});

describe('framing a move to the model', () => {
	// A stand-in stage for a long, flat model: seen from the side (theta 90)
	// it is three times as wide on screen as from the front, so the distance
	// that fills the frame depends on the angle. fitSample answers the radius
	// at which the projected box fills `fillX` of the width, like the real one.
	// At the sphere-fit distance (radius 1) it spans 0.2 of the frame width
	// front on and 0.6 side on, the small, loose framing the fix is for.
	function longModelStage() {
		return {
			fitSample(sample, { fillX }) {
				const sideways = Math.abs(Math.sin((sample.theta * Math.PI) / 180));
				const halfWidthAtUnitRadius = 0.1 + 0.2 * sideways;
				const k = halfWidthAtUnitRadius / sample.radius / fillX;
				return { ...sample, radius: sample.radius * k };
			},
		};
	}

	it('pulls the turntable in so the model fills the frame at its widest angle, at one constant distance', () => {
		const turntable = preset('turntable');
		const scale = framingScale(longModelStage(), turntable.track, { fill: 0.8 });
		const framed = scaleTrack(turntable.track, scale);
		const radii = new Set(framed.map((k) => k.radius));
		expect(radii.size).toBe(1);
		// Side on, the widest view, fills exactly 80%; no angle overflows.
		const stage = longModelStage();
		for (let i = 0; i <= 36; i++) {
			const s = sampleTrack(framed, i / 36);
			const need = stage.fitSample(s, { fillX: 0.8 }).radius;
			expect(s.radius).toBeGreaterThanOrEqual(need - 1e-9);
		}
		const side = sampleTrack(framed, 0.25);
		expect(stage.fitSample(side, { fillX: 0.8 }).radius).toBeCloseTo(side.radius, 6);
		// The loose sphere fit left it far smaller than that.
		expect(scale).toBeLessThan(1);
	});

	it('keeps the push in a push: both ends scale together, and the closest frame is the one that fills', () => {
		const push = preset('push_in');
		const framed = scaleTrack(push.track, framingScale(longModelStage(), push.track, { fill: 0.8 }));
		const ratio = (track) => track[0].radius / track[track.length - 1].radius;
		expect(ratio(framed)).toBeCloseTo(ratio(push.track), 9);
	});

	it('leaves the track alone for a stage that cannot measure the model', () => {
		const turntable = preset('turntable');
		expect(framingScale({}, turntable.track)).toBe(1);
		expect(scaleTrack(turntable.track, 1)).toBe(turntable.track);
	});
});
