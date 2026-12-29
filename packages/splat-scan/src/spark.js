// Spark is loaded on first use, so the parts of this package that only do
// maths never pull a renderer in.

/** Extensions prepareScan accepts for files whose first bytes do not identify them. */
export const SPLAT_EXTENSIONS = Object.freeze(['.ply', '.spz', '.splat', '.sog']);

/** @returns {Promise<typeof import('@sparkjsdev/spark')>} */
export function loadSpark() {
	return import('@sparkjsdev/spark');
}
