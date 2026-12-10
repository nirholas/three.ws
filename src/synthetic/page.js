// /synthetic: Synthetic Data Studio.
//
// Left: a live three.js preview of the dataset recipe. The seed scrubber lays
// out a fresh randomized scene per seed (src/synthetic/preview-math.js), and the
// RGB, instance, semantic, depth and normals passes are real render passes of
// that scene. The label table is computed from the instance pass itself, the
// same way the worker labels its images: tight mask boxes, mask pixels, and an
// occlusion fraction from rendering each object alone.
//
// Right: the recipe builder. The recipe is validated by the module the API and
// the worker share (src/synthetic/recipe.js). Up to 24 images render free on
// the platform worker; larger jobs are paid per 1,000 images over x402.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LIMITS, PRICING, SCENES, quoteRecipe, validateRecipe } from './recipe.js';
import { recipeToYaml } from './recipe-yaml.js';
import { clipBox, idColor, kelvinToRgb, sampleScene } from './preview-math.js';
import { createRenderer } from '../webgl-support.js';
import { EXPOSURE, STAGE } from '../render/standards.js';

const $ = (id) => document.getElementById(id);
const el = {
	frame: $('sd-frame'), gl: $('sd-gl'), boxes: $('sd-boxes'), loading: $('sd-loading'), loadingText: $('sd-loading-text'),
	empty: $('sd-empty'), seed: $('sd-seed'), range: $('sd-seed-range'), prev: $('sd-prev'), next: $('sd-next'),
	shuffle: $('sd-shuffle'), showBoxes: $('sd-show-boxes'), legend: $('sd-legend'), labels: $('sd-labels'),
	classes: $('sd-classes'), q: $('sd-q'), results: $('sd-results'), resultsNote: $('sd-results-note'),
	glb: $('sd-glb'), glbUrl: $('sd-glb-url'), scene: $('sd-scene'), res: $('sd-res'), objMin: $('sd-obj-min'),
	objMax: $('sd-obj-max'), scale: $('sd-scale'), tilt: $('sd-tilt'), hue: $('sd-hue'), light: $('sd-light'),
	dist: $('sd-dist'), images: $('sd-images'), baseSeed: $('sd-base-seed'), photoreal: $('sd-photoreal'),
	total: $('sd-total'), quoteNote: $('sd-quote-note'), errors: $('sd-errors'), run: $('sd-run'),
	copyYaml: $('sd-copy-yaml'), copyJson: $('sd-copy-json'), pay: $('sd-pay'), job: $('sd-job'), status: $('sd-status'),
};

const DEFAULT_IDS = ['plastic_crate_01', 'Barrel_01', 'metal_toolbox', 'metal_jerrycan'];
const SCENE_LOOK = {
	tabletop: { ground: '#8a7f73', bg: '#1b1a19', size: 60 },
	warehouse: { ground: '#6f7378', bg: '#15171a', size: 60 },
	indoor: { ground: '#8b6b4a', bg: '#1c1713', size: 60 },
	aerial: { ground: '#58705a', bg: '#0f1a24', size: 120 },
	studio: { ground: '#d8d8d8', bg: '#e9e9e9', size: 60 },
};
const PASSES = {
	rgb: 'Shaded view of the scene, with the recipe lighting, color temperature and per-object hue, saturation and brightness.',
	instance: 'One flat color per object instance. The label table below is read from this pass.',
	semantic: 'One flat color per class.',
	depth: 'Distance from the camera. Near is bright, far is dark.',
	normals: 'Surface normals in camera space.',
};

const state = {
	classes: [], pass: 'rgb', seed: 0, models: new Map(), frameId: 0, three: null, job: null, runToken: 0,
};

function setStatus(text, kind = '') {
	el.status.textContent = text || '';
	el.status.className = `sd-status${kind ? ` is-${kind}` : ''}`;
}

// ---- Recipe -----------------------------------------------------------------

const slug = (s) => {
	const base = String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
	return /^[a-z]/.test(base) ? base.slice(0, 40) : `c_${base}`.slice(0, 40);
};

function uniqueName(want) {
	let name = slug(want) || 'object';
	let n = 2;
	const taken = new Set(state.classes.map((c) => c.name));
	const base = name;
	while (taken.has(name)) name = `${base}_${n++}`;
	return name;
}

function lightRange() {
	const v = Number(el.light.value) / 100;
	return [Math.round((1 - 0.8 * v) * 100) / 100, Math.round((1 + 1.2 * v) * 100) / 100];
}

function distRange() {
	const c = 0.8 + Number(el.dist.value) * 0.04;
	return [Math.round(c * 0.55 * 100) / 100, Math.round(c * 1.45 * 100) / 100];
}

function readInput() {
	const [w, h] = el.res.value.split('x').map(Number);
	const s = Number(el.scale.value) / 100;
	const hue = Number(el.hue.value);
	return {
		version: 1,
		seed: Number(el.baseSeed.value),
		classes: state.classes.map((c) => ({ name: c.name, source: c.source })),
		scene: { type: el.scene.value },
		objects_per_image: [Number(el.objMin.value), Number(el.objMax.value)],
		randomize: {
			tilt_deg: [0, Number(el.tilt.value)],
			scale: [Math.max(0.1, 1 - s), 1 + s],
			hue_shift_deg: [-hue, hue],
			light_intensity: lightRange(),
			distance: distRange(),
		},
		images: Number(el.images.value),
		resolution: [w, h],
		photoreal: el.photoreal.checked,
	};
}

