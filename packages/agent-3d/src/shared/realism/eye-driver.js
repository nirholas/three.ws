/**
 * Per-frame inputs for the eye shader, shared by the WebGL2 patch and its TSL twin.
 *
 * Each draw of an eye mesh needs two things the material cannot know:
 *   blink  0..1, the avatar's eyeBlinkLeft / eyeBlinkRight morph weight
 *   up     the head's up direction in view space (lids lie across the eyeball
 *          relative to the head, not the world, and not the rotating eye bone)
 *
 * `createEyeDriver` hooks the mesh's `onBeforeRender`, which three.js calls
 * right before it draws the mesh, and writes both into the supplied
 * `{ value }` uniform holders. It chains any existing `onBeforeRender` and
 * restores it on `dispose`.
 *
 * Blink weights are read from every mesh under the avatar root that has an
 * `eyeBlink*` morph target (wolf3d eyes carry their own; the parametric and MHR
 * templates keep the blink on the head mesh). `hasLid` reports whether any such
 * morph exists: only then does the avatar have a lid region worth a wet line.
 */

import { Vector3 } from 'three';

const HEAD_BONE_RE = /(^|[:_\s.-])head$/i;
const WORLD_UP = new Vector3(0, 1, 0);

function topAncestor(node) {
	let n = node;
	while (n.parent && !n.parent.isScene) n = n.parent;
	return n;
}

function blinkKeyFor(mesh) {
	const name = `${mesh.name || ''} ${mesh.material?.name || ''}`;
	if (/left/i.test(name)) return ['eyeBlinkLeft'];
	if (/right/i.test(name)) return ['eyeBlinkRight'];
	return ['eyeBlinkLeft', 'eyeBlinkRight'];
}

function findBlinkSources(root) {
	const sources = [];
	root.traverse((node) => {
		const dict = node.isMesh ? node.morphTargetDictionary : null;
		if (!dict) return;
		const keys = ['eyeBlinkLeft', 'eyeBlinkRight'].filter((k) => k in dict);
		if (keys.length) sources.push(node);
	});
	return sources;
}

function findHeadBone(mesh) {
	const bones = mesh.skeleton?.bones;
	if (bones) {
		const bone = bones.find((b) => HEAD_BONE_RE.test(b.name));
		if (bone) return bone;
	}
	let found = null;
	topAncestor(mesh).traverse((n) => {
		if (!found && n.isBone && HEAD_BONE_RE.test(n.name)) found = n;
	});
	return found;
}

/**
 * @param {import('three').Mesh} mesh the eye mesh
 * @param {{ blink: { value: number }, up: { value: import('three').Vector3 } }} uniforms
 * @returns {{ hasLid: boolean, dispose: () => void }}
 */
export function createEyeDriver(mesh, uniforms) {
	const root = topAncestor(mesh);
	const sources = findBlinkSources(root);
	const keys = blinkKeyFor(mesh);
	const head = findHeadBone(mesh);
	const previous = mesh.onBeforeRender;
	const up = new Vector3();
	const rootUp = new Vector3();
	const headUp = new Vector3();

	function onBeforeRender(renderer, scene, camera, geometry, material, group) {
		previous?.call(this, renderer, scene, camera, geometry, material, group);

		let blink = 0;
		for (const src of sources) {
			for (const k of keys) {
				const i = src.morphTargetDictionary[k];
				if (i !== undefined) blink = Math.max(blink, src.morphTargetInfluences?.[i] || 0);
			}
		}
		uniforms.blink.value = Math.min(1, Math.max(0, blink));

		// Head up in world space: the head bone's Y axis while it stays near the
		// avatar's own up (rigs differ in bone axes), else the avatar root's up.
		// The renderer has updated every world matrix before it calls this hook,
		// and it runs once per eye per scene pass, so it allocates nothing.
		rootUp.copy(WORLD_UP).transformDirection(root.matrixWorld);
		up.copy(rootUp);
		if (head) {
			headUp.copy(WORLD_UP).transformDirection(head.matrixWorld);
			if (headUp.dot(rootUp) > 0.6) up.copy(headUp);
		}
		uniforms.up.value.copy(up.transformDirection(camera.matrixWorldInverse));
	}

	mesh.onBeforeRender = onBeforeRender;
	return {
		hasLid: sources.length > 0,
		dispose() {
			if (mesh.onBeforeRender === onBeforeRender) mesh.onBeforeRender = previous;
		},
	};
}
