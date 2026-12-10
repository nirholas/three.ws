// CopcViewer: stream a COPC point cloud into three.js with level of detail.
//
// The page never downloads the whole file. A Web Worker (copc-worker.js) reads
// the octree hierarchy and decodes only the nodes copc-lod.js asks for, by HTTP
// range request or from a local File. Colour, intensity, classification and
// elevation modes, eye-dome lighting, a section box and a click-to-measure tool
// all run in the page; the load itself is bounded by a point budget so frame
// rate does not depend on the size of the file.

import {
	Scene,
	PerspectiveCamera,
	WebGLRenderTarget,
	DepthTexture,
	UnsignedIntType,
	NearestFilter,
	BufferGeometry,
	BufferAttribute,
	Points,
	ShaderMaterial,
	Group,
	Frustum,
	Matrix4,
	Vector2,
	Vector3,
	Vector4,
	Sphere,
	Mesh,
	PlaneGeometry,
	OrthographicCamera,
	Line,
	LineBasicMaterial,
	SphereGeometry,
	MeshBasicMaterial,
	Color,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { selectNodes, NodeCache, rootKey, nodeBounds } from './copc-lod.js';
import { createRenderer } from '../webgl-support.js';
import { LENS, ORBIT } from '../render/standards.js';

export const COLOR_MODES = ['rgb', 'intensity', 'classification', 'elevation'];
const MODE_INDEX = { rgb: 0, intensity: 1, classification: 2, elevation: 3 };

// ASPRS standard classification colours (0 to 18), grey beyond.
const CLASS_COLORS = [
	'#8b8b8b', '#b8b8b8', '#9a6b3d', '#9ad06b', '#4fae4a', '#1f7a35', '#e0533c', '#d93fd0', '#8b8b8b', '#3a8fe0',
	'#7a7a7a', '#5d5d6b', '#f2c744', '#f29a44', '#7d5cd6', '#c9c9c9', '#c9c9c9', '#47b5b5', '#e03a6b',
].map((c) => new Color(c));
while (CLASS_COLORS.length < 32) CLASS_COLORS.push(new Color('#8b8b8b'));

const VERT = /* glsl */ `
attribute vec3 color;
attribute float intensity;
attribute float classification;
uniform float uSize;
uniform float uScale;      // viewport height / (2 tan(fov/2))
uniform float uSpacing;    // point spacing of the node being drawn, metres
uniform float uMinPx;
uniform float uMaxPx;
varying vec3 vLocal;
varying vec3 vColor;
varying float vIntensity;
varying float vClass;
void main() {
	vLocal = position;
	vColor = color;
	vIntensity = intensity;
	vClass = classification;
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	gl_Position = projectionMatrix * mv;
	float px = uSize * uSpacing * uScale / max(-mv.z, 0.01);
	gl_PointSize = clamp(px, uMinPx, uMaxPx);
}
`;

const FRAG = /* glsl */ `
uniform int uMode;
uniform float uIntensityMax;
uniform vec2 uZRange;
uniform vec3 uPalette[32];
uniform bool uBoxOn;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
varying vec3 vLocal;
varying vec3 vColor;
varying float vIntensity;
varying float vClass;

vec3 ramp(float t) {
	t = clamp(t, 0.0, 1.0);
	vec3 a = vec3(0.18, 0.20, 0.55);
	vec3 b = vec3(0.10, 0.65, 0.75);
	vec3 c = vec3(0.45, 0.80, 0.30);
	vec3 d = vec3(0.98, 0.85, 0.25);
	vec3 e = vec3(0.90, 0.30, 0.20);
	if (t < 0.25) return mix(a, b, t / 0.25);
	if (t < 0.5) return mix(b, c, (t - 0.25) / 0.25);
	if (t < 0.75) return mix(c, d, (t - 0.5) / 0.25);
	return mix(d, e, (t - 0.75) / 0.25);
}

void main() {
	if (uBoxOn && (any(lessThan(vLocal, uBoxMin)) || any(greaterThan(vLocal, uBoxMax)))) discard;
	vec2 q = gl_PointCoord * 2.0 - 1.0;
	if (dot(q, q) > 1.0) discard;
	vec3 col;
	if (uMode == 0) col = vColor;
	else if (uMode == 1) { float i = clamp(vIntensity / max(uIntensityMax, 1.0), 0.0, 1.0); col = vec3(pow(i, 0.7)); }
	else if (uMode == 2) col = uPalette[int(clamp(vClass, 0.0, 31.0))];
	else col = ramp((vLocal.z - uZRange.x) / max(uZRange.y - uZRange.x, 1e-3));
	gl_FragColor = vec4(col, 1.0);
}
`;

const EDL_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Eye-dome lighting (Boucheny 2009): darken a pixel in proportion to how much
// nearer its neighbours are, which reads depth edges without any normals.
const EDL_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uNear;
uniform float uFar;
uniform float uStrength;
uniform float uRadius;
varying vec2 vUv;
float lin(vec2 uv) {
	float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
	return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}
void main() {
	vec4 c = texture2D(tColor, vUv);
	float raw = texture2D(tDepth, vUv).x;
	if (raw >= 1.0) { gl_FragColor = c; return; }
	float zc = log2(lin(vUv));
	vec2 off[4];
	off[0] = vec2(uRadius, 0.0) * uTexel;
	off[1] = vec2(-uRadius, 0.0) * uTexel;
	off[2] = vec2(0.0, uRadius) * uTexel;
	off[3] = vec2(0.0, -uRadius) * uTexel;
	float sum = 0.0;
	for (int i = 0; i < 4; i++) {
		vec2 uv = vUv + off[i];
		if (texture2D(tDepth, uv).x >= 1.0) continue;
		sum += max(0.0, zc - log2(lin(uv)));
	}
	float shade = exp(-sum * 300.0 * uStrength);
	gl_FragColor = vec4(c.rgb * shade, c.a);
}
`;

export class CopcViewer {
	/**
	 * @param {HTMLElement} host  Element the canvas and measure labels are added to.
	 * @param {object} [o]
	 * @param {string} [o.background]
	 * @param {(s: object) => void} [o.onStats]   Called about twice a second with fps, points, nodes.
	 * @param {(m: object) => void} [o.onMeasure] Called whenever the measurement changes.
	 * @param {(s: string, kind?: string) => void} [o.onStatus]
	 */
	constructor(host, { background = '#0b0d10', onStats, onMeasure, onStatus } = {}) {
		this.host = host;
		this.onStats = onStats || (() => {});
		this.onMeasure = onMeasure || (() => {});
		this.onStatus = onStatus || (() => {});
		this.budget = 2_500_000;
		this.colorMode = 'rgb';
		this.pointSize = 1.5;
		this.edl = true;
		this.edlStrength = 1;
		this.box = null; // { min: [x,y,z], max: [x,y,z] } in local coordinates
		this.measuring = false;
		this.origin = [0, 0, 0];
		this.info = null;

		this.renderer = createRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
		this.renderer.setClearColor(new Color(background));
		this.canvas = this.renderer.domElement;
		this.canvas.style.display = 'block';
		this.canvas.style.width = '100%';
		this.canvas.style.height = '100%';
		host.appendChild(this.canvas);

		this.scene = new Scene();
		this.cloud = new Group();
		this.overlay = new Group();
		this.scene.add(this.cloud, this.overlay);
		this.camera = new PerspectiveCamera(LENS.wide, 1, 0.1, 1000);
		this.controls = new OrbitControls(this.camera, this.canvas);
		this.controls.enableDamping = true;
		this.controls.dampingFactor = ORBIT.dampingFactor;
		this.controls.addEventListener('change', () => this.invalidate());

		this.material = new ShaderMaterial({
			vertexShader: VERT,
			fragmentShader: FRAG,
			uniforms: {
				uSize: { value: this.pointSize },
				uScale: { value: 800 },
				uSpacing: { value: 1 },
				uMinPx: { value: 1 },
				uMaxPx: { value: 14 },
				uMode: { value: 0 },
				uIntensityMax: { value: 1 },
				uZRange: { value: new Vector2(0, 1) },
				uPalette: { value: CLASS_COLORS.map((c) => new Vector3(c.r, c.g, c.b)) },
				uBoxOn: { value: false },
				uBoxMin: { value: new Vector3() },
				uBoxMax: { value: new Vector3() },
			},
		});

		this.rt = new WebGLRenderTarget(4, 4, { minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(4, 4, UnsignedIntType) });
		this.edlMaterial = new ShaderMaterial({
			vertexShader: EDL_VERT,
			fragmentShader: EDL_FRAG,
			uniforms: {
				tColor: { value: this.rt.texture },
				tDepth: { value: this.rt.depthTexture },
				uTexel: { value: new Vector2() },
				uNear: { value: 0.1 },
				uFar: { value: 1000 },
				uStrength: { value: 1 },
				uRadius: { value: 1.4 },
			},
			depthTest: false,
			depthWrite: false,
		});
		this.quadScene = new Scene();
		this.quadScene.add(new Mesh(new PlaneGeometry(2, 2), this.edlMaterial));
		this.quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

		this.worker = null;
		this.seq = 0;
		this.pending = new Map();
		this.nodes = new Map();
		this.pages = new Set();
		this.loading = new Set();
		this.pagesLoading = new Set();
		this.meshes = new Map(); // key -> Points
		this.cache = new NodeCache(this.budget * 2);
		this.selection = [];
		this.dirty = true;
		this.lastSelectAt = 0;
		this.selectedPoints = 0;
		this.frames = 0;
		this.fpsT0 = performance.now();
		this.statsAt = 0;
		this.fps = 0;
		this.frameMsTotal = 0;
		this.viewKey = '';
		this.disposed = false;
		this.frustum = new Frustum();
		this.pv = new Matrix4();
		this.sphere = new Sphere();
		this.tmp = new Vector3();
		this.measurePoints = [];
		this.measureGroup = new Group();
		this.overlay.add(this.measureGroup);
		this.labels = [];
		this.intensityMax = 1;

		this.resizeObserver = new ResizeObserver(() => this.resize());
		this.resizeObserver.observe(host);
		this.onPointer = (e) => this.handlePointer(e);
		this.canvas.addEventListener('pointerdown', (e) => {
			this.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
		});
		this.canvas.addEventListener('pointerup', this.onPointer);
		this.resize();
		this.loop = this.loop.bind(this);
		requestAnimationFrame(this.loop);
	}

	// ---- loading --------------------------------------------------------

	rpc(op, payload = {}, transfer) {
		return new Promise((resolve, reject) => {
			const id = ++this.seq;
			this.pending.set(id, { resolve, reject });
			this.worker.postMessage({ id, op, ...payload }, transfer || []);
		});
	}

	startWorker() {
		this.worker?.terminate();
		this.worker = new Worker(new URL('./copc-worker.js', import.meta.url), { type: 'module' });
		this.worker.onmessage = (e) => {
			const p = this.pending.get(e.data.id);
			if (!p) return;
			this.pending.delete(e.data.id);
			if (e.data.error) p.reject(new Error(e.data.error));
			else p.resolve(e.data);
		};
		this.worker.onerror = (e) => {
			for (const p of this.pending.values()) p.reject(new Error(e.message || 'The point cloud worker crashed.'));
			this.pending.clear();
		};
	}

	reset() {
		for (const m of this.meshes.values()) {
			this.cloud.remove(m);
			m.geometry.dispose();
		}
		this.meshes.clear();
		this.nodes.clear();
		this.pages.clear();
		this.loading.clear();
		this.pagesLoading.clear();
		this.cache = new NodeCache(this.budget * 2);
		this.selection = [];
		this.clearMeasure();
		this.intensityMax = 1;
	}

	/** Open a COPC file by URL or File. Resolves with the header summary. */
	async open({ url, file }) {
		this.reset();
		this.startWorker();
		this.onStatus('Reading the file header', 'loading');
		const { info } = await this.rpc('open', { url, file });
		this.info = info;
		this.origin = info.origin;
		for (const [k, n] of info.nodes) this.nodes.set(k, n);
		for (const k of info.pages) this.pages.add(k);
		this.cloud.position.set(0, 0, 0);
		this.applyBounds(info.min, info.max, info.cube, info.spacing);
		this.frameAll();
		this.material.uniforms.uIntensityMax.value = 1;
		this.invalidate();
		return info;
	}

	/** Open a plain PLY (for example Scene Capture output) as a single node. */
	async openPly(buffer) {
		this.reset();
		this.worker?.terminate();
		this.worker = null;
		const geom = new PLYLoader().parse(buffer);
		geom.computeBoundingBox();
		const bb = geom.boundingBox;
		const c = bb.getCenter(new Vector3());
		const pos = geom.getAttribute('position');
		const n = pos.count;
		const position = new Float32Array(n * 3);
		for (let i = 0; i < n; i++) {
			position[i * 3] = pos.getX(i) - c.x;
			position[i * 3 + 1] = pos.getY(i) - c.y;
			position[i * 3 + 2] = pos.getZ(i) - c.z;
		}
		const col = geom.getAttribute('color');
		let color;
		if (col) {
			color = new Uint8Array(n * 3);
			const scale = col.array instanceof Uint8Array ? 1 : 255;
			for (let i = 0; i < n; i++) {
				color[i * 3] = col.getX(i) * scale;
				color[i * 3 + 1] = col.getY(i) * scale;
				color[i * 3 + 2] = col.getZ(i) * scale;
			}
		}
		const size = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
		const half = size / 2;
		const cube = [-half, -half, -half, half, half, half];
		this.origin = [c.x, c.y, c.z];
		this.info = {
			pointCount: n,
			cube,
			spacing: Math.max(size / Math.cbrt(n), 1e-4),
			min: [bb.min.x, bb.min.y, bb.min.z],
			max: [bb.max.x, bb.max.y, bb.max.z],
			origin: this.origin,
			hasRgb: !!color,
			wkt: '',
			ply: true,
		};
		this.nodes.set(rootKey, { pointCount: n });
		this.applyBounds(this.info.min, this.info.max, cube, this.info.spacing, true);
		this.addNode({ key: rootKey, count: n, position, color });
		this.frameAll();
		this.invalidate();
		return this.info;
	}

	applyBounds(min, max, cube, spacing, relative = false) {
		const o = this.origin;
		this.cube = cube;
		this.spacing = spacing;
		this.localMin = [min[0] - o[0], min[1] - o[1], min[2] - o[2]];
		this.localMax = [max[0] - o[0], max[1] - o[1], max[2] - o[2]];
		this.localCube = relative ? cube : cube;
		this.cubeFrame = relative ? [0, 0, 0] : o;
		this.material.uniforms.uZRange.value.set(this.localMin[2], this.localMax[2]);
		const diag = Math.hypot(this.localMax[0] - this.localMin[0], this.localMax[1] - this.localMin[1], this.localMax[2] - this.localMin[2]);
		this.diag = diag || 1;
		this.camera.near = Math.max(this.diag * 1e-4, 0.02);
		this.camera.far = this.diag * 30;
		this.camera.updateProjectionMatrix();
		this.setBox(null);
	}

	frameAll() {
		const c = [
			(this.localMin[0] + this.localMax[0]) / 2,
			(this.localMin[1] + this.localMax[1]) / 2,
			(this.localMin[2] + this.localMax[2]) / 2,
		];
		this.controls.target.set(c[0], c[1], c[2]);
		// Look from above and the side; Z is up for survey data.
		this.camera.up.set(0, 0, 1);
		this.camera.position.set(c[0] + this.diag * 0.55, c[1] - this.diag * 0.55, c[2] + this.diag * 0.45);
		this.controls.update();
		this.invalidate();
	}

	/** Look straight down, as a plan view. */
	planView() {
		const t = this.controls.target;
		this.camera.position.set(t.x, t.y - 0.001, t.z + this.diag * 0.9);
		this.controls.update();
		this.invalidate();
	}

	// ---- nodes ----------------------------------------------------------

	addNode(d) {
		if (this.meshes.has(d.key)) return;
		const g = new BufferGeometry();
		g.setAttribute('position', new BufferAttribute(d.position, 3));
		const n = d.count;
		g.setAttribute('color', new BufferAttribute(d.color || new Uint8Array(n * 3).fill(200), 3, true));
		const intensity = new Float32Array(n);
		if (d.intensity) {
			let max = this.intensityMax;
			for (let i = 0; i < n; i++) {
				intensity[i] = d.intensity[i];
				if (d.intensity[i] > max) max = d.intensity[i];
			}
			if (max > this.intensityMax) {
				this.intensityMax = max;
				this.material.uniforms.uIntensityMax.value = max;
			}
		}
		g.setAttribute('intensity', new BufferAttribute(intensity, 1));
		const cls = new Float32Array(n);
		if (d.classification) for (let i = 0; i < n; i++) cls[i] = d.classification[i];
		g.setAttribute('classification', new BufferAttribute(cls, 1));
		const b = nodeBounds(this.localCube, d.key, this.cubeFrame);
		g.boundingSphere = new Sphere(new Vector3(...b.center), b.radius);
		const mesh = new Points(g, this.material);
		mesh.frustumCulled = false;
		mesh.userData = { key: d.key, spacing: this.spacing / 2 ** Number(d.key.split('-')[0]), positions: d.position, count: n };
		mesh.onBeforeRender = () => {
			this.material.uniforms.uSpacing.value = mesh.userData.spacing;
		};
		mesh.visible = false;
		this.cloud.add(mesh);
		this.meshes.set(d.key, mesh);
		this.cache.add(d.key, n);
	}

	async fetchNode(key) {
		if (this.loading.has(key) || this.meshes.has(key) || !this.worker) return;
		this.loading.add(key);
		try {
			const d = await this.rpc('node', { key });
			if (!this.disposed) this.addNode(d);
		} catch (err) {
			this.onStatus(`A part of the cloud failed to load: ${err.message}`, 'error');
		} finally {
			this.loading.delete(key);
			this.invalidate(true);
		}
	}

	async fetchPage(key) {
		if (this.pagesLoading.has(key) || !this.worker) return;
		this.pagesLoading.add(key);
		try {
			const r = await this.rpc('page', { key });
			for (const [k, n] of r.nodes) this.nodes.set(k, n);
			this.pages.delete(key);
			for (const k of r.pages) this.pages.add(k);
		} catch (err) {
			this.onStatus(`The octree index failed to load: ${err.message}`, 'error');
		} finally {
			this.pagesLoading.delete(key);
			this.invalidate(true);
		}
	}

	// ---- selection and drawing -----------------------------------------

	invalidate(reselect = false) {
		this.dirty = true;
		if (reselect) this.lastSelectAt = 0;
	}

	select() {
		if (!this.info) return;
		this.camera.updateMatrixWorld();
		this.pv.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
		this.frustum.setFromProjectionMatrix(this.pv);
		const cam = this.camera.position;
		const box = this.box;
		const res = selectNodes({
			nodes: this.nodes,
			hasPage: (k) => this.pages.has(k),
			cube: this.localCube,
			spacing: this.spacing,
			origin: this.cubeFrame,
			camera: [cam.x, cam.y, cam.z],
			visible: (c, r) => {
				this.sphere.center.set(c[0], c[1], c[2]);
				this.sphere.radius = r;
				return this.frustum.intersectsSphere(this.sphere);
			},
			fovY: (this.camera.fov * Math.PI) / 180,
			viewportHeight: this.canvas.height,
			budget: this.budget,
			cullBox: box
				? (k, b) => b.max[0] < box.min[0] || b.min[0] > box.max[0] || b.max[1] < box.min[1] || b.min[1] > box.max[1] || b.max[2] < box.min[2] || b.min[2] > box.max[2]
				: undefined,
		});
		this.selection = res.keys;
		this.selectedPoints = res.points;
		for (const p of res.needPages.slice(0, 4)) this.fetchPage(p);
		let started = 0;
		for (const key of res.keys) {
			if (this.meshes.has(key)) continue;
			if (this.loading.size + started >= 6) break;
			started++;
			this.fetchNode(key);
		}
		this.cache.touch(res.keys);
		const keep = new Set(res.keys);
		for (const key of this.cache.evict(keep)) {
			const m = this.meshes.get(key);
			if (m) {
				this.cloud.remove(m);
				m.geometry.dispose();
				this.meshes.delete(key);
			}
		}
		const on = new Set(res.keys);
		let drawn = 0;
		for (const [key, m] of this.meshes) {
			m.visible = on.has(key);
			if (m.visible) drawn += m.userData.count;
		}
		this.drawnPoints = drawn;
	}

	resize() {
		const w = Math.max(1, this.host.clientWidth);
		const h = Math.max(1, this.host.clientHeight);
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		this.renderer.setPixelRatio(dpr);
		this.renderer.setSize(w, h, false);
		const pw = Math.floor(w * dpr);
		const ph = Math.floor(h * dpr);
		this.rt.setSize(pw, ph);
		this.edlMaterial.uniforms.uTexel.value.set(1 / pw, 1 / ph);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.invalidate(true);
	}

	setColorMode(mode) {
		this.colorMode = mode;
		this.material.uniforms.uMode.value = MODE_INDEX[mode] ?? 0;
		this.invalidate();
	}

	setPointSize(v) {
		this.pointSize = v;
		this.material.uniforms.uSize.value = v;
		this.invalidate();
	}

	setBudget(points) {
		this.budget = points;
		this.cache.capacity = points * 2;
		this.invalidate(true);
	}

	setEdl(on, strength = this.edlStrength) {
		this.edl = on;
		this.edlStrength = strength;
		this.edlMaterial.uniforms.uStrength.value = strength;
		this.invalidate();
	}

	/** Section box in local coordinates, or null for none. */
	setBox(box) {
		this.box = box;
		const u = this.material.uniforms;
		u.uBoxOn.value = !!box;
		if (box) {
			u.uBoxMin.value.set(...box.min);
			u.uBoxMax.value.set(...box.max);
		}
		this.invalidate(true);
	}

	/** Bounds of the loaded cloud in local coordinates. */
	localBounds() {
		return { min: this.localMin, max: this.localMax };
	}

	loop(now) {
		if (this.disposed) return;
		requestAnimationFrame(this.loop);
		const moving = this.controls.update();
		const view = this.camera.matrixWorldInverse.elements.join(',');
		if (view !== this.viewKey) {
			this.viewKey = view;
			this.dirty = true;
			this.lastSelectAt = 0;
		}
		if (this.info && now - this.lastSelectAt > 120 && (this.dirty || this.loading.size || this.pagesLoading.size)) {
			this.lastSelectAt = now;
			this.select();
			this.dirty = true;
		}
		if (this.dirty || moving || this.continuous) {
			const t0 = performance.now();
			this.draw();
			this.frameMsTotal += performance.now() - t0;
			this.frames++;
			this.dirty = !!(this.loading.size || this.pagesLoading.size);
		}
		const dt = now - this.fpsT0;
		if (dt > 500) {
			this.fps = this.frames / (dt / 1000);
			this.avgFrameMs = this.frames ? this.frameMsTotal / this.frames : 0;
			this.frames = 0;
			this.frameMsTotal = 0;
			this.fpsT0 = now;
			this.onStats({
				fps: this.fps,
				frameMs: this.avgFrameMs,
				points: this.drawnPoints || 0,
				nodes: this.selection.length,
				loading: this.loading.size + this.pagesLoading.size,
				total: this.info?.pointCount || 0,
			});
		}
	}

	draw() {
		const u = this.material.uniforms;
		const h = this.canvas.height;
		u.uScale.value = h / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
		this.updateLabels();
		if (this.edl) {
			this.renderer.setRenderTarget(this.rt);
			this.renderer.clear();
			this.renderer.render(this.scene, this.camera);
			this.renderer.setRenderTarget(null);
			const e = this.edlMaterial.uniforms;
			e.uNear.value = this.camera.near;
			e.uFar.value = this.camera.far;
			this.renderer.render(this.quadScene, this.quadCamera);
		} else {
			this.renderer.setRenderTarget(null);
			this.renderer.render(this.scene, this.camera);
		}
	}

	/** Drive the camera around the cloud every frame, for a repeatable frame-rate measurement. */
	async benchmark(seconds = 6) {
		const start = this.camera.position.clone();
		const t = this.controls.target.clone();
		const r = Math.hypot(start.x - t.x, start.y - t.y);
		const samples = [];
		this.continuous = true;
		const t0 = performance.now();
		let last = t0;
		await new Promise((resolve) => {
			const step = (now) => {
				const el = (now - t0) / 1000;
				const a = el * 0.6;
				this.camera.position.set(t.x + Math.cos(a) * r, t.y + Math.sin(a) * r, start.z);
				this.camera.lookAt(t);
				this.controls.update();
				if (el > 1.5) samples.push(now - last);
				last = now;
				if (el < seconds) requestAnimationFrame(step);
				else resolve();
			};
			requestAnimationFrame(step);
		});
		this.continuous = false;
		samples.sort((a, b) => a - b);
		const pct = (p) => samples[Math.min(samples.length - 1, Math.floor(samples.length * p))] || 0;
		const mean = samples.reduce((s, v) => s + v, 0) / (samples.length || 1);
		return { frames: samples.length, fps: 1000 / (mean || 1), p50Ms: pct(0.5), p95Ms: pct(0.95), points: this.drawnPoints || 0, budget: this.budget };
	}

	// ---- measure --------------------------------------------------------

	setMeasure(on) {
		this.measuring = on;
		this.canvas.style.cursor = on ? 'crosshair' : '';
		this.controls.enableDamping = !on;
	}

	clearMeasure() {
		this.measurePoints = [];
		this.rebuildMeasure();
	}

	handlePointer(e) {
		const d = this.downAt;
		if (!this.measuring || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 600) return;
		const rect = this.canvas.getBoundingClientRect();
		const hit = this.pick(e.clientX - rect.left, e.clientY - rect.top, 12);
		if (!hit) {
			this.onStatus('No point under the cursor. Click on the cloud.', 'info');
			return;
		}
		this.measurePoints.push(hit);
		this.rebuildMeasure();
	}

	/** Nearest drawn point to a screen position (CSS px), front-most within `radius` px. */
	pick(sx, sy, radius = 10) {
		this.camera.updateMatrixWorld();
		this.pv.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
		const m = this.pv.elements;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		let best = null;
		let bestDepth = Infinity;
		for (const mesh of this.meshes.values()) {
			if (!mesh.visible) continue;
			const p = mesh.userData.positions;
			const n = mesh.userData.count;
			for (let i = 0; i < n; i++) {
				const x = p[i * 3];
				const y = p[i * 3 + 1];
				const z = p[i * 3 + 2];
				const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
				if (cw <= 0) continue;
				const nx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / cw;
				const ny = (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw;
				const px = (nx * 0.5 + 0.5) * w;
				const py = (1 - (ny * 0.5 + 0.5)) * h;
				const dx = px - sx;
				const dy = py - sy;
				if (dx * dx + dy * dy > radius * radius) continue;
				// Prefer the closest to the camera, with a small pull toward the cursor.
				const score = cw + Math.sqrt(dx * dx + dy * dy) * 1e-3 * cw;
				if (score < bestDepth) {
					bestDepth = score;
					best = [x, y, z];
				}
			}
		}
		return best;
	}

	rebuildMeasure() {
		for (const c of [...this.measureGroup.children]) {
			this.measureGroup.remove(c);
			c.geometry?.dispose();
		}
		const pts = this.measurePoints;
		const radius = Math.max(this.diag * 0.004, 0.01);
		const dot = new MeshBasicMaterial({ color: 0xffd23f, depthTest: false });
		for (const p of pts) {
			const s = new Mesh(new SphereGeometry(radius, 12, 8), dot);
			s.position.set(...p);
			s.renderOrder = 10;
			this.measureGroup.add(s);
		}
		if (pts.length > 1) {
			const g = new BufferGeometry().setFromPoints(pts.map((p) => new Vector3(...p)));
			const line = new Line(g, new LineBasicMaterial({ color: 0xffd23f, depthTest: false }));
			line.renderOrder = 9;
			this.measureGroup.add(line);
		}
		for (const l of this.labels) l.remove();
		this.labels = [];
		const segs = [];
		let total = 0;
		for (let i = 1; i < pts.length; i++) {
			const d = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]];
			const len = Math.hypot(...d);
			total += len;
			segs.push({ length: len, horizontal: Math.hypot(d[0], d[1]), dz: d[2], dx: d[0], dy: d[1] });
			const el = document.createElement('div');
			el.className = 'rc-measure-label';
			el.textContent = formatLength(len);
			this.host.appendChild(el);
			this.labels.push(el);
			el._mid = new Vector3((pts[i][0] + pts[i - 1][0]) / 2, (pts[i][1] + pts[i - 1][1]) / 2, (pts[i][2] + pts[i - 1][2]) / 2);
		}
		this.onMeasure({ points: pts.map((p) => [p[0] + this.origin[0], p[1] + this.origin[1], p[2] + this.origin[2]]), segments: segs, total });
		this.invalidate();
	}

	updateLabels() {
		if (!this.labels.length) return;
		const w = this.canvas.clientWidth;
		const h = this.canvas.clientHeight;
		for (const el of this.labels) {
			this.tmp.copy(el._mid).project(this.camera);
			const behind = this.tmp.z > 1 || this.tmp.z < -1;
			el.style.display = behind ? 'none' : 'block';
			el.style.transform = `translate(${(this.tmp.x * 0.5 + 0.5) * w}px, ${(1 - (this.tmp.y * 0.5 + 0.5)) * h}px) translate(-50%, -140%)`;
		}
	}

	dispose() {
		this.disposed = true;
		this.resizeObserver.disconnect();
		this.worker?.terminate();
		this.reset();
		this.material.dispose();
		this.edlMaterial.dispose();
		this.rt.dispose();
		this.controls.dispose();
		this.renderer.dispose();
		this.canvas.remove();
	}
}

export function formatLength(m) {
	if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
	if (m >= 1) return `${m.toFixed(2)} m`;
	return `${(m * 100).toFixed(1)} cm`;
}

export { Vector4 };