let current = { input: null, result: null };

function refreshRecipe() {
	$('o-scale').textContent = `${el.scale.value}%`;
	$('o-tilt').textContent = `${el.tilt.value}°`;
	$('o-hue').textContent = `${el.hue.value}°`;
	const [l0, l1] = lightRange();
	$('o-light').textContent = `${Math.round(l0 * 100)}% to ${Math.round(l1 * 100)}%`;
	const [d0, d1] = distRange();
	$('o-dist').textContent = `${d0} to ${d1} m`;

	const input = readInput();
	const result = validateRecipe(input);
	current = { input, result };
	el.errors.replaceChildren(...result.errors.slice(0, 4).map((m) => Object.assign(document.createElement('li'), { textContent: m })));
	const free = result.ok && result.recipe.images <= PRICING.free_preview_images && !result.recipe.photoreal;
	if (!result.ok) {
		el.total.textContent = '-';
		el.quoteNote.textContent = 'Fix the recipe to see the price.';
	} else {
		const q = quoteRecipe(result.recipe);
		el.total.textContent = free ? 'Free' : `$${q.total_usdc.toFixed(2)}`;
		el.quoteNote.textContent = free
			? `Up to ${PRICING.free_preview_images} images render free (6 jobs per hour).`
			: `${q.images.toLocaleString()} images at $${PRICING.per_1000_images_usdc} per 1,000${q.photoreal_usdc ? `, plus $${PRICING.photoreal_per_1000_images_usdc} per 1,000 for photoreal` : ''}${q.minimum_applied ? ', minimum charge applied' : ''}. Paid in USDC on Solana over x402.`;
	}
	el.run.disabled = !result.ok;
	el.run.textContent = free ? `Render ${result.recipe.images} free preview images` : result.ok ? `Get payment details for ${result.recipe.images.toLocaleString()} images` : 'Render';
	el.pay.hidden = true;
}

// ---- Models -----------------------------------------------------------------

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

function loadModel(url) {
	if (!state.models.has(url)) {
		state.models.set(
			url,
			loader.loadAsync(url).then((gltf) => {
				const root = gltf.scene;
				const box = new THREE.Box3().setFromObject(root);
				const size = box.getSize(new THREE.Vector3());
				const longest = Math.max(size.x, size.y, size.z) || 1;
				const fit = longest > 3 ? 3 / longest : longest < 0.05 ? 0.05 / longest : 1;
				const holder = new THREE.Group();
				holder.add(root);
				holder.scale.setScalar(fit);
				holder.updateMatrixWorld(true);
				const fitted = new THREE.Box3().setFromObject(holder);
				const center = fitted.getCenter(new THREE.Vector3());
				root.position.set(-center.x / fit, -fitted.min.y / fit, -center.z / fit);
				holder.updateMatrixWorld(true);
				const local = new THREE.Box3().setFromObject(holder);
				const ext = local.getSize(new THREE.Vector3());
				return { holder, local, radius: Math.max(ext.x, ext.z) / 2, size: ext };
			}),
		);
	}
	return state.models.get(url);
}

function classUrl(c) {
	return c.source.type === 'glb' ? c.source.url : c.url;
}

async function ensureModels() {
	const pending = state.classes.filter((c) => !c.model && !c.failed);
	await Promise.all(
		pending.map(async (c) => {
			try {
				c.model = await loadModel(classUrl(c));
			} catch (err) {
				state.models.delete(classUrl(c));
				c.failed = err?.message || 'The model did not load';
			}
		}),
	);
	renderClassList();
}

// ---- Three ------------------------------------------------------------------

const ADJUST_GLSL = `
uniform float uHue; uniform float uSat; uniform float uBri;
vec3 sdAdjust(vec3 c) {
	float cs = cos(uHue), sn = sin(uHue);
	mat3 m = mat3(
		0.299 + 0.701 * cs + 0.168 * sn, 0.587 - 0.587 * cs + 0.330 * sn, 0.114 - 0.114 * cs - 0.497 * sn,
		0.299 - 0.299 * cs - 0.328 * sn, 0.587 + 0.413 * cs + 0.035 * sn, 0.114 - 0.114 * cs + 0.292 * sn,
		0.299 - 0.300 * cs + 1.250 * sn, 0.587 - 0.588 * cs - 1.050 * sn, 0.114 + 0.886 * cs - 0.203 * sn);
	c = c * m;
	float l = dot(c, vec3(0.299, 0.587, 0.114));
	return clamp(mix(vec3(l), c, uSat) * uBri, 0.0, 1.5);
}`;

