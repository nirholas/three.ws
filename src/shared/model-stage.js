/**
 * Model stage: one self-contained, offscreen cinematic render of a GLB.
 *
 * Shared by every surface that turns a model into media rather than showing it
 * live: Forge Reel (src/forge-reel.js) and the "Use it anywhere" studio
 * (src/model-use/), which renders GIFs, phone wallpapers, stickers and MP4s
 * from the same pass so all of them carry the same look.
 *
 * Why its own renderer rather than recording a page's <model-viewer>: that
 * component runs one shared WebGL canvas across every viewer on the page and
 * moves it between shadow roots, so a capture taken from it can silently carry
 * zero frames. Owning the canvas means the output size is exactly what was
 * asked for (pixel ratio pinned to 1), and frames are rendered on demand at a
 * fixed timestep, so a slow machine writes the same file as a fast one.
 *
 * Lighting, tone mapping and the ground shadow come from
 * src/shared/cinematic-render.js, the module behind /irl and the avatar viewers.
 *
 * The pure helpers (track sampling, framing maths) are exported for tests; the
 * stage itself needs a DOM and WebGL and is only created on demand.
 */

/** Default backdrop: a soft vertical gradient, never flat black. */
export const DEFAULT_BACKDROP = Object.freeze(['#1b1b28', '#111119', '#08080d']);

const EASINGS = {
	linear: (x) => x,
	out: (x) => 1 - (1 - x) ** 3,
	in: (x) => x ** 3,
	inout: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2),
};

const lerp = (a, b, k) => a + (b - a) * k;
const frameOf = (kf) => ({ theta: kf.theta, phi: kf.phi, radius: kf.radius, fov: kf.fov });

/**
 * Sample a camera track at normalised time `t`.
 *
 * A keyframe is `{ t, theta, phi, radius, fov, ease }`: theta is yaw in degrees
 * (may exceed 360 so a spin reads as a spin), phi the polar angle (90 is eye
 * level), radius and fov multiples of the model's framed distance and the base
 * field of view. Out-of-range `t` clamps, because an extrapolated camera flies
 * through the model.
 */
export function sampleTrack(track, t) {
	if (!Array.isArray(track) || track.length === 0) {
		throw new Error('sampleTrack needs at least one keyframe');
	}
	const clamped = Math.min(1, Math.max(0, Number(t) || 0));
	if (clamped <= track[0].t) return frameOf(track[0]);
	const last = track[track.length - 1];
	if (clamped >= last.t) return frameOf(last);

	let i = 0;
	while (i < track.length - 1 && track[i + 1].t < clamped) i++;
	const a = track[i];
	const b = track[i + 1];
	const span = b.t - a.t;
	const local = span <= 0 ? 1 : (clamped - a.t) / span;
	const ease = EASINGS[b.ease] || EASINGS.inout;
	const k = ease(local);
	return {
		theta: lerp(a.theta, b.theta, k),
		phi: lerp(a.phi, b.phi, k),
		radius: lerp(a.radius, b.radius, k),
		fov: lerp(a.fov, b.fov, k),
	};
}

/**
 * Distance at which a sphere of `radius` fills the frame with a little air.
 *
 * A portrait frame is limited by its horizontal field of view, so the aspect
 * enters the maths. Getting this wrong is how a 9:16 render crops the model.
 */
export function fitRadius(radius, fovDeg, aspect, margin = 1.18) {
	const vFov = (Math.max(1, fovDeg) * Math.PI) / 180;
	const safeAspect = Math.max(0.05, aspect || 1);
	const hFov = 2 * Math.atan(Math.tan(vFov / 2) * safeAspect);
	const limiting = Math.min(vFov, hFov);
	return (Math.max(1e-6, radius) / Math.sin(limiting / 2)) * margin;
}

let threeModules = null;

