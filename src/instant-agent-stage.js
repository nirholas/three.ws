/**
 * The 3D stage behind /instant.
 *
 * Mounts one renderer in the page's `#ia-stage`, loads the rigged body the API
 * picked, and plays the agent's signature move through the same
 * AnimationManager every other page uses, so the clip library retargets onto the
 * body exactly as it does in the viewer. Everything heavy (three, the loaders,
 * the retargeter) is imported on first use: a visitor who never presses the
 * button never pays for any of it.
 *
 * Resolves to `null` from createStage when the device cannot give us a WebGL2
 * context. The page then says so and keeps working as a chat, because the
 * character is the product and the body is its presentation.
 */

import { log } from './shared/log.js';
import { EXPOSURE } from './render/standards.js';

const BODY_HEIGHT = 1.7;
const MANIFEST_URL = '/animations/manifest.json';

/**
 * @typedef {{ clip: string, label: string, resting: string }} Move
 * @typedef {{ onBodyReady?: () => void }} LoadOptions
 * @typedef {{ loadBody(glbUrl: string, move: Move, opts?: LoadOptions): Promise<{ moved: boolean }>, dispose(): void }} Stage
 */

/**
 * @param {HTMLElement} host the element the canvas is appended to
 * @returns {Promise<Stage|null>}
 */