function adjustable(material, adj) {
	const m = material.clone();
	const uniforms = { uHue: { value: (adj.hue * Math.PI) / 180 }, uSat: { value: adj.saturation }, uBri: { value: adj.brightness } };
	m.onBeforeCompile = (sh) => {
		Object.assign(sh.uniforms, uniforms);
		sh.fragmentShader = sh.fragmentShader
			.replace('void main() {', `${ADJUST_GLSL}\nvoid main() {`)
			.replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb = sdAdjust(diffuseColor.rgb);');
	};
	m.customProgramCacheKey = () => 'sd-adjust';
	return m;
}

const flat = (r, g, b) =>
	new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Vector3(r, g, b) } }, vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}', fragmentShader: 'uniform vec3 uColor; void main(){gl_FragColor=vec4(uColor,1.0);}' });

function depthMaterial(near, far) {
	return new THREE.ShaderMaterial({
		uniforms: { uNear: { value: near }, uFar: { value: far } },
		vertexShader: 'varying float vZ; void main(){vec4 mv=modelViewMatrix*vec4(position,1.0); vZ=-mv.z; gl_Position=projectionMatrix*mv;}',
		fragmentShader: 'uniform float uNear; uniform float uFar; varying float vZ; void main(){float g=1.0-clamp((vZ-uNear)/(uFar-uNear),0.0,1.0); gl_FragColor=vec4(vec3(g),1.0);}',
	});
}

const normalsMaterial = () =>
	new THREE.ShaderMaterial({
		vertexShader: 'varying vec3 vN; void main(){vN=normalize(normalMatrix*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
		fragmentShader: 'varying vec3 vN; void main(){gl_FragColor=vec4(normalize(vN)*0.5+0.5,1.0);}',
	});

