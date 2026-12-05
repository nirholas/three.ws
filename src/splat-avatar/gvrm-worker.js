// Module worker: converts a .gvrm into a three.ws splat-avatar GLB off the main
// thread (the pose replay and per-splat work take a few seconds for ~100k
// splats, which would freeze the page if run inline).

import { convertGvrmToSplatAvatar } from './gvrm.js';

self.onmessage = (event) => {
	const { id, bytes, source } = event.data || {};
	try {
		const { glb, report } = convertGvrmToSplatAvatar(bytes, { source });
		self.postMessage({ id, glb, report }, [glb]);
	} catch (err) {
		self.postMessage({ id, error: err?.message || String(err) });
	}
};