export async function createStage(host) {
	const canvas = document.createElement('canvas');
	// Ask for the context first: a browser with WebGL2 switched off answers null
	// quietly, where handing a bare canvas to WebGLRenderer logs console errors.
	const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
	if (!gl) return null;

	const [
		THREE,
		{ OrbitControls },
		{ GLTFLoader },
		{ getMeshoptDecoder },
		{ canonicalizeGLBBones },
		{ AnimationManager },
		{ scaleToHeight, groundFeet },
		{ applyCinematicDefaults, loadEnvironment, updateGroundContactShadow },
		{ reserveWebGLContext, releaseWebGLContext },
	] = await Promise.all([
		import('three'),
		import('three/addons/controls/OrbitControls.js'),
		import('three/addons/loaders/GLTFLoader.js'),
		import('./viewer/internal.js'),
		import('./glb-canonicalize.js'),
		import('./animation-manager.js'),
		import('./shared/avatar-fit.js'),
		import('./shared/cinematic-render.js'),
		import('./webgl-budget.js'),
	]);

	let renderer;
	try {
		// 3d-ok: this stage acquires the context itself above and owns the failure path below
		renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
	} catch (err) {
		// The page already holds the browser's maximum number of live contexts, or
		// the GPU is unavailable. Same outcome as no WebGL: chat without a body.
		log.warn('[instant] WebGL renderer unavailable', err?.message || err);
		return null;
	}
	reserveWebGLContext();
	applyCinematicDefaults(renderer, { exposure: EXPOSURE.neutral });
	host.appendChild(canvas);

	const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

	const scene = new THREE.Scene();
	loadEnvironment(renderer, scene, 'studio').catch((err) => log.warn('[instant] environment failed', err));
	const key = new THREE.DirectionalLight(0xffffff, 1.4);
	key.position.set(2.2, 3.6, 2.8);
	key.castShadow = true;
	key.shadow.mapSize.set(1024, 1024);
	scene.add(key);

	const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = true;
	controls.enablePan = false;
	controls.minPolarAngle = Math.PI * 0.3;
	controls.maxPolarAngle = Math.PI * 0.52;
	controls.autoRotate = !reducedMotion;
	controls.autoRotateSpeed = 0.6;

	const loader = new GLTFLoader();
	const meshoptReady = getMeshoptDecoder().then((decoder) => loader.setMeshoptDecoder(decoder));

	let manifestReady = null;
	const manifest = () => {
		manifestReady ??= fetch(MANIFEST_URL, { headers: { accept: 'application/json' } }).then((res) => {
			if (!res.ok) throw new Error(`animation manifest answered HTTP ${res.status}`);
			return res.json();
		});
		return manifestReady;
	};

	/** @type {{ root: import('three').Object3D, manager: any, shadow: any } | null} */
	let current = null;
	let loadToken = 0;

	function frame(root) {
		const box = new THREE.Box3().setFromObject(root, true);
		const height = Math.max(0.1, box.max.y - box.min.y);
		const target = new THREE.Vector3(0, box.min.y + height * 0.52, 0);
		const fov = THREE.MathUtils.degToRad(camera.fov);
		const distance = (height * 0.62) / Math.tan(fov / 2) / Math.min(1, camera.aspect * 1.25);
		camera.position.set(distance * 0.28, target.y + height * 0.08, distance);
		controls.target.copy(target);
		controls.minDistance = distance * 0.6;
		controls.maxDistance = distance * 1.7;
		controls.update();
	}

	function release(entry) {
		if (!entry) return;
		entry.manager.dispose?.();
		scene.remove(entry.root);
		if (entry.shadow) scene.remove(entry.shadow);
		entry.root.traverse((node) => {
			if (!node.isMesh) return;
			node.geometry?.dispose();
			for (const material of [].concat(node.material || [])) {
				for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
				material.dispose();
			}
		});
	}

	async function fetchBody(glbUrl) {
		const res = await fetch(glbUrl);
		if (!res.ok) throw new Error(`The body file answered HTTP ${res.status}.`);
		let buffer = await res.arrayBuffer();
		try {
			const canon = canonicalizeGLBBones(buffer);
			if (canon?.buffer) buffer = canon.buffer;
		} catch (err) {
			// Already canonical or an unusual container: the retargeter resolves bone
			// names through the same mapping at clip-bind time.
			log.info('[instant] canonicalize skipped', err?.message || err);
		}
		await meshoptReady;
		return loader.parseAsync(buffer, '');
	}

	async function playSignature(manager, move) {
		manager.setAnimationDefs(await manifest());
		if (!manager.supportsCanonicalClips()) return false;
		const [restingReady, moveReady] = await Promise.all([
			manager.ensureLoaded(move.resting),
			manager.ensureLoaded(move.clip),
		]);
		if (!restingReady) return false;
		if (reducedMotion) {
			await manager.crossfadeTo(move.resting, 0);
			manager.freeze();
			return false;
		}
		if (!moveReady) {
			await manager.crossfadeTo(move.resting, 0);
			return false;
		}
		await manager.playOnce(move.clip, { settleTo: move.resting, fadeIn: 0 });
		return true;
	}

	function resize() {
		const width = host.clientWidth || 300;
		const height = host.clientHeight || 400;
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
	}
	resize();
	const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
	resizeObserver?.observe(host);

	// Render only while the stage is on screen and the tab is visible.
	let onScreen = true;
	let running = false;
	let last = performance.now();
	function tick(now) {
		if (!running) return;
		const delta = Math.min(Math.max((now - last) / 1000, 0), 0.1);
		last = now;
		current?.manager.update(delta);
		controls.update();
		renderer.render(scene, camera);
		requestAnimationFrame(tick);
	}
	function sync() {
		const should = onScreen && !document.hidden;
		if (should === running) return;
		running = should;
		if (running) {
			last = performance.now();
			requestAnimationFrame(tick);
		}
	}
	const intersection =
		typeof IntersectionObserver === 'function'
			? new IntersectionObserver((entries) => {
					onScreen = entries.some((e) => e.isIntersecting);
					sync();
				})
			: null;
	intersection?.observe(host);
	document.addEventListener('visibilitychange', sync);
	sync();

	return {
		async loadBody(glbUrl, move, { onBodyReady } = {}) {
			const token = ++loadToken;
			const gltf = await fetchBody(glbUrl);
			// A newer body was requested while this one downloaded: drop this result.
			if (token !== loadToken) return { moved: false };
			const root = gltf.scene;
			root.traverse((node) => {
				if (node.isMesh) {
					node.castShadow = true;
					node.frustumCulled = false;
				}
			});
			scaleToHeight(root, BODY_HEIGHT);
			groundFeet(root);
			const previous = current;
			const manager = new AnimationManager();
			manager.attach(root, { avatarUrl: glbUrl });
			manager.relaxUndrivenArms();
			scene.add(root);
			const shadow = updateGroundContactShadow(scene, root, undefined, 0.35);
			current = { root, manager, shadow };
			release(previous);
			frame(root);
			onBodyReady?.();
			let moved = false;
			try {
				moved = await playSignature(manager, move);
			} catch (err) {
				log.warn('[instant] signature move failed', err?.message || err);
			}
			return { moved };
		},

		dispose() {
			loadToken++;
			running = false;
			resizeObserver?.disconnect();
			intersection?.disconnect();
			document.removeEventListener('visibilitychange', sync);
			controls.dispose();
			release(current);
			current = null;
			renderer.dispose();
			releaseWebGLContext();
			canvas.remove();
		},
	};
}
