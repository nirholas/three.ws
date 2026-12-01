// Cheap gate in front of src/khr-variants.js.
//
// Building a variant controller re-reads the whole GLB through glTF-Transform
// (about 280 KB of library code, plus a second full parse of the model), and
// almost no model declares KHR_materials_variants. GLTFLoader has already
// parsed the JSON chunk, so the declaration can be read from there for free,
// and the heavy module is only fetched for a model that actually uses it.

export const KHR_MATERIALS_VARIANTS = 'KHR_materials_variants';

/**
 * Whether a GLTFLoader result declares KHR_materials_variants.
 * @param {{ parser?: { json?: { extensionsUsed?: unknown } } } | null | undefined} gltf
 * @returns {boolean}
 */
export function declaresMaterialVariants(gltf) {
	const used = gltf?.parser?.json?.extensionsUsed;
	return Array.isArray(used) && used.includes(KHR_MATERIALS_VARIANTS);
}
