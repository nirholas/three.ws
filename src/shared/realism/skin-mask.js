/**
 * Skin, eye and hair classification shared by every render-realism feature.
 *
 * The regexes live in ../avatar-material-realism.js and are used here as-is
 * (never copied), so a material that the base pass treats as skin is also skin
 * to the scattering pass. New avatar sources name their materials to match.
 *
 * Skin meshes are additionally put on `SKIN_MASK_LAYER`. The scattering pass
 * renders only that layer into its mask target, so the mask costs the skin
 * geometry alone and deforms with skinning and morph targets for free.
 */

import {
	SKIN_NAME_RE,
	WOLF3D_SKIN_RE,
	EYE_NAME_RE,
	HAIR_NAME_RE,
	TEETH_NAME_RE,
	classifyAvatarNode,
} from '../avatar-material-realism.js';

export { SKIN_NAME_RE, WOLF3D_SKIN_RE, EYE_NAME_RE, HAIR_NAME_RE, TEETH_NAME_RE };

/** three.js layer (0 to 31) skin meshes join. Layer 0 is the default scene layer; 10 is unused elsewhere in src/. */
export const SKIN_MASK_LAYER = 10;

function classOf(material, mesh) {
	return classifyAvatarNode({ name: mesh?.name || '', material });
}

export function isSkinMaterial(material, mesh) {
	return classOf(material, mesh) === 'skin';
}

export function isEyeMaterial(material, mesh) {
	return classOf(material, mesh) === 'eye';
}

export function isHairMaterial(material, mesh) {
	return classOf(material, mesh) === 'hair';
}

function materialsOf(mesh) {
	const m = mesh.material;
	return (Array.isArray(m) ? m : [m]).filter(Boolean);
}

/**
 * Put every skin mesh under `root` on SKIN_MASK_LAYER and mark its skin
 * materials with `userData.realism = { class: 'skin' }`.
 *
 * A mesh that mixes skin and non-skin material slots joins the layer whole;
 * avatar exporters split skin, eyes and hair into separate primitives, so this
 * is rare in practice.
 *
 * @param {import('three').Object3D} root
 * @returns {{ meshes: import('three').Mesh[], materials: import('three').Material[] }}
 */
export function tagSkinMeshes(root) {
	const meshes = [];
	const materials = [];
	if (!root || typeof root.traverse !== 'function') return { meshes, materials };
	root.traverse((node) => {
		if (!node.isMesh || !node.material) return;
		const skin = materialsOf(node).filter((m) => isSkinMaterial(m, node));
		if (!skin.length) return;
		node.layers.enable(SKIN_MASK_LAYER);
		meshes.push(node);
		for (const m of skin) {
			m.userData.realism = { ...m.userData.realism, class: 'skin' };
			materials.push(m);
		}
	});
	return { meshes, materials };
}

/** Undo tagSkinMeshes for `root` (leaves layer 0 and every other layer alone). */
export function untagSkinMeshes(root) {
	if (!root || typeof root.traverse !== 'function') return;
	root.traverse((node) => {
		if (!node.isMesh) return;
		node.layers.disable(SKIN_MASK_LAYER);
		for (const m of materialsOf(node)) {
			if (m.userData?.realism?.class === 'skin') delete m.userData.realism;
		}
	});
}

/** True when `root` holds at least one tagged skin mesh. */
export function hasSkinMeshes(root) {
	let found = false;
	root?.traverse?.((node) => {
		if (!found && node.isMesh && node.layers.isEnabled(SKIN_MASK_LAYER)) found = true;
	});
	return found;
}
