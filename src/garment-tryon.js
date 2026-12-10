// Garment try-on stage: one generated garment worn on the canonical body.
//
// The wardrobe review step uses this to show a freshly made (staged, not yet
// listed) garment the way the closet will: the same parametric base body, the
// same runtime bind (attachGarment rebinds the garment's skin onto the body's
// skeleton), the same skin occlusion. A garment that the bind refuses is
// refused here too, with the bind's own reason, so the person never confirms
// something the editor would then reject.
//
// Four fixed camera sides (front, right, back, left) and two motions (standing
// still, or the shared walk clip retargeted onto the body) let the person check
// fit from every side, at rest and in motion, before adding it to the wardrobe.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { attachGarment, applySkinOcclusion, supportsWardrobe } from './avatar-garment.js';
import { parseClipJSON, retargetClipToObject } from './animation-retarget.js';
import { clampOccludes } from './garment-taxonomy.js';
import { getMeshoptDecoder } from './viewer/internal.js';
import { createRenderer } from './webgl-support.js';
import { EXPOSURE } from './render/standards.js';

export const TRYON_BODY_URL = '/avatars/parametric-base.glb';
export const TRYON_WALK_URL = '/animations/clips/walk.json';
export const TRYON_VIEWS = ['front', 'right', 'back', 'left'];

// The body faces +Z. Each side is the camera's azimuth around the body.
const VIEW_AZIMUTH = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 };

/**
 * Mount a try-on stage in `container`.
 *
 * @param {HTMLElement} container
 * @param {{ glbUrl: string, slot: string, occludes?: string[] }} garment
 * @returns {Promise<{ setView(v: string): void, setMotion(m: 'rest'|'walk'): void,
 *   coverage: number, dispose(): void }>}
 *   Rejects with an Error whose message says why the garment cannot be worn.
 */
export async function mountTryOn(container, { glbUrl, slot, occludes }) {
	const renderer = createRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }, { fallback: container });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = EXPOSURE.neutral;

	const scene = new THREE.Scene();
	const pmrem = new THREE.PMREMGenerator(renderer);
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	const key = new THREE.DirectionalLight(0xffffff, 1.4);
	key.position.set(1.5, 3, 2.5);
	scene.add(key);

	const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
	const controls = new OrbitControls(camera, renderer.domElement);
	controls.enableDamping = true;
	controls.enablePan = false;
	controls.minDistance = 1.2;
	controls.maxDistance = 8;

	const disposeAll = () => {
		controls.dispose();
		pmrem.dispose();
		renderer.dispose();
		renderer.domElement.remove();
	};

	let body;
	let garment;
	let walkClip = null;
	try {
		const loader = new GLTFLoader();
		loader.setMeshoptDecoder(await getMeshoptDecoder());
		[body, garment, walkClip] = await Promise.all([
			loader.loadAsync(TRYON_BODY_URL).catch((err) => {
				throw new Error(`the avatar body did not load (${err?.message || err})`);
			}),
			loader.loadAsync(glbUrl).catch((err) => {
				throw new Error(`the garment file did not load (${err?.message || err})`);
			}),
			loadWalkClip(),
		]);
	} catch (err) {
		disposeAll();
		throw err;
	}

	const root = body.scene;
	if (!supportsWardrobe(root)) {
		disposeAll();
		throw new Error('the avatar body has no humanoid skeleton to dress');
	}
	scene.add(root);
	root.updateMatrixWorld(true);

	const bound = attachGarment(root, garment.scene, { slot });
	if (!bound.ok) {
		disposeAll();
		throw new Error(`it does not bind to the avatar: ${bound.reason}`);
	}
	applySkinOcclusion(root, clampOccludes(slot, occludes || []));

	// Frame the whole body: the garment is judged against it, not on its own.
	const box = new THREE.Box3().setFromObject(root);
	const size = box.getSize(new THREE.Vector3());
	const center = box.getCenter(new THREE.Vector3());
	const distance = (size.y / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.25;
	controls.target.copy(center);

	const mixer = new THREE.AnimationMixer(root);
	let walkAction = null;
	if (walkClip) {
		const result = retargetClipToObject(walkClip, root);
		if (result.clip) walkAction = mixer.clipAction(result.clip);
	}

	container.appendChild(renderer.domElement);
	renderer.domElement.setAttribute('role', 'img');
	renderer.domElement.setAttribute('aria-label', `The ${slot} worn on an avatar`);

	const resize = () => {
		const w = container.clientWidth || 1;
		const h = container.clientHeight || 1;
		renderer.setSize(w, h, false);
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
	};
	const ro = new ResizeObserver(resize);
	ro.observe(container);
	resize();

	const setView = (view) => {
		const az = VIEW_AZIMUTH[view] ?? 0;
		camera.position.set(
			center.x + Math.sin(az) * distance,
			center.y + size.y * 0.05,
			center.z + Math.cos(az) * distance,
		);
		camera.lookAt(center);
		controls.update();
	};
	setView('front');

	const setMotion = (motion) => {
		if (!walkAction) return;
		if (motion === 'walk') {
			walkAction.reset().play();
		} else {
			walkAction.stop();
			mixer.stopAllAction();
			root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); });
		}
	};

	const timer = new THREE.Timer();
	let raf = 0;
	const tick = (now) => {
		raf = requestAnimationFrame(tick);
		timer.update(now);
		mixer.update(timer.getDelta());
		controls.update();
		renderer.render(scene, camera);
	};
	tick();

	return {
		setView,
		setMotion,
		hasWalk: Boolean(walkAction),
		coverage: bound.coverage,
		dispose() {
			cancelAnimationFrame(raf);
			ro.disconnect();
			mixer.stopAllAction();
			bound.detach();
			root.traverse((o) => {
				if (o.isMesh) {
					o.geometry?.dispose();
					for (const m of [].concat(o.material || [])) m.dispose();
				}
			});
			disposeAll();
		},
	};
}

// The shared walk clip, kept in place: its hip translation is dropped so the
// body walks on the spot and stays framed from every side.
async function loadWalkClip() {
	const r = await fetch(TRYON_WALK_URL).catch(() => null);
	if (!r || !r.ok) return null;
	const json = await r.json().catch(() => null);
	if (!json) return null;
	const clip = parseClipJSON(json.clip || json, 'walk');
	clip.tracks = clip.tracks.filter((t) => !/^Hips\.position$/i.test(t.name));
	return clip;
}
