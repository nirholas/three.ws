// Product Shots: render the three conditioning passes for a hero GLB.
//
//   beauty  the product alone, RGBA, transparent everywhere else. The hero lock
//           pastes these exact pixels back over the generated scene.
//   depth   the product plus the blocking geometry of the chosen layout, near is
//           bright and far is black (the depth ControlNet convention).
//   edges   the same scene lit on flat grey, so the worker's Canny pass traces the
//           product silhouette and the blocking geometry.
//
// All three share one camera and one output size, so they register exactly.

import { VIDEO_FORMATS } from '../model-use/lib.js';
import { STAGE } from '../render/standards.js';

// Sizes and their platform hints come from the "Use it anywhere" studio
// (src/model-use/lib.js VIDEO_FORMATS). Pixels are the generation sizes the worker
// accepts (multiples of 8, long side 512 to 1344); 4:5 is added for portrait feeds.
const STUDIO_HINT = Object.fromEntries(VIDEO_FORMATS.map((f) => [f.label, f.hint]));

export const ASPECTS = Object.freeze({
	'1:1': { width: 1024, height: 1024, label: '1:1', hint: STUDIO_HINT['1:1'] },
	'4:5': { width: 896, height: 1120, label: '4:5', hint: 'Portrait feed, product pages' },
	'16:9': { width: 1344, height: 768, label: '16:9', hint: STUDIO_HINT['16:9'] },
	'9:16': { width: 768, height: 1344, label: '9:16', hint: STUDIO_HINT['9:16'] },
});

export const LAYOUTS = Object.freeze({
	tabletop: { label: 'Tabletop', hint: 'A slab surface with a wall behind' },
	podium: { label: 'Podium', hint: 'A round plinth in open space' },
	shelf: { label: 'Shelf', hint: 'A ledge with a back panel' },
	floor: { label: 'Floor', hint: 'A ground plane and a far wall' },
});

const FLAT_GREY = 0x808080;
const FRAME_FILL = 0.62;

export function sizeFor(aspect) {
	const size = ASPECTS[aspect];
	if (!size) throw new Error(`Unknown aspect ratio "${aspect}". Use one of ${Object.keys(ASPECTS).join(', ')}.`);
	return { width: size.width, height: size.height };
}

// An explicit size, for draft renders and tests. Same bounds the worker enforces.
export function checkedSize({ width, height }) {
	const ok = (n) => Number.isInteger(n) && n % 8 === 0;
	if (!ok(width) || !ok(height)) throw new Error('Width and height must be whole multiples of 8.');
	const long = Math.max(width, height);
	if (long < 512 || long > 1344) throw new Error('The long side must be between 512 and 1344 pixels.');
	return { width, height };
}

async function loadGlb(source) {
	const [{ GLTFLoader }, { getDecoders }] = await Promise.all([
		import('three/addons/loaders/GLTFLoader.js'),
		import('../viewer/internal.js'),
	]);
	const { dracoLoader, ktx2Loader, meshoptDecoder } = await getDecoders();
	const loader = new GLTFLoader().setDRACOLoader(dracoLoader).setKTX2Loader(ktx2Loader).setMeshoptDecoder(meshoptDecoder);
	const url = typeof source === 'string' ? source : URL.createObjectURL(source);
	try {
		const gltf = await loader.loadAsync(url);
		return gltf.scene;
	} finally {
		if (typeof source !== 'string') URL.revokeObjectURL(url);
	}
}

// Blocking geometry sized from the product box. It is rendered in the depth and
// edge passes only, never in the beauty pass.
function buildLayout(THREE, layout, box) {
	const size = box.getSize(new THREE.Vector3());
	const centre = box.getCenter(new THREE.Vector3());
	const span = Math.max(size.x, size.z, size.y * 0.8);
	const floorY = box.min.y;
	const group = new THREE.Group();
	const matte = new THREE.MeshStandardMaterial({ color: 0xb8b8b8, roughness: 0.9, metalness: 0 });
	const add = (mesh) => {
		group.add(mesh);
		return mesh;
	};

	if (layout === 'podium') {
		const radius = span * 0.95;
		const plinth = add(new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.08, span * 0.35, 64), matte));
		plinth.position.set(centre.x, floorY - span * 0.175, centre.z);
		const ground = add(new THREE.Mesh(new THREE.PlaneGeometry(span * 40, span * 40), matte));
		ground.rotation.x = -Math.PI / 2;
		ground.position.set(centre.x, floorY - span * 0.35, centre.z);
	} else if (layout === 'shelf') {
		const ledge = add(new THREE.Mesh(new THREE.BoxGeometry(span * 3.2, span * 0.12, span * 1.3), matte));
		ledge.position.set(centre.x, floorY - span * 0.06, centre.z);
		const back = add(new THREE.Mesh(new THREE.BoxGeometry(span * 6, span * 4, span * 0.08), matte));
		back.position.set(centre.x, floorY + span * 1.6, centre.z - span * 0.75);
	} else if (layout === 'floor') {
		const ground = add(new THREE.Mesh(new THREE.PlaneGeometry(span * 40, span * 40), matte));
		ground.rotation.x = -Math.PI / 2;
		ground.position.set(centre.x, floorY, centre.z);
		const wall = add(new THREE.Mesh(new THREE.PlaneGeometry(span * 40, span * 10), matte));
		wall.position.set(centre.x, floorY + span * 4, centre.z - span * 4);
	} else {
		const slab = add(new THREE.Mesh(new THREE.BoxGeometry(span * 4, span * 0.18, span * 2.4), matte));
		slab.position.set(centre.x, floorY - span * 0.09, centre.z + span * 0.2);
		const wall = add(new THREE.Mesh(new THREE.PlaneGeometry(span * 10, span * 6), matte));
		wall.position.set(centre.x, floorY + span * 2.2, centre.z - span * 1.2);
	}
	return group;
}

