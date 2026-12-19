// Web Worker that runs a Recast bake off the main thread (bake.js sends any
// bake estimated over ~50 ms here). Input and output are flat typed arrays,
// transferred, never copied.
//
// in:  { id, positions: Float32Array, indices: Uint32Array, params }
// out: { id, ok: true, bytes, debug: { positions, indices }, stats }
//    | { id, ok: false, code, message }

import { bakeArrays } from './bake-core.js';

self.onmessage = async (event) => {
	const { id, positions, indices, params } = event.data || {};
	try {
		const result = await bakeArrays(positions, indices, params);
		// The live Detour object cannot cross threads; the main thread re-imports
		// the bytes, which is what loadNavmesh() does for a saved scene anyway.
		result.navMesh.destroy();
		self.postMessage(
			{ id, ok: true, bytes: result.bytes, debug: result.debug, stats: result.stats },
			[result.bytes.buffer, result.debug.positions.buffer, result.debug.indices.buffer],
		);
	} catch (err) {
		self.postMessage({ id, ok: false, code: err?.code || 'bake_failed', message: err?.message || String(err) });
	}
};
