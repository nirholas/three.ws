// The Refine geometry engine, loaded on demand.
//
// Refine (src/forge-refine.js and its forge-studio copy) parses a finished GLB
// with three's GLTFLoader, runs the passes in shared/mesh-refine.js and writes
// the result back out with GLTFExporter. All of that is three.js, and the Forge
// landing state has no model to refine, so importing it statically put the
// whole three-core chunk (182 KB gzipped) on the page's first load. Callers now
// ask for the engine when a model appears or a preset is pressed, and the chunk
// downloads then.
//
// One engine per page: the first call starts the import, later calls share it.
// A failed import (a dropped connection, a deploy that replaced the chunk) is
// forgotten, so the next press of a preset tries again instead of failing for
// the rest of the visit.

let pending = null;

async function build() {
	const [{ GLTFLoader }, { GLTFExporter }, { getMeshoptDecoder }, { refineScene }] = await Promise.all([
		import('three/addons/loaders/GLTFLoader.js'),
		import('three/addons/exporters/GLTFExporter.js'),
		import('../viewer/internal.js'),
		import('./mesh-refine.js'),
	]);
	const loader = new GLTFLoader();
	// three.ws GLBs may carry EXT_meshopt_compression: the decoder must be set
	// before the first parse.
	loader.setMeshoptDecoder(await getMeshoptDecoder());
	const exporter = new GLTFExporter();
	return {
		refineScene,
		/** Parse GLB bytes into a glTF result. The caller passes a copy it can spare. */
		parseGlb: (arrayBuffer) =>
			new Promise((resolve, reject) => {
				loader.parse(arrayBuffer, '', resolve, reject);
			}),
		/** Write a scene back out as binary GLB bytes. */
		exportGlb: (scene) =>
			new Promise((resolve, reject) => {
				exporter.parse(scene, resolve, reject, { binary: true });
			}),
	};
}

/** Resolve the Refine engine, importing it on the first call. */
export function loadRefineEngine() {
	if (!pending) {
		pending = build().catch((err) => {
			pending = null;
			throw err;
		});
	}
	return pending;
}