function initThree() {
	let renderer;
	try {
		// 3d-ok: sizeCanvases() sizes the buffer in device pixels itself, capped at 2x, so the ratio stays 1
		renderer = createRenderer({ canvas: el.gl, antialias: false, powerPreference: 'high-performance' });
	} catch {
		return null;
	}
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap;
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	const scene = new THREE.Scene();
	const pmrem = new THREE.PMREMGenerator(renderer);
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	const sun = new THREE.DirectionalLight(0xffffff, 2);
	sun.castShadow = true;
	sun.shadow.mapSize.set(2048, 2048);
	Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.1, far: 40 });
	sun.shadow.bias = -0.0004;
	sun.shadow.normalBias = 0.02;
	scene.add(sun, sun.target);
	const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }));
	ground.rotation.x = -Math.PI / 2;
	ground.receiveShadow = true;
	scene.add(ground);
	const world = new THREE.Group();
	scene.add(world);
	const camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.05, 200);
	const target = new THREE.WebGLRenderTarget(8, 8, { type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
	return { renderer, scene, sun, ground, world, camera, target, objects: [], layout: null };
}

function sizeCanvases(t, w, h) {
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const cw = Math.max(2, Math.round(el.frame.clientWidth * dpr));
	const ch = Math.max(2, Math.round((cw * h) / w));
	t.renderer.setSize(cw, ch, false);
	el.boxes.width = cw;
	el.boxes.height = ch;
	t.camera.aspect = w / h;
	t.camera.updateProjectionMatrix();
	t.target.setSize(cw, ch);
	return [cw, ch];
}

function semanticColors() {
	return state.classes.map((_, i) => {
		const c = new THREE.Color(idColor(i + 1)).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
		return [c.r, c.g, c.b];
	});
}

/** Lay out and draw the frame for the current seed, then compute its labels. */
function drawFrame() {
	const t = state.three;
	const result = current.result;
	const ready = state.classes.filter((c) => c.model);
	const usable = result?.ok && ready.length === state.classes.length && ready.length > 0;
	el.empty.hidden = state.classes.length > 0;
	if (!t || !usable) {
		el.labels.replaceChildren();
		const g = el.boxes.getContext('2d');
		g.clearRect(0, 0, el.boxes.width, el.boxes.height);
		return;
	}
	const recipe = result.recipe;
	const [w, h] = recipe.resolution;
	el.frame.style.aspectRatio = `${w} / ${h}`;
	const [cw, ch] = sizeCanvases(t, w, h);
	const look = SCENE_LOOK[recipe.scene.type] || SCENE_LOOK.tabletop;
	const layout = sampleScene(recipe, state.seed, { radii: state.classes.map((c) => c.model.radius) });
	t.layout = layout;

	t.world.clear();
	t.objects = layout.objects.map((o) => {
		const c = state.classes[o.cls];
		const g = new THREE.Group();
		const model = c.model.holder.clone(true);
		model.traverse((m) => {
			if (!m.isMesh) return;
			m.castShadow = true;
			m.userData.original = m.material;
			const adj = { hue: o.hue, saturation: o.saturation, brightness: o.brightness };
			m.material = Array.isArray(m.material) ? m.material.map((x) => adjustable(x, adj)) : adjustable(m.material, adj);
			m.userData.shaded = m.material;
		});
		g.add(model);
		g.position.set(o.x, 0, o.z);
		g.rotation.order = 'YXZ';
		g.rotation.y = o.yaw;
		const ax = Math.cos(o.tiltAxis);
		const az = Math.sin(o.tiltAxis);
		g.rotation.x = o.tilt * ax;
		g.rotation.z = o.tilt * az;
		g.scale.setScalar(o.scale);
		t.world.add(g);
		return { group: g, model, o };
	});

	const groundSize = Math.max(look.size, (layout.camera.distance * 6 + 20) * 2.5);
	t.ground.scale.set(groundSize, groundSize, 1);
	t.ground.material.color.set(look.ground);
	const [lr, lg, lb] = kelvinToRgb(layout.light.kelvin);
	t.sun.color.setRGB(lr, lg, lb);
	t.sun.intensity = 2.4 * layout.light.intensity;
	const le = layout.light.elevation;
	t.sun.position.set(Math.cos(layout.light.azimuth) * Math.cos(le) * 8, Math.sin(le) * 8, Math.sin(layout.light.azimuth) * Math.cos(le) * 8);
	t.scene.environmentIntensity = 0.45 * layout.light.intensity;
	t.look = look;

	const cam = layout.camera;
	t.camera.fov = cam.fov;
	t.camera.updateProjectionMatrix();
	const d = cam.distance;
	t.camera.position.set(Math.cos(cam.azimuth) * Math.cos(cam.elevation) * d, Math.sin(cam.elevation) * d + 0.1, Math.sin(cam.azimuth) * Math.cos(cam.elevation) * d);
	t.camera.lookAt(0, 0.12, 0);
	t.camera.near = Math.max(0.02, d * 0.1);
	t.camera.far = d * 6 + 20;
	t.camera.updateProjectionMatrix();
	t.camera.updateMatrixWorld(true);
	t.world.updateMatrixWorld(true);

	renderPass(t, state.pass, d);
	const labels = computeLabels(t, cw, ch, d);
	drawBoxes(labels, cw, ch);
	renderLabelTable(labels);
}

function setPassMaterials(t, pass, d) {
	const sem = semanticColors();
	const cache = {};
	const forMesh = (mesh, obj) => {
		if (pass === 'rgb') return mesh.userData.shaded;
		if (pass === 'instance') {
			const key = `i${obj.o.instance}`;
			if (!cache[key]) {
				const c = new THREE.Color(idColor(obj.o.instance)).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
				cache[key] = flat(c.r, c.g, c.b);
			}
			return cache[key];
		}
		if (pass === 'semantic') {
			const key = `s${obj.o.cls}`;
			return (cache[key] ??= flat(...sem[obj.o.cls]));
		}
		if (pass === 'depth') return (cache.depth ??= depthMaterial(d * 0.3, d * 2.4));
		return (cache.normals ??= normalsMaterial());
	};
	for (const obj of t.objects) {
		obj.model.traverse((m) => {
			if (m.isMesh) m.material = forMesh(m, obj);
		});
	}
	const groundMat = t.ground.material;
	if (pass === 'rgb') t.ground.material = t.groundShaded ??= groundMat;
	else {
		t.groundShaded ??= groundMat;
		t.ground.material = pass === 'depth' ? (cache.depth ??= depthMaterial(d * 0.3, d * 2.4)) : pass === 'normals' ? (cache.normals ??= normalsMaterial()) : (cache.black ??= flat(0, 0, 0));
	}
	return cache;
}

function renderPass(t, pass, d) {
	const cache = setPassMaterials(t, pass, d);
	const rgb = pass === 'rgb';
	t.renderer.toneMapping = rgb ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
	t.renderer.toneMappingExposure = EXPOSURE.neutral;
	t.scene.background = new THREE.Color(rgb ? t.look.bg : '#000000');
	t.scene.fog = rgb ? new THREE.Fog(t.look.bg, d * 2, d * 7) : null;
	t.ground.receiveShadow = rgb;
	t.renderer.setRenderTarget(null);
	t.renderer.render(t.scene, t.camera);
	for (const m of Object.values(cache)) m.dispose();
	restoreShaded(t);
}

function restoreShaded(t) {
	t.ground.material = t.groundShaded;
	for (const obj of t.objects) obj.model.traverse((m) => m.isMesh && (m.material = m.userData.shaded));
}

/** Raw, unfiltered object ids into the render target, read back for the labels. */
function idMaterial(id) {
	return flat(id / 255, 0, 0);
}

function readIds(t, cw, ch, only) {
	const mats = [];
	for (const obj of t.objects) {
		const id = obj.o.instance;
		const m = idMaterial(id);
		mats.push(m);
		obj.model.traverse((x) => {
			if (!x.isMesh) return;
			x.material = m;
			x.visible = only === undefined || only === id;
		});
	}
	const groundMat = flat(0, 0, 0);
	const prevGround = t.ground.material;
	t.ground.material = groundMat;
	const prevBg = t.scene.background;
	const prevTone = t.renderer.toneMapping;
	t.scene.background = new THREE.Color(STAGE.black);
	t.renderer.toneMapping = THREE.NoToneMapping;
	t.renderer.setRenderTarget(t.target);
	t.renderer.render(t.scene, t.camera);
	const px = new Uint8Array(cw * ch * 4);
	t.renderer.readRenderTargetPixels(t.target, 0, 0, cw, ch, px);
	t.renderer.setRenderTarget(null);
	t.scene.background = prevBg;
	t.renderer.toneMapping = prevTone;
	t.ground.material = prevGround;
	for (const m of mats) m.dispose();
	groundMat.dispose();
	for (const obj of t.objects) obj.model.traverse((x) => x.isMesh && (x.visible = true));
	restoreShaded(t);
	return px;
}

function maskStats(px, cw, ch) {
	const stats = new Map();
	for (let y = 0; y < ch; y += 1) {
		const row = (ch - 1 - y) * cw * 4;
		for (let x = 0; x < cw; x += 1) {
			const id = px[row + x * 4];
			if (!id) continue;
			const s = stats.get(id);
			if (!s) stats.set(id, { x0: x, y0: y, x1: x + 1, y1: y + 1, count: 1 });
			else {
				if (x < s.x0) s.x0 = x;
				if (x + 1 > s.x1) s.x1 = x + 1;
				s.y1 = y + 1;
				s.count += 1;
			}
		}
	}
	return stats;
}

const CORNERS = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z])));

