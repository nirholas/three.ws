// The 3D half of Motion Studio (/motion): a lit stage, a rigged avatar, and a
// mixer that plays a compiled Motion Score clip on it.
//
// It reuses the platform's own pieces instead of loading anything itself: the
// studio look and render loop from src/render, the meshopt decoder the other
// avatar pages use, the bone canonicalizer, and the retargeter that maps the
// solver's canonical bone names onto whatever rig the visitor picked. The page
// logic (src/motion-studio.js) never touches three.js, so everything about the
// score, the API and the export works even when WebGL does not.

import {
	AnimationMixer,
	Box3,
	Color,
	GridHelper,
	Group,
	HemisphereLight,
	DirectionalLight,
	LoopOnce,
	LoopRepeat,
	PerspectiveCamera,
	Scene,
	Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { applyStudioLook, createRenderLoop } from './render/index.js';
import { canonicalizeGLBBones } from './glb-canonicalize.js';
import {
	canonicalNodeMapFromObject,
	clipHipBaselineY,
	hipGroundLocalY,
	hipRestLocalHeight,
	parseClipJSON,
	retargetClipToObject,
} from './animation-retarget.js';
import { getMeshoptDecoder } from './viewer/internal.js';
import { createRenderer } from './webgl-support.js';

/** Fraction of the avatar's height the camera looks at (chest, not feet). */
const TARGET_HEIGHT_FRACTION = 0.52;
/** Fraction of a clip's tracks a rig must share before the motion is worth playing. */
const MIN_COVERAGE = 0.3;

/**
 * @typedef {object} MotionStage
 * @property {(url: string) => Promise<void>} setRig  load (or reuse) an avatar and rebind the clip to it
 * @property {(clipJson: object) => { duration: number, coverage: number }} setClip
 * @property {(playing?: boolean) => boolean} play     resolves to whether it is playing now
 * @property {() => void} pause
 * @property {(seconds: number) => void} seek
 * @property {(on: boolean) => void} setLoop
 * @property {(factor: number) => void} setSpeed
 * @property {() => { time: number, duration: number, playing: boolean }} state
 * @property {() => void} dispose
 */

/**
 * @param {HTMLElement} host  element the canvas is appended to
 * @param {{ onTick?: (t: { time: number, duration: number, playing: boolean }) => void, onEnd?: () => void }} [hooks]
 * @returns {Promise<MotionStage>}
 */
export async function createMotionStage(host, hooks = {}) {
	const renderer = createRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }, { fallback: host });
	renderer.setClearColor(new Color(0x000000), 0);
	renderer.domElement.setAttribute('role', 'img');
	renderer.domElement.setAttribute('aria-label', '3D avatar performing the motion');
	renderer.domElement.style.display = 'block';
	renderer.domElement.style.width = '100%';
	renderer.domElement.style.height = '100%';
	host.appendChild(renderer.domElement);

	const scene = new Scene();
	const undoLook = applyStudioLook(renderer, scene, { environmentIntensity: 0.7 });
	scene.add(new HemisphereLight(0xffffff, 0x445066, 0.9));
	const key = new DirectionalLight(0xffffff, 1.5);
	key.position.set(2, 4, 3);
	scene.add(key);

	const grid = new GridHelper(40, 40, 0x34d399, 0x34d399);
	grid.material.transparent = true;
	grid.material.opacity = 0.16;
	grid.material.depthWrite = false;
	scene.add(grid);

	const camera = new PerspectiveCamera(32, 1, 0.05, 200);
	camera.position.set(0, 1.2, 4.2);
	const controls = new OrbitControls(camera, renderer.domElement);
	controls.enableDamping = true;
	controls.enablePan = false;
	controls.minPolarAngle = 0.2;
	controls.maxPolarAngle = Math.PI / 2 + 0.05;

	const loader = new GLTFLoader();
	loader.setMeshoptDecoder(await getMeshoptDecoder());

	/** @type {Map<string, Promise<{ group: Group, root: import('three').Object3D, height: number, hips: import('three').Object3D|null }>>} */
	const rigs = new Map();
	let rig = null;
	let clipJson = null;
	let mixer = null;
	let action = null;
	let loop = true;
	let speed = 1;
	let duration = 0;
	let playing = false;
	const lastHips = new Vector3();
	const _v = new Vector3();
	let haveHips = false;

	function loadRigOnce(url) {
		if (!rigs.has(url)) {
			rigs.set(
				url,
				(async () => {
					const res = await fetch(url);
					if (!res.ok) throw new Error(`The avatar could not be downloaded (HTTP ${res.status}).`);
					let buffer = await res.arrayBuffer();
					try {
						buffer = canonicalizeGLBBones(buffer).buffer;
					} catch {
						// An unusual container is still bound through the retargeter's own name mapping.
					}
					const gltf = await loader.parseAsync(buffer, '');
					const root = gltf.scene;
					root.traverse((o) => {
						if (o.isMesh || o.isSkinnedMesh) o.frustumCulled = false;
					});
					const group = new Group();
					group.add(root);
					group.updateMatrixWorld(true);
					const box = new Box3().setFromObject(root);
					const height = Math.max(0.2, box.max.y - box.min.y);
					const hipsName = canonicalNodeMapFromObject(root).get('Hips');
					const hips = hipsName ? root.getObjectByName(hipsName) : null;
					return { group, root, height, hips };
				})().catch((err) => {
					rigs.delete(url);
					throw err;
				}),
			);
		}
		return rigs.get(url);
	}

	function frameRig() {
		const h = rig.height;
		const dist = (h * 0.5 * 1.45) / Math.tan((camera.fov * Math.PI) / 360);
		const target = new Vector3(0, h * TARGET_HEIGHT_FRACTION, 0);
		controls.target.copy(target);
		camera.position.set(0, target.y + h * 0.12, dist);
		controls.minDistance = h * 0.8;
		controls.maxDistance = h * 8;
		controls.update();
		haveHips = false;
	}

	function releaseMixer() {
		if (mixer) {
			mixer.stopAllAction();
			mixer.uncacheRoot(mixer.getRoot());
		}
		mixer = null;
		action = null;
	}

	function bind() {
		releaseMixer();
		if (!rig || !clipJson) return { duration: 0, coverage: 0 };
		const clip = parseClipJSON(clipJson, clipJson.name || 'motion');
		const target = hipRestLocalHeight(rig.root);
		const baseline = clipHipBaselineY(clip);
		let hipScale = 1;
		if (target > 0.05 && baseline > 0.05) hipScale = Math.min(200, Math.max(0.2, target / baseline));
		const result = retargetClipToObject(clip, rig.root, {
			hipScale,
			hipOffsetY: hipGroundLocalY(rig.root) || 0,
			minCoverage: MIN_COVERAGE,
		});
		if (!result?.clip) {
			throw new Error(
				'This avatar has no humanoid skeleton the motion can drive. Pick another avatar below.',
			);
		}
		mixer = new AnimationMixer(rig.root);
		mixer.timeScale = speed;
		mixer.addEventListener('finished', () => {
			playing = false;
			hooks.onEnd?.();
		});
		action = mixer.clipAction(result.clip);
		action.setLoop(loop ? LoopRepeat : LoopOnce, Infinity);
		action.clampWhenFinished = true;
		action.play();
		action.paused = !playing;
		duration = result.clip.duration;
		return { duration, coverage: result.coverage ?? 1 };
	}

	function resize() {
		const w = host.clientWidth || 1;
		const h = host.clientHeight || 1;
		renderer.setSize(w, h, false);
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
	}
	const resizeObserver = new ResizeObserver(resize);
	resizeObserver.observe(host);
	resize();

	/** Keep the performer in frame when a motion travels (a walk, a turn). */
	function followHips() {
		if (!rig?.hips) return;
		rig.hips.getWorldPosition(_v);
		if (haveHips) {
			const dx = _v.x - lastHips.x;
			const dz = _v.z - lastHips.z;
			controls.target.x += dx;
			controls.target.z += dz;
			camera.position.x += dx;
			camera.position.z += dz;
		}
		lastHips.copy(_v);
		haveHips = true;
		grid.position.x = Math.round(controls.target.x);
		grid.position.z = Math.round(controls.target.z);
	}
	const renderLoop = createRenderLoop({
		renderer,
		frame: (dt) => {
			if (mixer) {
				mixer.update(dt);
				rig.group.updateMatrixWorld(true);
				followHips();
				hooks.onTick?.({ time: action.time, duration, playing });
			}
			controls.update();
			renderer.render(scene, camera);
		},
	});
	renderLoop.start();

	return {
		async setRig(url) {
			const next = await loadRigOnce(url);
			if (rig && rig !== next) scene.remove(rig.group);
			rig = next;
			scene.add(rig.group);
			frameRig();
			if (!clipJson) return { duration: 0, coverage: 0 };
			const resumeAt = action ? action.time : 0;
			const bound = bind();
			action.time = Math.min(resumeAt, duration);
			mixer.update(0);
			return bound;
		},
		setClip(json) {
			clipJson = json;
			return bind();
		},
		play(want = true) {
			if (!action) return false;
			if (want) {
				if (!loop && action.time >= duration - 1e-3) action.reset();
				action.paused = false;
				action.play();
			} else {
				action.paused = true;
			}
			playing = want;
			return playing;
		},
		pause() {
			if (action) action.paused = true;
			playing = false;
		},
		seek(seconds) {
			if (!action) return;
			action.paused = true;
			playing = false;
			action.time = Math.min(Math.max(0, seconds), duration);
			mixer.update(0);
			rig.group.updateMatrixWorld(true);
			followHips();
			hooks.onTick?.({ time: action.time, duration, playing });
		},
		setLoop(on) {
			loop = on;
			if (action) {
				action.setLoop(on ? LoopRepeat : LoopOnce, Infinity);
				action.clampWhenFinished = true;
			}
		},
		setSpeed(factor) {
			speed = factor;
			if (mixer) mixer.timeScale = factor;
		},
		state() {
			return { time: action ? action.time : 0, duration, playing };
		},
		dispose() {
			renderLoop.dispose();
			resizeObserver.disconnect();
			releaseMixer();
			controls.dispose();
			undoLook();
			renderer.dispose();
			renderer.domElement.remove();
		},
	};
}
