/**
 * Chainable material patches.
 *
 * three.js allows one `onBeforeCompile` and one `customProgramCacheKey` per
 * material. Several realism features (skin translucency, skin detail, eye
 * parallax, hair anisotropy) each need to patch the same MeshPhysicalMaterial,
 * so they register through here instead of assigning those two hooks directly.
 *
 * `addMaterialPatch` installs one composed `onBeforeCompile` the first time it
 * is called on a material. The composed hook runs whatever `onBeforeCompile`
 * the material already had, then every registered patch in registration order.
 * `customProgramCacheKey` is composed the same way, so two materials that carry
 * different patch sets never share a compiled program.
 */

const STATE = Symbol.for('three.ws.realism.patches');

function stateOf(material) {
	return material[STATE] || null;
}

function install(material) {
	const prevCompile = material.onBeforeCompile;
	const prevKey = material.customProgramCacheKey;
	const state = { patches: new Map(), prevCompile, prevKey };
	material[STATE] = state;

	material.onBeforeCompile = function composedBeforeCompile(shader, renderer) {
		state.prevCompile?.call(this, shader, renderer);
		for (const patch of state.patches.values()) patch.apply(shader, renderer);
	};
	material.customProgramCacheKey = function composedCacheKey() {
		const parts = [state.prevKey ? String(state.prevKey.call(this)) : ''];
		for (const patch of state.patches.values()) parts.push(patch.key);
		return parts.join('|');
	};
	return state;
}

/**
 * Add (or replace, by id) a shader patch on `material`.
 *
 * @param {import('three').Material} material
 * @param {{ id: string, key: string, apply: (shader: object, renderer?: object) => void }} patch
 *   `key` is this patch's contribution to the program cache key. It must
 *   change whenever the patch would emit different GLSL.
 * @returns {boolean} true when the material needs a recompile (something changed).
 */
export function addMaterialPatch(material, patch) {
	if (!material || !patch?.id || typeof patch.apply !== 'function') return false;
	const state = stateOf(material) || install(material);
	const existing = state.patches.get(patch.id);
	if (existing && existing.key === patch.key && existing.apply === patch.apply) return false;
	state.patches.set(patch.id, { id: patch.id, key: patch.key || patch.id, apply: patch.apply });
	material.needsUpdate = true;
	return true;
}

/** Remove a patch by id. Returns true when it was present. */
export function removeMaterialPatch(material, id) {
	const state = material ? stateOf(material) : null;
	if (!state || !state.patches.delete(id)) return false;
	material.needsUpdate = true;
	return true;
}

export function hasMaterialPatch(material, id) {
	return !!stateOf(material)?.patches.has(id);
}

/** Ids of the patches on `material`, in application order. */
export function listMaterialPatches(material) {
	const state = stateOf(material);
	return state ? [...state.patches.keys()] : [];
}