function computeLabels(t, cw, ch, d) {
	const visible = maskStats(readIds(t, cw, ch), cw, ch);
	const v = new THREE.Vector3();
	return t.objects.map((obj) => {
		const c = state.classes[obj.o.cls];
		const lb = c.model.local;
		const xs = [];
		const ys = [];
		for (const [fx, fy, fz] of CORNERS) {
			v.set(fx ? lb.max.x : lb.min.x, fy ? lb.max.y : lb.min.y, fz ? lb.max.z : lb.min.z);
			v.applyMatrix4(obj.group.matrixWorld).project(t.camera);
			xs.push(((v.x + 1) / 2) * cw);
			ys.push(((1 - v.y) / 2) * ch);
		}
		const projected = clipBox({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }, cw, ch);
		const seen = visible.get(obj.o.instance) || null;
		let alone = null;
		if (seen) {
			const solo = maskStats(readIds(t, cw, ch, obj.o.instance), cw, ch).get(obj.o.instance);
			alone = solo ? solo.count : seen.count;
		}
		return {
			cls: obj.o.cls,
			name: c.name,
			instance: obj.o.instance,
			mask: seen,
			projected,
			occlusion: seen && alone ? Math.max(0, 1 - seen.count / alone) : 1,
		};
	});
}

function drawBoxes(labels, cw, ch) {
	const g = el.boxes.getContext('2d');
	g.clearRect(0, 0, cw, ch);
	if (!el.showBoxes.checked) return;
	const lw = Math.max(1.5, cw / 560);
	g.font = `${Math.max(11, Math.round(cw / 70))}px system-ui, sans-serif`;
	g.textBaseline = 'top';
	for (const l of labels) {
		const color = idColor(l.cls + 1);
		if (l.projected) {
			g.setLineDash([lw * 3, lw * 2]);
			g.strokeStyle = color;
			g.globalAlpha = 0.7;
			g.lineWidth = lw;
			g.strokeRect(l.projected.x0, l.projected.y0, l.projected.x1 - l.projected.x0, l.projected.y1 - l.projected.y0);
		}
		if (l.mask) {
			g.setLineDash([]);
			g.globalAlpha = 1;
			g.strokeStyle = color;
			g.lineWidth = lw * 1.4;
			g.strokeRect(l.mask.x0, l.mask.y0, l.mask.x1 - l.mask.x0, l.mask.y1 - l.mask.y0);
			const text = `${l.name} ${Math.round((1 - l.occlusion) * 100)}% visible`;
			const tw = g.measureText(text).width + 8;
			const th = Math.round(cw / 70) + 6;
			const ty = l.mask.y0 - th >= 0 ? l.mask.y0 - th : l.mask.y0;
			g.fillStyle = color;
			g.fillRect(l.mask.x0, ty, tw, th);
			g.fillStyle = '#04120a';
			g.fillText(text, l.mask.x0 + 4, ty + 3);
		}
	}
	g.globalAlpha = 1;
}

function renderLabelTable(labels) {
	if (!labels.length) return el.labels.replaceChildren();
	const table = document.createElement('table');
	table.innerHTML = '<thead><tr><th>Class</th><th>Instance</th><th>Mask box (px)</th><th>Mask pixels</th><th>Occluded</th><th>Cut by frame</th></tr></thead>';
	const body = document.createElement('tbody');
	for (const l of labels) {
		const tr = document.createElement('tr');
		const sw = Object.assign(document.createElement('span'), { className: 'sd-swatch' });
		sw.style.background = idColor(l.cls + 1);
		const first = document.createElement('td');
		first.append(sw, l.name);
		const cells = [
			l.instance,
			l.mask ? `${l.mask.x1 - l.mask.x0} x ${l.mask.y1 - l.mask.y0}` : 'hidden',
			l.mask ? l.mask.count.toLocaleString() : '0',
			l.mask ? `${Math.round(l.occlusion * 100)}%` : '100%',
			l.projected ? `${Math.round(l.projected.truncated * 100)}%` : '100%',
		];
		tr.append(first, ...cells.map((c) => Object.assign(document.createElement('td'), { textContent: String(c) })));
		body.append(tr);
	}
	table.append(body);
	el.labels.replaceChildren(table);
}

