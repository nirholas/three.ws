// model-view.js: render a finished GLB inside the popup with three.js, bundled
// into the extension (no remote code). The model is framed to fit, lit with a
// neutral room environment so PBR materials read correctly, and slowly turns
// until the person drags it, unless they prefer reduced motion. Meshopt-compressed GLBs decode in place.
// Call mountModel with a container element and a GLB link; it returns a
// dispose function that frees the GPU context.

import {
	ACESFilmicToneMapping,
	Box3,
	Color,
	PerspectiveCamera,
	PMREMGenerator,
	SRGBColorSpace,
	Scene,
	Vector3,
	WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

function status(container, text, tone) {
	let note = container.querySelector('.viewer-note');
	if (!note) {
		note = document.createElement('p');
		note.className = 'viewer-note';
		note.setAttribute('role', 'status');
		container.append(note);
	}
	note.textContent = text;
	note.dataset.tone = tone || '';
	note.hidden = !text;
}

export function mountModel(container, glbUrl, { onError } = {}) {
	container.classList.add('loading');
	status(container, 'Loading the model...');

	let renderer;
	try {
		renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
	} catch {
		container.classList.remove('loading');
		status(container, 'This browser has 3D graphics turned off. Download the GLB or open it on three.ws instead.', 'warn');
		onError?.('webgl');
		return () => {};
	}
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
	renderer.outputColorSpace = SRGBColorSpace;
	renderer.toneMapping = ACESFilmicToneMapping;
	const canvas = renderer.domElement;
	canvas.setAttribute('aria-label', 'Drag to rotate the model, scroll to zoom');
	canvas.tabIndex = 0;
	container.prepend(canvas);

	const scene = new Scene();
	scene.background = new Color(0x0e1014);
	const pmrem = new PMREMGenerator(renderer);
	const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	scene.environment = envTexture;

	const camera = new PerspectiveCamera(40, 1, 0.01, 1000);
	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = true;
	controls.autoRotate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	controls.autoRotateSpeed = 1.6;
	controls.enablePan = false;
	controls.addEventListener('start', () => (controls.autoRotate = false));

	function resize() {
		const w = container.clientWidth || 1;
		const h = container.clientHeight || 1;
		renderer.setSize(w, h, false);
		canvas.style.width = '100%';
		canvas.style.height = '100%';
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
	}
	const observer = new ResizeObserver(resize);
	observer.observe(container);
	resize();

	let disposed = false;
	renderer.setAnimationLoop(() => {
		controls.update();
		renderer.render(scene, camera);
	});

	const loader = new GLTFLoader();
	loader.setMeshoptDecoder(MeshoptDecoder);
	loader.load(
		glbUrl,
		(gltf) => {
			if (disposed) return;
			const model = gltf.scene;
			const box = new Box3().setFromObject(model);
			const size = box.getSize(new Vector3());
			const center = box.getCenter(new Vector3());
			model.position.sub(center);
			scene.add(model);
			// The bounding sphere stays in view from every side.
			const radius = size.length() / 2 || 1;
			const distance = (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.05;
			camera.position.set(distance * 0.6, distance * 0.35, distance * 0.75);
			camera.near = distance / 100;
			camera.far = distance * 100;
			camera.updateProjectionMatrix();
			controls.target.set(0, 0, 0);
			controls.minDistance = distance * 0.3;
			controls.maxDistance = distance * 4;
			controls.update();
			container.classList.remove('loading');
			status(container, '');
		},
		(event) => {
			if (disposed || !event.total) return;
			status(container, `Loading the model... ${Math.round((event.loaded / event.total) * 100)}%`);
		},
		() => {
			if (disposed) return;
			container.classList.remove('loading');
			status(container, 'The model could not be loaded here. Download the GLB or open it on three.ws.', 'warn');
			onError?.('load');
		},
	);

	return function dispose() {
		disposed = true;
		observer.disconnect();
		renderer.setAnimationLoop(null);
		controls.dispose();
		scene.traverse((obj) => {
			obj.geometry?.dispose?.();
			const materials = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
			for (const m of materials) {
				for (const value of Object.values(m)) if (value?.isTexture) value.dispose();
				m.dispose();
			}
		});
		envTexture.dispose();
		pmrem.dispose();
		renderer.dispose();
		renderer.forceContextLoss();
		canvas.remove();
	};
}