function addStudioLights(THREE, scene) {
	scene.add(new THREE.HemisphereLight(0xffffff, 0x555560, 1.1));
	const key = new THREE.DirectionalLight(0xffffff, 2.4);
	key.position.set(3, 5, 4);
	scene.add(key);
	const rim = new THREE.DirectionalLight(0xffffff, 0.9);
	rim.position.set(-4, 3, -3);
	scene.add(rim);
}

function frameCamera(THREE, camera, box, yawDeg, elevationDeg) {
	const size = box.getSize(new THREE.Vector3());
	const centre = box.getCenter(new THREE.Vector3());
	const radius = Math.max(size.x, size.y, size.z) * 0.5 || 0.5;
	const vFov = THREE.MathUtils.degToRad(camera.fov);
	const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
	const fit = Math.min(vFov, hFov);
	const distance = (radius / Math.sin(fit / 2)) / FRAME_FILL / 1.6;
	const yaw = THREE.MathUtils.degToRad(yawDeg);
	const el = THREE.MathUtils.degToRad(elevationDeg);
	camera.position.set(
		centre.x + Math.sin(yaw) * Math.cos(el) * distance,
		centre.y + Math.sin(el) * distance,
		centre.z + Math.cos(yaw) * Math.cos(el) * distance,
	);
	camera.lookAt(centre);
	return { distance, centre };
}

function canvasToBlob(canvas) {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The render could not be encoded as PNG.'))), 'image/png');
	});
}

/**
 * Render the three passes.
 * @param {{ source: string|Blob, aspect?: string, size?: {width:number,height:number}, layout?: string, yaw?: number, elevation?: number }} options
 * @returns {Promise<{ width:number, height:number, beauty:Blob, depth:Blob, edges:Blob }>}
 */
export async function renderPasses({ source, aspect = '1:1', size, layout = 'tabletop', yaw = 25, elevation = 14 }) {
	if (!LAYOUTS[layout]) throw new Error(`Unknown layout "${layout}". Use one of ${Object.keys(LAYOUTS).join(', ')}.`);
	const { width, height } = size ? checkedSize(size) : sizeFor(aspect);
	const THREE = await import('three');
	const product = await loadGlb(source);

	const productBox = new THREE.Box3().setFromObject(product);
	if (productBox.isEmpty()) throw new Error('This model has no visible geometry to place.');

	const renderer = (await import('../webgl-support.js')).createRenderer({ antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
	renderer.setPixelRatio(1);
	renderer.setSize(width, height, false);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.NoToneMapping;

	const camera = new THREE.PerspectiveCamera(30, width / height, 0.01, 1000);
	frameCamera(THREE, camera, productBox, yaw, elevation);

	const blocking = buildLayout(THREE, layout, productBox);
	const scene = new THREE.Scene();
	addStudioLights(THREE, scene);
	scene.add(product);

	try {
		// Beauty: product only on transparent.
		renderer.setClearColor(0x000000, 0);
		renderer.render(scene, camera);
		const beauty = await canvasToBlob(renderer.domElement);

		// Depth and edges see the product and the blocking geometry together.
		scene.add(blocking);
		const productCorners = [];
		for (const x of [productBox.min.x, productBox.max.x]) {
			for (const y of [productBox.min.y, productBox.max.y]) {
				for (const z of [productBox.min.z, productBox.max.z]) productCorners.push(new THREE.Vector3(x, y, z));
			}
		}
		// Depth range hugs the product with headroom for what sits behind it, so
		// the product keeps the bright end of the ramp instead of a sliver of it.
		let near = Infinity;
		let far = 0;
		for (const c of productCorners) {
			const d = c.distanceTo(camera.position);
			near = Math.min(near, d);
			far = Math.max(far, d);
		}
		const backPad = (far - near) * 2.5 + 0.1;
		camera.near = Math.max(0.01, near * 0.9);
		camera.far = far + backPad;
		camera.updateProjectionMatrix();

		renderer.setClearColor(STAGE.black, 1);
		scene.overrideMaterial = new THREE.MeshDepthMaterial();
		renderer.render(scene, camera);
		const depth = await canvasToBlob(renderer.domElement);
		scene.overrideMaterial = null;

		renderer.setClearColor(FLAT_GREY, 1);
		renderer.render(scene, camera);
		const edges = await canvasToBlob(renderer.domElement);

		return { width, height, beauty, depth, edges };
	} finally {
		renderer.dispose();
		blocking.traverse((o) => {
			if (o.geometry) o.geometry.dispose();
		});
	}
}

export function blobToBase64(blob) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(',')[1]);
		reader.onerror = () => reject(reader.error || new Error('could not read the render'));
		reader.readAsDataURL(blob);
	});
}
