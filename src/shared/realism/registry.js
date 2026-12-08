/**
 * Registry of per-material realism features.
 *
 * A feature module exports a plain descriptor and `features.js` registers it
 * with one line. The viewer calls `applyRealismFeatures(root, options, ctx)`
 * after the base material pass on every avatar load, whenever the realism
 * options change and when the renderer backend changes under a loaded avatar,
 * so a feature never has to know about the viewer. On a backend change every
 * feature is removed first (restoring swapped slots), then applied afresh.
 *
 *   {
 *     id:       'skin-translucency'      unique, also the patch id it installs
 *     key:      'sss'                    the realism option that switches it
 *     classes:  ['skin']                 'skin' | 'eye' | 'hair' | 'teeth'
 *     backends: ['webgl']                which renderer backends can run it
 *     apply(material, mesh, ctx)         install (use addMaterialPatch)
 *     remove(material, mesh)             undo (use removeMaterialPatch)
 *   }
 */

import { classifyAvatarNode } from '../avatar-material-realism.js';

const features = new Map();
// root -> the backend its features were last applied for. A WebGPU device loss
// moves a loaded avatar onto WebGL2 (Viewer._fallBackToWebGL): the slots the
// WebGPU features swapped for node materials must come back first.
const appliedBackend = new WeakMap();

export function registerRealismFeature(feature) {
	if (!feature?.id || !feature.key || typeof feature.apply !== 'function') {
		throw new TypeError('registerRealismFeature needs { id, key, apply }');
	}
	features.set(feature.id, {
		classes: ['skin'],
		backends: ['webgl'],
		remove: null,
		...feature,
	});
}

export function listRealismFeatures() {
	return [...features.values()];
}

/**
 * @param {import('three').Object3D} root
 * @param {Record<string, boolean>} options resolved realism options
 * @param {{ backend?: string }} [ctx]
 * @returns {number} how many (material, feature) applications ran
 */
export function applyRealismFeatures(root, options, ctx = {}) {
	// Splat avatars (userData.splatAvatar) render through Spark: skip every pass.
	if (!root || typeof root.traverse !== 'function' || root.userData?.splatAvatar) return 0;
	const backend = ctx.backend || 'webgl';
	const previous = appliedBackend.get(root);
	if (previous && previous !== backend) applyRealismFeatures(root, {}, { ...ctx, backend: previous });
	appliedBackend.set(root, backend);
	let applied = 0;
	root.traverse((node) => {
		if (!node.isMesh || !node.material) return;
		const mats = Array.isArray(node.material) ? node.material : [node.material];
		for (const material of mats) {
			if (!material) continue;
			const cls = classifyAvatarNode({ name: node.name, material });
			if (!cls) continue;
			for (const f of features.values()) {
				if (!f.classes.includes(cls)) continue;
				const on = options?.[f.key] && f.backends.includes(backend);
				if (on) {
					f.apply(material, node, { ...ctx, backend, options });
					applied++;
				} else {
					f.remove?.(material, node);
				}
			}
		}
	});
	return applied;
}