function setPass(pass) {
	state.pass = pass;
	for (const b of document.querySelectorAll('.sd-pass')) b.setAttribute('aria-selected', String(b.dataset.pass === pass));
	el.legend.textContent = `${PASSES[pass]} Solid box: tight mask. Dashed box: the 3D bounding box projected into the frame.`;
	drawFrame();
}

// ---- Seeds --------------------------------------------------------------------

function setSeed(n) {
	const seed = Math.max(0, Math.min(2 ** 31 - 1, Math.floor(Number(n) || 0)));
	state.seed = seed;
	el.seed.value = String(seed);
	el.range.value = String(Math.min(999, seed));
	try {
		const u = new URL(location.href);
		u.searchParams.set('seed', String(seed));
		history.replaceState(null, '', u);
	} catch {
		/* the address bar is cosmetic */
	}
	drawFrame();
}

// ---- Classes and catalog --------------------------------------------------------

function renderClassList() {
	el.classes.replaceChildren(
		...state.classes.map((c, i) => {
			const li = document.createElement('li');
			if (c.failed) li.className = 'is-error';
			const img = Object.assign(document.createElement('img'), { alt: '', loading: 'lazy' });
			if (c.thumb) img.src = c.thumb;
			else img.style.visibility = 'hidden';
			const name = document.createElement('div');
			name.className = 'sd-name';
			const strong = Object.assign(document.createElement('strong'), { textContent: c.name });
			const sub = Object.assign(document.createElement('span'), {
				textContent: c.failed ? `Could not load: ${c.failed}` : c.model ? `${c.title || 'Custom GLB'} (${c.model.size.x.toFixed(2)} x ${c.model.size.y.toFixed(2)} x ${c.model.size.z.toFixed(2)} m)` : 'Loading the model...',
			});
			name.append(strong, sub);
			const x = Object.assign(document.createElement('button'), { type: 'button', className: 'sd-x', textContent: '×' });
			x.setAttribute('aria-label', `Remove ${c.name}`);
			x.addEventListener('click', () => removeClass(i));
			li.append(img, name, x);
			return li;
		}),
	);
}

async function addClass(c) {
	if (state.classes.length >= LIMITS.maxClasses) return setStatus(`A recipe holds at most ${LIMITS.maxClasses} classes.`, 'err');
	state.classes.push({ ...c, name: uniqueName(c.name) });
	renderClassList();
	refreshRecipe();
	await afterClassesChange();
}

async function removeClass(i) {
	state.classes.splice(i, 1);
	renderClassList();
	refreshRecipe();
	await afterClassesChange();
}

async function afterClassesChange() {
	const token = ++state.frameId;
	if (state.classes.some((c) => !c.model && !c.failed)) {
		el.loading.classList.remove('is-done');
		el.loadingText.textContent = 'Loading the models...';
	}
	await ensureModels();
	if (token !== state.frameId) return;
	el.loading.classList.add('is-done');
	const failed = state.classes.filter((c) => c.failed);
	setStatus(failed.length ? `${failed.map((c) => c.name).join(', ')} did not load. Remove it or use another model.` : '', failed.length ? 'err' : '');
	drawFrame();
}

function fromCatalogItem(item) {
	return { name: item.name, title: item.title, thumb: item.thumb, url: item.url, source: { type: 'catalog', id: item.name } };
}

let searchToken = 0;
async function search(q) {
	const token = ++searchToken;
	el.resultsNote.textContent = 'Searching the catalog...';
	try {
		const r = await fetch(`/api/catalog?kind=object&limit=9${q ? `&q=${encodeURIComponent(q)}` : ''}`);
		if (!r.ok) throw new Error(`catalog answered ${r.status}`);
		const body = await r.json();
		if (token !== searchToken) return;
		const items = body.items || [];
		el.results.replaceChildren(
			...items.map((item) => {
				const li = document.createElement('li');
				const b = document.createElement('button');
				b.type = 'button';
				b.className = 'sd-result';
				b.setAttribute('role', 'option');
				const img = Object.assign(document.createElement('img'), { alt: '', loading: 'lazy', src: item.thumb || '' });
				const span = Object.assign(document.createElement('span'), { textContent: item.title || item.name });
				b.append(img, span);
				b.addEventListener('click', () => addClass(fromCatalogItem(item)));
				li.append(b);
				return li;
			}),
		);
		el.resultsNote.textContent = items.length ? `${body.matched ?? items.length} CC0 objects match. Click one to add it as a class.` : 'Nothing matches. Try a broader word such as "box", "chair" or "tool".';
	} catch (err) {
		if (token !== searchToken) return;
		el.results.replaceChildren();
		el.resultsNote.textContent = `The catalog is not answering (${err.message}). Check your connection and type again.`;
	}
}

async function loadDefaults() {
	const items = await Promise.all(
		DEFAULT_IDS.map((id) =>
			fetch(`/api/catalog?id=${encodeURIComponent(`object:${id}`)}`)
				.then((r) => (r.ok ? r.json() : null))
				.then((b) => b?.item || null)
				.catch(() => null),
		),
	);
	for (const item of items) if (item) state.classes.push({ ...fromCatalogItem(item), name: uniqueName(item.name) });
}

