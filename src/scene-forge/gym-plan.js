// What the Scene Forge gym panel can do with a scene, and the exact actions it
// sends. three-live's gym accepts a smaller action set than its simulator:
// push and impulse are simulator-only, and the gym answers them with
// "Unknown action type". So the panel walks a character, taps an object that
// reacts to a tap, and otherwise just advances time so physics can be watched.

/** The action types three-live's gym accepts (three-live-cli 1.5.1). */
export const GYM_ACTION_TYPES = ['select', 'explode', 'sendEvent', 'damage', 'heal', 'moveCharacter'];

/** Nodes worth targeting first: those with behaviors, then the rest. */
export function rankedNodes(nodes) {
	const score = (n) => (n.traits?.length || 0) + (n.events?.length || 0);
	return [...nodes].filter((n) => n.name).sort((a, b) => score(b) - score(a));
}

/**
 * How the gym panel drives a scene.
 *   walk   a character: the direction pad sends moveCharacter
 *   tap    no character, but objects react to a tap: Tap sends select
 *   watch  neither: Advance steps the physics with no actions
 * Every mode can also advance time ('wait'). mode is null when the scene has
 * no named node at all, so there is nothing to observe.
 * @param {{ name: string, traits?: string[], events?: string[] }[]} nodes
 * @returns {{ mode: 'walk'|'tap'|'watch'|null, targets: string[], acts: ('walk'|'tap'|'wait')[] }}
 */
export function gymPlan(nodes) {
	const ranked = rankedNodes(nodes || []);
	if (!ranked.length) return { mode: null, targets: [], acts: [] };
	const chars = ranked.filter((n) => n.traits?.includes('character'));
	if (chars.length) return { mode: 'walk', targets: chars.map((n) => n.name), acts: ['walk', 'wait'] };
	const tappable = ranked.filter((n) => n.events?.includes('onSelect'));
	if (tappable.length) return { mode: 'tap', targets: tappable.map((n) => n.name), acts: ['tap', 'wait'] };
	return { mode: 'watch', targets: [], acts: ['wait'] };
}

/**
 * The gym actions for one press.
 * @param {'walk'|'tap'|'wait'} act
 * @param {{ target?: string|null, direction?: number[] }} o
 */
export function gymActions(act, { target, direction } = {}) {
	if (act === 'walk') return [{ type: 'moveCharacter', ...(target ? { target } : {}), direction }];
	if (act === 'tap') return [{ type: 'select', target }];
	return [];
}