async function loadThree() {
	if (threeModules) return threeModules;
	const [THREE, gltf, draco, meshopt, cinematic] = await Promise.all([
		import('three'),
		import('three/addons/loaders/GLTFLoader.js'),
		import('three/addons/loaders/DRACOLoader.js'),
		import('three/addons/libs/meshopt_decoder.module.js'),
		import('./cinematic-render.js'),
	]);
	threeModules = {
		THREE,
		GLTFLoader: gltf.GLTFLoader,
		DRACOLoader: draco.DRACOLoader,
		MeshoptDecoder: meshopt.MeshoptDecoder,
		cinematic,
	};
	return threeModules;
}

function gradientTexture(THREE, stops) {
	const colors = Array.isArray(stops) && stops.length >= 2 ? stops : DEFAULT_BACKDROP;
	const canvas = document.createElement('canvas');
	canvas.width = 4;
	canvas.height = 512;
	const ctx = canvas.getContext('2d');
	const gradient = ctx.createLinearGradient(0, 0, 0, 512);
	colors.forEach((c, i) => gradient.addColorStop(i / (colors.length - 1), c));
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, 4, 512);
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	return texture;
}

/**
 * Build a stage for one model.
 *
 * @param {string} modelUrl  GLB/glTF URL (CORS-readable)
 * @param {{ width: number, height: number, backdrop?: string[], fov?: number, margin?: number }} opts
 */
