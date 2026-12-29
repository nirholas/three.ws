// The viewer's side of splat avatars, kept out of src/viewer.js so the viewer
// only needs three small hooks: convert a .gvrm URL before loading, mount the
// splat body after setContent, and dispose it in clear().

import { attachSplatAvatar } from './runtime.js';

// Morph targets that carry mouth opening on our avatars, strongest first.
const MOUTH_MORPHS = ['jawOpen', 'viseme_aa', 'mouthOpen', 'aa'];

/**
 * Fetch a .gvrm and convert it to a splat-avatar GLB in a worker.
 * @param {string} url
 * @returns {Promise<{ url: string, report: object, revoke: () => void }>} a blob URL GLTFLoader can open
 */
export async function gvrmToGlbUrl(url) {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`Could not download the splat avatar (${res.status} ${res.statusText || 'error'}).`);
	const bytes = await res.arrayBuffer();
	const worker = new Worker(new URL('./gvrm-worker.js', import.meta.url), { type: 'module' });
	try {
		const result = await new Promise((resolve, reject) => {
			worker.onmessage = (e) => (e.data.error ? reject(new Error(e.data.error)) : resolve(e.data));
			worker.onerror = (e) => reject(new Error(e.message || 'the .gvrm converter failed to start'));
			worker.postMessage({ id: 1, bytes, source: { name: url.split(/[?#]/)[0].split('/').pop(), url } }, [bytes]);
		});
		const blobUrl = URL.createObjectURL(new Blob([result.glb], { type: 'model/gltf-binary' }));
		return { url: blobUrl, report: result.report, revoke: () => URL.revokeObjectURL(blobUrl) };
	} finally {
		worker.terminate();
	}
}

/**
 * Mount the splat body of a loaded splat-avatar GLB on a Viewer.
 *
 * @param {import('../viewer.js').Viewer} viewer
 * @param {object} gltf GLTFLoader result already passed to viewer.setContent
 * @returns {Promise<{ runtime: import('./runtime.js').SplatAvatarRuntime, dispose: () => void }>}
 */
export async function mountSplatAvatar(viewer, gltf) {
	const runtime = await attachSplatAvatar(gltf, {
		renderer: viewer.renderer,
		stage: viewer.scene,
		lowPower: !!viewer._lowPower,
		onDirty: () => viewer.invalidate(),
	});
	const mouthSources = runtime.hasJaw ? findMouthMorphs(gltf.scene) : [];
	const hook = () => {
		if (mouthSources.length) {
			let open = 0;
			for (const [mesh, index] of mouthSources) open = Math.max(open, mesh.morphTargetInfluences[index] || 0);
			runtime.setMouthOpen(open);
		}
		runtime.update();
	};
	viewer._afterAnimateHooks ||= [];
	viewer._afterAnimateHooks.push(hook);
	const onCanvasReplaced = () => runtime.setRenderer(viewer.renderer);
	viewer.el?.addEventListener('viewer-canvas-replaced', onCanvasReplaced);
	hook();
	viewer.invalidate();
	return {
		runtime,
		dispose() {
			const i = viewer._afterAnimateHooks?.indexOf(hook) ?? -1;
			if (i > -1) viewer._afterAnimateHooks.splice(i, 1);
			viewer.el?.removeEventListener('viewer-canvas-replaced', onCanvasReplaced);
			runtime.dispose();
			viewer.invalidate();
		},
	};
}

function findMouthMorphs(root) {
	const out = [];
	root.traverse((o) => {
		if (!o.isMesh || !o.morphTargetDictionary || !o.morphTargetInfluences) return;
		for (const name of MOUTH_MORPHS) {
			const index = o.morphTargetDictionary[name];
			if (index != null) {
				out.push([o, index]);
				break;
			}
		}
	});
	return out;
}
