// Timer hygiene for jsdom test files that drive real page modules.
//
// A page module starts page-lifetime timers (rotations, countdowns, poll loops,
// load deadlines). In a browser the page owns them and they die with it. In a
// test file they outlive jsdom: one fires after the file's teardown, reads
// `document`, and Vitest fails a run in which every test passed, under load and
// never on a quiet machine.
//
// The tracker records every real timer started once it is switched on, and the
// stopper clears them and puts the real functions back: switch tracking on in
// beforeEach and stop it in afterEach. Fake timers a test installs sit on top of the
// tracked functions and are dropped by vi.useRealTimers() as usual.
//
// The guard adds the check that keeps a file honest: once its other tests
// are done, the fork holds no more timers than it did when the file started.
// Register it at the top level of the file, after the file's own describes.

import { beforeAll, describe, expect, it } from 'vitest';

const realTimers = { setTimeout, setInterval, clearTimeout, clearInterval };
const started = new Map();

export function trackTimers() {
	globalThis.setTimeout = (fn, ms, ...args) => {
		const id = realTimers.setTimeout(
			(...a) => {
				started.delete(id);
				if (typeof fn === 'function') fn(...a);
			},
			ms,
			...args,
		);
		started.set(id, realTimers.clearTimeout);
		return id;
	};
	globalThis.setInterval = (fn, ms, ...args) => {
		const id = realTimers.setInterval(fn, ms, ...args);
		started.set(id, realTimers.clearInterval);
		return id;
	};
	globalThis.clearTimeout = (id) => {
		started.delete(id);
		realTimers.clearTimeout(id);
	};
	globalThis.clearInterval = (id) => {
		started.delete(id);
		realTimers.clearInterval(id);
	};
}

export function stopTimers() {
	for (const [id, clear] of started) clear(id);
	started.clear();
	Object.assign(globalThis, realTimers);
}

export const liveTimers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

export function guardTimers(name) {
	let timersAtStart = 0;
	beforeAll(() => {
		timersAtStart = liveTimers();
	});
	describe(`${name} test hygiene`, () => {
		it('leaves no timer running once its tests are done', () => {
			expect(liveTimers()).toBe(timersAtStart);
		});
	});
}