// ---- Render, pay, poll ----------------------------------------------------------

async function api(body) {
	const r = await fetch('/api/synthetic', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	return r;
}

function fail(r, body) {
	if (r.status === 429) return 'You have used the free previews for this hour. Try again later, or render a paid job.';
	if (r.status === 503) return body?.error_description || 'The renderer is not online yet. The recipe is valid and priced, so you can copy it and render it once the renderer is up.';
	if (r.status === 404) return 'The dataset API is not reachable from this address. Open three.ws/synthetic to price and render recipes.';
	return body?.error_description || `The request failed (${r.status}). Try again in a minute.`;
}

async function showChallenge() {
	const r = await api({ recipe: current.input });
	if (r.status !== 402) {
		const body = await r.json().catch(() => null);
		return setStatus(fail(r, body), 'err');
	}
	let accepts = [];
	try {
		accepts = JSON.parse(atob(r.headers.get('payment-required') || '')).accepts || [];
	} catch {
		accepts = [];
	}
	const sol = accepts.find((a) => String(a.network).startsWith('solana')) || accepts[0];
	const usdc = sol ? (Number(sol.amount ?? sol.maxAmountRequired) / 1e6).toFixed(2) : null;
	const body = JSON.stringify(current.input);
	const q = quoteRecipe(current.result.recipe);
	el.pay.hidden = false;
	el.pay.replaceChildren();
	const p = document.createElement('p');
	p.innerHTML = `<strong>${usdc ? `${usdc} USDC` : `$${q.total_usdc.toFixed(2)}`}</strong> on Solana, settled over x402. The renderer starts after the payment verifies. This page never moves funds: pay with an x402 client or an agent wallet.`;
	const pre = document.createElement('pre');
	pre.textContent = `curl -X POST https://three.ws/api/synthetic \\\n  -H 'content-type: application/json' \\\n  -d '${body.replace(/'/g, "'\\''")}'`;
	const copy = Object.assign(document.createElement('button'), { type: 'button', className: 'sd-btn', textContent: 'Copy curl' });
	copy.style.marginTop = '8px';
	copy.addEventListener('click', () => copyText(pre.textContent, 'Copied the curl command.'));
	const mcp = document.createElement('p');
	mcp.innerHTML = 'Agents can call the <strong>generate_synthetic_dataset</strong> MCP tool for the same quote and route.';
	el.pay.append(p, pre, copy, mcp);
	setStatus(sol ? 'Payment details are live. Nothing was charged.' : 'Payment details loaded.', 'ok');
}

function renderJob(job) {
	el.job.hidden = false;
	el.job.replaceChildren();
	const head = document.createElement('div');
	if (job.status === 'error') {
		head.innerHTML = '<strong>The render failed.</strong>';
		const msg = Object.assign(document.createElement('p'), { textContent: job.error || 'The renderer reported an error. Start it again.' });
		el.job.append(head, msg);
		return;
	}
	const pct = Math.round((job.progress || 0) * 100);
	head.innerHTML = job.status === 'done' ? '<strong>Dataset ready</strong>' : `<strong>${job.stage_label || job.stage}</strong> (${job.images_done || 0} of ${job.images} images)`;
	const bar = document.createElement('div');
	bar.className = 'sd-bar';
	bar.setAttribute('role', 'progressbar');
	bar.setAttribute('aria-valuenow', String(pct));
	bar.innerHTML = `<span style="width:${pct}%"></span>`;
	el.job.append(head, bar);
	if (job.status === 'done') {
		const s = job.summary || {};
		const hist = s.class_histogram ? Object.entries(s.class_histogram).map(([k, v]) => `${k} ${v}`).join(', ') : '';
		el.job.append(Object.assign(document.createElement('p'), { textContent: `${s.images ?? job.images} images, ${s.annotations ?? 0} annotations${hist ? ` (${hist})` : ''}. COCO, YOLO and KITTI with masks, depth and normals.` }));
		if (job.files?.preview_grid) el.job.append(Object.assign(document.createElement('img'), { src: job.files.preview_grid, alt: 'Preview grid of the rendered dataset' }));
		const links = document.createElement('div');
		links.className = 'sd-links';
		for (const [key, label] of [['zip', 'Download dataset (zip)'], ['report', 'Report (json)'], ['coco', 'COCO'], ['manifest', 'FiftyOne manifest']]) {
			if (!job.files?.[key]) continue;
			links.append(Object.assign(document.createElement('a'), { className: 'sd-btn', href: job.files[key], textContent: label, rel: 'noopener' }));
		}
		el.job.append(links);
	}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function follow(jobId, token) {
	let failures = 0;
	for (;;) {
		if (token !== state.runToken) return;
		try {
			const r = await fetch(`/api/synthetic?job=${encodeURIComponent(jobId)}`);
			const job = await r.json();
			if (!r.ok) throw new Error(job?.error_description || `status ${r.status}`);
			failures = 0;
			renderJob(job);
			if (job.status === 'done') {
				try { sessionStorage.removeItem('sd-job'); } catch { /* storage is optional */ }
				return setStatus('Done. Download the zip from the card above.', 'ok');
			}
			if (job.status === 'error') return setStatus('The render failed.', 'err');
			setStatus(job.stage_label || 'Rendering...');
		} catch (err) {
			failures += 1;
			if (failures >= 5) return setStatus(`Lost contact with the renderer (${err.message}). Reload this page to resume the job.`, 'err');
		}
		await sleep(4000);
	}
}

async function run() {
	if (!current.result?.ok) return;
	const free = current.result.recipe.images <= PRICING.free_preview_images && !current.result.recipe.photoreal;
	el.run.disabled = true;
	try {
		if (!free) return await showChallenge();
		setStatus('Starting the render...');
		const r = await api({ recipe: current.input });
		const body = await r.json().catch(() => null);
		if (!r.ok) return setStatus(fail(r, body), 'err');
		const token = ++state.runToken;
		try { sessionStorage.setItem('sd-job', body.job); } catch { /* storage is optional */ }
		renderJob(body);
		await follow(body.job, token);
	} catch (err) {
		setStatus(`Could not reach the server (${err.message}). Check your connection and try again.`, 'err');
	} finally {
		el.run.disabled = !current.result?.ok;
	}
}

async function copyText(text, ok) {
	try {
		await navigator.clipboard.writeText(text);
		setStatus(ok, 'ok');
	} catch {
		setStatus('Your browser blocked the clipboard. Select the text and copy it by hand.', 'err');
	}
}

// ---- Wire up ----------------------------------------------------------------------

let redrawTimer = 0;
function changed({ redraw = true } = {}) {
	refreshRecipe();
	if (!redraw) return;
	clearTimeout(redrawTimer);
	redrawTimer = setTimeout(drawFrame, 120);
}

async function boot() {
	el.scene.replaceChildren(...SCENES.map((s) => Object.assign(document.createElement('option'), { value: s, textContent: s[0].toUpperCase() + s.slice(1) })));
	state.three = initThree();
	if (!state.three) {
		el.loading.classList.remove('is-done');
		el.loadingText.textContent = 'This browser cannot start WebGL, so the live preview is off. The recipe builder and rendering still work.';
	}
	const seed = Number(new URL(location.href).searchParams.get('seed'));
	state.seed = Number.isInteger(seed) && seed >= 0 ? seed : 0;
	el.seed.value = String(state.seed);
	el.range.value = String(Math.min(999, state.seed));

	for (const input of [el.scene, el.res, el.objMin, el.objMax, el.scale, el.tilt, el.hue, el.light, el.dist]) input.addEventListener('input', () => changed());
	for (const input of [el.images, el.baseSeed, el.photoreal]) input.addEventListener('input', () => changed({ redraw: false }));
	el.seed.addEventListener('change', () => setSeed(el.seed.value));
	el.range.addEventListener('input', () => setSeed(el.range.value));
	el.prev.addEventListener('click', () => setSeed(state.seed - 1));
	el.next.addEventListener('click', () => setSeed(state.seed + 1));
	el.shuffle.addEventListener('click', () => setSeed(Math.floor(Math.random() * 1_000_000)));
	el.showBoxes.addEventListener('change', drawFrame);
	for (const b of document.querySelectorAll('.sd-pass')) b.addEventListener('click', () => setPass(b.dataset.pass));
	el.run.addEventListener('click', run);
	el.copyJson.addEventListener('click', () => current.result?.ok && copyText(JSON.stringify(current.input, null, 2), 'Copied the recipe as JSON.'));
	el.copyYaml.addEventListener('click', () => current.result?.ok && copyText(recipeToYaml(current.result.recipe), 'Copied the recipe as YAML.'));
	el.glb.addEventListener('submit', (e) => {
		e.preventDefault();
		let url;
		try {
			url = new URL(el.glbUrl.value.trim());
		} catch {
			return setStatus('That is not a URL. Paste the full https address of a .glb file.', 'err');
		}
		if (url.protocol !== 'https:') return setStatus('Only https URLs work, because the renderer fetches the file itself.', 'err');
		const file = decodeURIComponent(url.pathname.split('/').pop() || 'model').replace(/\.glb$/i, '');
		el.glbUrl.value = '';
		addClass({ name: file, title: 'Custom GLB', source: { type: 'glb', url: url.href } });
	});
	let qTimer = 0;
	el.q.addEventListener('input', () => {
		clearTimeout(qTimer);
		qTimer = setTimeout(() => search(el.q.value.trim()), 250);
	});
	window.addEventListener('resize', () => {
		clearTimeout(redrawTimer);
		redrawTimer = setTimeout(drawFrame, 200);
	});
	el.legend.textContent = PASSES.rgb;

	refreshRecipe();
	search('');
	await loadDefaults();
	renderClassList();
	refreshRecipe();
	await afterClassesChange();
	setPass('rgb');

	let resume = null;
	try { resume = sessionStorage.getItem('sd-job'); } catch { /* storage is optional */ }
	if (resume && /^[0-9a-f]{40}$/.test(resume)) {
		const token = ++state.runToken;
		setStatus('Resuming your last render...');
		follow(resume, token);
	}
}

boot();