export async function createModelStage(modelUrl, { width, height, backdrop, fov = 38, margin = 1.18 } = {}) {
	const { THREE, GLTFLoader, DRACOLoader, MeshoptDecoder, cinematic } = await loadThree();

	const canvas = document.createElement('canvas');
	const renderer = (await import('../webgl-support.js')).createRenderer({
		canvas,
		antialias: true,
		alpha: true,
		// Frame capture reads the buffer after the draw call.
		preserveDrawingBuffer: true,
	});
	cinematic.applyCinematicDefaults(renderer, { exposure: 1.2 });
	renderer.setPixelRatio(1);
	renderer.setSize(width, height, false);

	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(fov, width / height, 0.01, 1000);

	await cinematic.loadEnvironment(renderer, scene, 'studio');

	// The key light exists only to cast the contact shadow; the IBL lights.
	const key = new THREE.DirectionalLight(0xffffff, 1.1);
	key.position.set(2.4, 4.2, 2.6);
	key.castShadow = true;
	key.shadow.mapSize.set(1024, 1024);
	key.shadow.bias = -0.0012;
	scene.add(key);

	const loader = new GLTFLoader();
	const dracoLoader = new DRACOLoader();
	dracoLoader.setDecoderPath('/three/draco/gltf/');
	loader.setDRACOLoader(dracoLoader);
	loader.setMeshoptDecoder(MeshoptDecoder);
	let gltf;
	try {
		gltf = await loader.loadAsync(modelUrl);
	} catch (err) {
		dracoLoader.dispose?.();
		renderer.dispose();
		throw err;
	}
	const model = gltf.scene;

	// Recentre on the origin and stand it on the ground plane, so every camera
	// orbits the subject rather than wherever the exporter left the pivot.
	const box = new THREE.Box3().setFromObject(model);
	model.position.sub(box.getCenter(new THREE.Vector3()));
	const recentred = new THREE.Box3().setFromObject(model);
	model.position.y -= recentred.min.y;

	model.traverse((node) => {
		if (node.isMesh) {
			node.castShadow = true;
			node.receiveShadow = true;
		}
	});
	scene.add(model);

	const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
	const target = new THREE.Vector3(0, sphere.center.y, 0);
	const shadow = cinematic.updateGroundContactShadow(scene, model, null, 0.4);
	if (shadow) scene.add(shadow);

	let backdropTexture = gradientTexture(THREE, backdrop);
	scene.background = backdropTexture;

	const baseFov = camera.fov;
	let aspect = width / height;
	let baseRadius = fitRadius(sphere.radius, baseFov, aspect, margin);
	key.shadow.camera.left = -sphere.radius * 2;
	key.shadow.camera.right = sphere.radius * 2;
	key.shadow.camera.top = sphere.radius * 2;
	key.shadow.camera.bottom = -sphere.radius * 2;
	key.shadow.camera.far = baseRadius * 4;
	key.shadow.camera.updateProjectionMatrix();
	key.target.position.copy(target);
	scene.add(key.target);

	function setCamera(sample) {
		camera.fov = baseFov * sample.fov;
		camera.updateProjectionMatrix();
		const theta = (sample.theta * Math.PI) / 180;
		const phi = (sample.phi * Math.PI) / 180;
		const r = baseRadius * sample.radius;
		camera.position.set(
			target.x + r * Math.sin(phi) * Math.sin(theta),
			target.y + r * Math.cos(phi),
			target.z + r * Math.sin(phi) * Math.cos(theta),
		);
		camera.lookAt(target);
	}

	const bounds = new THREE.Box3().setFromObject(model);
	const corners = [];
	for (const x of [bounds.min.x, bounds.max.x])
		for (const y of [bounds.min.y, bounds.max.y])
			for (const z of [bounds.min.z, bounds.max.z]) corners.push(new THREE.Vector3(x, y, z));
	const scratch = new THREE.Vector3();

	// Half the width and height of the model's on-screen box, in NDC (1 = the
	// whole frame edge to centre), for the camera as it stands.
	function projectedHalfSpan() {
		camera.updateMatrixWorld();
		let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
		for (const c of corners) {
			scratch.copy(c).project(camera);
			minX = Math.min(minX, scratch.x);
			maxX = Math.max(maxX, scratch.x);
			minY = Math.min(minY, scratch.y);
			maxY = Math.max(maxY, scratch.y);
		}
		return { x: (maxX - minX) / 2, y: (maxY - minY) / 2 };
	}

	// The sphere fit is safe for every shape and every angle, which makes it
	// loose: a standing figure in a portrait frame fills a quarter of it. This
	// moves the camera until the model's real projected box fills `fillX` of the
	// width or `fillY` of the height, whichever binds first. Apparent size goes
	// as 1/distance, so a few passes converge.
	function fitSample(sample, { fillX = 0.8, fillY = 0.8 } = {}) {
		const next = { ...sample };
		for (let i = 0; i < 4; i++) {
			setCamera(next);
			const span = projectedHalfSpan();
			const k = Math.max(span.x / fillX, span.y / fillY);
			if (!Number.isFinite(k) || k <= 0) break;
			next.radius = Math.min(4, Math.max(0.2, next.radius * k));
			if (Math.abs(k - 1) < 0.01) break;
		}
		setCamera(next);
		return next;
	}

	let size = { w: width, h: height };
	let shift = 0;

	// Shift the subject vertically by a fraction of the frame height (positive
	// moves it down) without changing perspective, via a view offset.
	function applyShift() {
		if (!shift) camera.clearViewOffset();
		else camera.setViewOffset(size.w, size.h, 0, -shift * size.h, size.w, size.h);
	}

	function resize(w, h) {
		renderer.setSize(w, h, false);
		size = { w, h };
		applyShift();
		aspect = w / h;
		camera.aspect = aspect;
		camera.updateProjectionMatrix();
		baseRadius = fitRadius(sphere.radius, baseFov, aspect, margin);
	}

	// ---- spec pass: hidden-line wireframe and an honest read of the mesh ----
	//
	// Built lazily, only for callers that ask for the spec look (Forge Reel's
	// "Spec sheet" shot), so a plain turntable never pays for the extra
	// materials.
	let specMats = null;
	function specMaterials() {
		if (specMats) return specMats;
		specMats = {
			// Dark fill that writes depth, pushed back a hair so the wire drawn
			// over it wins the depth test: back edges are hidden, front edges show.
			fill: new THREE.MeshBasicMaterial({
				color: 0x070b14,
				polygonOffset: true,
				polygonOffsetFactor: 1,
				polygonOffsetUnits: 1,
			}),
			wire: new THREE.MeshBasicMaterial({
				color: 0x4fc3ff,
				wireframe: true,
				transparent: true,
				opacity: 0.5,
				depthWrite: false,
			}),
			background: new THREE.Color(0x05070d),
		};
		return specMats;
	}

	/**
	 * Render the textured model, then the hidden-line wireframe over the left
	 * `split` fraction of the frame (1 = all wire, 0 = all surface).
	 */
	function renderSplit(split, { wireColor } = {}) {
		const k = Math.min(1, Math.max(0, Number(split) || 0));
		renderer.setScissorTest(false);
		renderer.render(scene, camera);
		if (k <= 0) return;

		const mats = specMaterials();
		if (wireColor) mats.wire.color.set(wireColor);
		const prevBackground = scene.background;
		const prevOverride = scene.overrideMaterial;
		const shadowWasVisible = shadow ? shadow.visible : false;
		if (shadow) shadow.visible = false;

		renderer.setScissorTest(true);
		renderer.setScissor(0, 0, Math.ceil(size.w * k), size.h);
		scene.background = prevBackground ? mats.background : null;
		scene.overrideMaterial = mats.fill;
		renderer.render(scene, camera);
		const autoClear = renderer.autoClear;
		renderer.autoClear = false;
		scene.background = null;
		scene.overrideMaterial = mats.wire;
		renderer.render(scene, camera);
		renderer.autoClear = autoClear;

		scene.overrideMaterial = prevOverride;
		scene.background = prevBackground;
		if (shadow) shadow.visible = shadowWasVisible;
		renderer.setScissorTest(false);
	}

	/**
	 * What is actually in this GLB: triangle and vertex counts summed over
	 * every mesh, and each distinct texture by the PBR slot it fills. Read from
	 * the parsed scene, so the numbers on a spec sheet are the file's own.
	 */
	function inspect() {
		let triangles = 0;
		let vertices = 0;
		let meshes = 0;
		const seen = new Map();
		const slotOf = {
			map: 'color',
			normalMap: 'normal',
			metalnessMap: 'orm',
			roughnessMap: 'orm',
			aoMap: 'orm',
			emissiveMap: 'emissive',
		};
		model.traverse((node) => {
			if (!node.isMesh || !node.geometry) return;
			meshes++;
			const geo = node.geometry;
			const position = geo.getAttribute('position');
			const count = position ? position.count : 0;
			vertices += count;
			triangles += Math.floor((geo.index ? geo.index.count : count) / 3);
			const materials = Array.isArray(node.material) ? node.material : [node.material];
			for (const material of materials) {
				if (!material) continue;
				for (const [key, slot] of Object.entries(slotOf)) {
					const tex = material[key];
					const image = tex?.image;
					if (!image || seen.has(tex.uuid)) continue;
					seen.set(tex.uuid, {
						slot,
						width: Number(image.width) || 0,
						height: Number(image.height) || 0,
						image,
					});
				}
			}
		});
		return { triangles, vertices, meshes, textures: [...seen.values()] };
	}

	return {
		canvas,
		inspect,
		renderSplit,
		/** Animation clips baked into the GLB (for callers that want them). */
		animations: gltf.animations || [],
		setCamera,
		fitSample,
		resize,
		setViewShift: (fy) => {
			shift = Number(fy) || 0;
			applyShift();
		},
		render: () => renderer.render(scene, camera),
		/** true: gradient backdrop. false: transparent, alpha follows the silhouette. */
		setBackdrop: (on) => {
			scene.background = on ? backdropTexture : null;
			renderer.setClearAlpha(on ? 1 : 0);
		},
		/** Swap the gradient colours (top → bottom). */
		setBackdropColors: (stops) => {
			const next = gradientTexture(THREE, stops);
			const wasOn = scene.background === backdropTexture;
			backdropTexture.dispose?.();
			backdropTexture = next;
			if (wasOn) scene.background = backdropTexture;
		},
		dispose: () => {
			if (specMats) {
				specMats.fill.dispose();
				specMats.wire.dispose();
			}
			backdropTexture.dispose?.();
			dracoLoader.dispose?.();
			renderer.dispose();
			renderer.forceContextLoss?.();
		},
	};
}
