// Turn the file a person has into the GLB the print pipeline reads, in their
// browser: STL and 3MF from other 3D-print sites, OBJ and PLY from phone scan
// apps. The loaders are only fetched when a file of that kind is picked.
//
// STL and 3MF are millimetres with Z up. OBJ and PLY carry no unit, so a model
// under 10 units across is read as metres and a larger one as millimetres; the
// size box on the page shows the result and corrects a wrong guess.

export const MODEL_EXTENSIONS = Object.freeze(['glb', 'stl', '3mf', 'obj', 'ply']);
const METRES_UNDER = 10;

export const extensionOf = (name) => (/\.([a-z0-9]+)$/i.exec(String(name || ''))?.[1] || '').toLowerCase();

const PARSERS = {
	stl: async (bytes) => new (await import('three/addons/loaders/STLLoader.js')).STLLoader().parse(bytes),
	ply: async (bytes) => new (await import('three/addons/loaders/PLYLoader.js')).PLYLoader().parse(bytes),
	'3mf': async (bytes) => new (await import('three/addons/loaders/3MFLoader.js')).ThreeMFLoader().parse(bytes),
	obj: async (bytes) => new (await import('three/addons/loaders/OBJLoader.js')).OBJLoader().parse(new TextDecoder().decode(bytes)),
};

/** @returns {Promise<ArrayBuffer>} a self-contained GLB, metres, Y up */
export async function modelToGlb(name, bytes) {
	const ext = extensionOf(name);
	if (ext === 'glb') return bytes;
	if (!Object.hasOwn(PARSERS, ext)) {
		throw new Error(`That file type is not supported. Use ${MODEL_EXTENSIONS.map((e) => e.toUpperCase()).join(', ')}.`);
	}
	const THREE = await import('three');
	let parsed;
	try {
		parsed = await PARSERS[ext](bytes);
	} catch {
		throw new Error(`This ${ext.toUpperCase()} file could not be read. It may be damaged or incomplete.`);
	}

	const root = new THREE.Group();
	const material = new THREE.MeshStandardMaterial({ color: 0xc8c8cc, roughness: 0.7, metalness: 0 });
	const source = parsed.isBufferGeometry ? new THREE.Mesh(parsed, material) : parsed;
	source.updateMatrixWorld(true);
	source.traverse((node) => {
		if (!node.isMesh || !node.geometry.getAttribute('position')?.count) return;
		// A PLY without faces is a point cloud: there is no surface to print.
		if (ext === 'ply' && !node.geometry.index) return;
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', node.geometry.getAttribute('position').clone());
		if (node.geometry.index) geometry.setIndex(node.geometry.index.clone());
		geometry.applyMatrix4(node.matrixWorld);
		geometry.computeVertexNormals();
		root.add(new THREE.Mesh(geometry, material));
	});
	if (!root.children.length) {
		throw new Error(
			ext === 'ply'
				? 'This scan is a point cloud with no surface. Export it as a mesh from your scan app, then try again.'
				: 'This file has no 3D surface in it.',
		);
	}

	const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
	const zUp = ext === 'stl' || ext === '3mf';
	if (zUp || Math.max(size.x, size.y, size.z) >= METRES_UNDER) root.scale.setScalar(0.001);
	if (zUp) root.rotation.x = -Math.PI / 2;
	root.updateMatrixWorld(true);
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	return new GLTFExporter().parseAsync(root, { binary: true });
}
