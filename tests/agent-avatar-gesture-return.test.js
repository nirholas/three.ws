/**
 * AgentAvatar, returning from a gesture (`_playAmClip`).
 *
 * A gesture slot (think, nod, celebrate, ...) plays its clip and, after the
 * slot's duration, crossfades back to the clip it interrupted. Gesture clips
 * are one-shots. Found 2026-12-08 on `<agent-3d clip="walk">` driving a splat
 * avatar on a real GPU: the load-start `think` was still up when the emotion
 * tick fired a second `think`, the second gesture took `think` itself as the
 * clip to return to, and the first gesture's timer was never cleared. Both
 * timers fired, the last one crossfaded back into the one-shot `think`, which
 * played out once and left the body frozen with no action running.
 *
 * The animation manager here keeps `currentName` the way the real one does
 * (play and crossfadeTo set it), so the test sees what the body ends up on.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let AgentAvatar;

function makeRoot() {
	return {
		isObject3D: true,
		children: [],
		traverse(fn) {
			fn(this);
		},
	};
}

function makeAnimationManager(loadedNames) {
	const loaded = new Set(loadedNames);
	const calls = [];
	const am = {
		currentName: null,
		isLoaded: (name) => loaded.has(name),
		getAnimationDefs: () => [],
		play(name) {
			calls.push(['play', name]);
			am.currentName = name;
			return Promise.resolve(true);
		},
		crossfadeTo(name) {
			calls.push(['crossfadeTo', name]);
			am.currentName = name;
			return Promise.resolve();
		},
		calls,
	};
	return am;
}

function makeAvatar(am) {
	return new AgentAvatar({ content: makeRoot(), animationManager: am, state: {} }, {}, { id: 'test' });
}

beforeEach(async () => {
	vi.useFakeTimers();
	if (!AgentAvatar) AgentAvatar = (await import('../src/agent-avatar.js')).AgentAvatar;
});

afterEach(() => {
	vi.useRealTimers();
});

describe('AgentAvatar, gesture return', () => {
	it('returns to the interrupted clip after a single gesture', () => {
		const am = makeAnimationManager(['walk', 'think']);
		am.currentName = 'walk';
		const avatar = makeAvatar(am);
		avatar._playSlot('think', 2.0);
		expect(am.currentName).toBe('think');
		vi.advanceTimersByTime(2000);
		expect(am.currentName).toBe('walk');
	});

	it('a second gesture during the first still returns to the clip the first one interrupted', () => {
		const am = makeAnimationManager(['walk', 'think']);
		am.currentName = 'walk';
		const avatar = makeAvatar(am);
		avatar._playSlot('think', 2.0);
		vi.advanceTimersByTime(1400);
		avatar._playSlot('think', 1.5);
		vi.advanceTimersByTime(5000);
		expect(am.currentName).toBe('walk');
		expect(am.calls.filter(([fn, name]) => fn === 'crossfadeTo' && name === 'think')).toEqual([]);
	});

	it('the superseded gesture timer does not cut the newer gesture short', () => {
		const am = makeAnimationManager(['walk', 'think', 'nod']);
		am.currentName = 'walk';
		const avatar = makeAvatar(am);
		avatar._playSlot('think', 2.0);
		vi.advanceTimersByTime(1500);
		avatar._playSlot('nod', 2.0);
		// The first gesture's 2 s would end here; the nod has 1.5 s left.
		vi.advanceTimersByTime(600);
		expect(am.currentName).toBe('nod');
		vi.advanceTimersByTime(1400);
		expect(am.currentName).toBe('walk');
	});

	it('leaves a clip someone else started during the gesture alone', () => {
		const am = makeAnimationManager(['walk', 'think', 'dance']);
		am.currentName = 'walk';
		const avatar = makeAvatar(am);
		avatar._playSlot('think', 2.0);
		am.crossfadeTo('dance');
		vi.advanceTimersByTime(2000);
		expect(am.currentName).toBe('dance');
	});

});
