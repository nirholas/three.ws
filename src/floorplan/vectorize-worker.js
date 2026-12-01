// Runs the floor plan vectorizer off the main thread, so a large drawing never
// freezes the page. Receives the plan's RGBA pixels (transferred, not copied)
// and answers with the walls, openings, rooms and scale.

import { vectorizePlan } from './vectorize.js';

self.onmessage = (event) => {
	const { id, buffer, width, height } = event.data || {};
	try {
		const t0 = performance.now();
		const result = vectorizePlan(new Uint8ClampedArray(buffer), width, height);
		self.postMessage({ id, ok: true, result, ms: Math.round(performance.now() - t0) });
	} catch (err) {
		self.postMessage({ id, ok: false, error: err?.message || String(err) });
	}
};
