// The Scene Forge gym panel must only send actions three-live's gym accepts.
// Regression: a scene with no character sent { type: 'push' }, which the gym
// rejects ("Unknown action type 'push' (use select, explode, sendEvent,
// damage, heal, or moveCharacter)"), so every step on such a scene failed in
// production (2026-12-02, scene bb500faf: a desk lamp and a bouncing ball).
import { describe, expect, it } from 'vitest';
import { GYM_ACTION_TYPES, gymActions, gymPlan } from '../src/scene-forge/gym-plan.js';

const deskScene = [
	{ name: 'floor', traits: [], events: [] },
	{ name: 'bulb', traits: [], events: ['onSelect'] },
	{ name: 'rubber-ball', traits: ['physics', 'rigidBody'], events: [] },
];

function everyAction(plan) {
	const dirs = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
	const out = [];
	for (const target of plan.targets.length ? plan.targets : [null]) {
		for (const act of plan.acts) out.push(...gymActions(act, { target, direction: dirs[0] }));
		if (plan.acts.includes('walk')) for (const d of dirs) out.push(...gymActions('walk', { target, direction: d }));
	}
	return out;
}

describe('gymPlan', () => {
	it('never plans an action the gym rejects, for a scene without a character', () => {
		const plan = gymPlan(deskScene);
		const types = everyAction(plan).map((a) => a.type);
		for (const t of types) expect(GYM_ACTION_TYPES).toContain(t);
		expect(types).not.toContain('push');
	});

	it('taps a tappable object with select when there is no character', () => {
		const plan = gymPlan(deskScene);
		expect(plan.mode).toBe('tap');
		expect(plan.targets).toEqual(['bulb']);
		expect(plan.acts).toEqual(['tap', 'wait']);
		expect(gymActions('tap', { target: 'bulb' })).toEqual([{ type: 'select', target: 'bulb' }]);
	});

	it('walks a character with moveCharacter', () => {
		const plan = gymPlan([...deskScene, { name: 'hero', traits: ['character'], events: [] }]);
		expect(plan.mode).toBe('walk');
		expect(plan.targets).toEqual(['hero']);
		expect(plan.acts).toEqual(['walk', 'wait']);
		expect(gymActions('walk', { target: 'hero', direction: [1, 0, 0] })).toEqual([{ type: 'moveCharacter', target: 'hero', direction: [1, 0, 0] }]);
	});

	it('lets a physics-only scene be watched by advancing time with no actions', () => {
		const plan = gymPlan([{ name: 'ball', traits: ['physics'], events: [] }]);
		expect(plan.mode).toBe('watch');
		expect(plan.acts).toEqual(['wait']);
		expect(gymActions('wait', {})).toEqual([]);
	});

	it('has nothing to drive in a scene with no named nodes', () => {
		expect(gymPlan([{ name: '', traits: [], events: [] }]).mode).toBe(null);
		expect(gymPlan([]).mode).toBe(null);
	});
});
