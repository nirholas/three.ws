// The print preview on /print: the prepared plate on the printer's own bed at
// true size, with the places that need support marked, and the finished
// printer file layer by layer.
//
// One millimetre is one unit and Z is up, as in the files it shows. The origin
// is the middle of the bed: plates are laid out centred, so both a plate and
// its G-code are moved there by the middle of the model itself, whatever corner
// the printer counts from.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { createRenderer } from './webgl-support.js';
import { LINE_KINDS } from './gcode-layers.js';
import { COLORS } from './print-colors.js';

/** Steeper than this from vertical, a surface needs something under it. */
const OVERHANG = -Math.sin((45 * Math.PI) / 180) - 1e-4;
const ON_BED_MM = 0.35;

const LINE_COLORS = LINE_KINDS.map((k) => new THREE.Color(COLORS[k]));

// Each line of plastic is a stretched six-sided bead, placed by the vertex
// shader. A million of them are one draw call.
const BEAD_VERTEX = `
attribute vec3 from; attribute vec3 to; attribute vec2 bead; attribute float kind;
uniform vec3 colors[${LINE_KINDS.length}]; uniform float topLayer;
varying vec3 vColor; varying vec3 vNormalW;
void main() {
	vec3 along = to - from; float len = max(length(along), 1e-4); vec3 d = along / len;
	vec3 side = normalize(vec3(-d.y, d.x, 0.0) + vec3(1e-6, 0.0, 0.0)); vec3 up = cross(d, side);
	vec3 c = mix(from - d * bead.x * 0.3, to + d * bead.x * 0.3, position.x);
	vec3 off = side * position.y * bead.x * 0.5 + up * position.z * bead.y * 0.5;
	vNormalW = normalize(side * position.y / bead.x + up * position.z / bead.y);
	vColor = colors[int(kind + 0.5)] * (to.z > topLayer - 0.01 ? 1.0 : 0.72);
	gl_Position = projectionMatrix * modelViewMatrix * vec4(c + off - vec3(0.0, 0.0, bead.y * 0.5), 1.0);
}`;
const BEAD_FRAGMENT = `
varying vec3 vColor; varying vec3 vNormalW;
void main() {
	vec3 n = normalize(vNormalW);
	float light = 0.45 + 0.4 * max(dot(n, normalize(vec3(-0.5, -0.8, 0.9))), 0.0) + 0.25 * max(n.z, 0.0);
	gl_FragColor = vec4(vColor * light, 1.0);
	#include <colorspace_fragment>
}`;

/** Above this many lines, beads are drawn with four sides and no ends. */
const MANY_LINES = 200_000;
/** How deep the inside is drawn below the layer on top. */
const INSIDE_LAYERS = 12;

function beadGeometry(simple) {
	const ring = simple ? [[1, 0], [0, 1], [-1, 0], [0, -1]] : [[1, 0], [0.5, 1], [-0.5, 1], [-1, 0], [-0.5, -1], [0.5, -1]];
	const sides = ring.length;
	const at = [];
	for (const x of [0, 1]) for (const [a, b] of ring) at.push(x, a, b);
	const index = [];
	for (let i = 0; i < sides; i += 1) {
		const j = (i + 1) % sides;
		index.push(i, j, i + sides, j, j + sides, i + sides);
	}
	if (!simple) for (let i = 1; i < sides - 1; i += 1) index.push(0, i + 1, i, sides, i + sides, i + sides + 1);
	const g = new THREE.InstancedBufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
	g.setIndex(index);
	return g;
}

function beads(lines, kinds, simple) {
	const geometry = beadGeometry(simple);
	const data = new THREE.InstancedInterleavedBuffer(lines, 8);
	geometry.setAttribute('from', new THREE.InterleavedBufferAttribute(data, 3, 0));
	geometry.setAttribute('to', new THREE.InterleavedBufferAttribute(data, 3, 3));
	geometry.setAttribute('bead', new THREE.InterleavedBufferAttribute(data, 2, 6));
	geometry.setAttribute('kind', new THREE.InstancedBufferAttribute(kinds, 1));
	const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader: BEAD_VERTEX, fragmentShader: BEAD_FRAGMENT, uniforms: { colors: { value: LINE_COLORS }, topLayer: { value: 0 } } }));
	mesh.frustumCulled = false;
	return mesh;
}

/** Area of a plate that hangs with nothing under it, as vertex colours on the way. */
export function paintOverhangs(geometry) {
	const p = geometry.getAttribute('position');
	const colors = new Float32Array(p.count * 3);
	const [plain, marked] = [new THREE.Color(COLORS.model), new THREE.Color(COLORS.overhang)];
	const [a, b, c, u, v] = Array.from({ length: 5 }, () => new THREE.Vector3());
	let area = 0;
	for (let i = 0; i < p.count; i += 3) {
		a.fromBufferAttribute(p, i);
		b.fromBufferAttribute(p, i + 1);
		c.fromBufferAttribute(p, i + 2);
		const n = u.subVectors(b, a).cross(v.subVectors(c, a));
		const twice = n.length();
		const hangs = twice > 0 && n.z / twice < OVERHANG && Math.min(a.z, b.z, c.z) > ON_BED_MM;
		if (hangs) area += twice / 2;
		for (let k = 0; k < 3; k += 1) (hangs ? marked : plain).toArray(colors, (i + k) * 3);
	}
	geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	return area;
}

function bedGroup([w, d, h]) {
	const group = new THREE.Group();
	// Solid from above only: from below you look through it at the underside.
	const plate = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color: '#d3d6db' }));
	plate.position.z = -0.3;
	const thin = [];
	const thick = [];
	for (let x = 0; x <= w / 2; x += 10) for (const s of x ? [x, -x] : [0]) (x % 50 ? thin : thick).push(s, -d / 2, -0.15, s, d / 2, -0.15);
	for (let y = 0; y <= d / 2; y += 10) for (const s of y ? [y, -y] : [0]) (y % 50 ? thin : thick).push(-w / 2, s, -0.15, w / 2, s, -0.15);
	const linesOf = (points, color) => new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), new THREE.LineBasicMaterial({ color }));
	const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, d, h)), new THREE.LineBasicMaterial({ color: '#a9afb8' }));
	box.position.z = h / 2;
	// A darker front edge: the side you stand at.
	const front = new THREE.Mesh(new THREE.PlaneGeometry(w, 3), new THREE.MeshBasicMaterial({ color: '#868d98', side: THREE.DoubleSide }));
	front.position.set(0, -d / 2 - 1.5, -0.2);
	group.add(plate, linesOf(thin, '#c2c7ce'), linesOf(thick, '#a4abb5'), box, front);
	return group;
}

function readInWorker(file) {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL('./gcode-worker.js', import.meta.url), { type: 'module' });
		const done = (settle, value) => (worker.terminate(), settle(value));
		worker.onmessage = ({ data }) => (data.error ? done(reject, new Error(data.error)) : done(resolve, data));
		worker.onerror = () => done(reject, new Error('The layers could not be read.'));
		worker.postMessage(file);
	});
}

const free = (object) =>
	object?.traverse((o) => {
		o.geometry?.dispose();
		o.material?.dispose();
	});

/** The 3D view alone. The controls around it are print-stage.js. */
export function createPrintPreview(host) {
	const renderer = createRenderer({ antialias: true, alpha: true }, { fallback: host });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
	host.append(renderer.domElement);
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(32, 1, 1, 8000);
	camera.up.set(0, 0, 1);
	const controls = new OrbitControls(camera, renderer.domElement);
	const sun = new THREE.DirectionalLight('#ffffff', 2.2);
	sun.position.set(-1, -1.6, 2);
	scene.add(sun, new THREE.HemisphereLight('#ffffff', '#8a8f99', 1.7));

	let [bed, plate, layers] = [null, null, null];
	let frame = 0;
	const draw = () => (frame ||= requestAnimationFrame(() => ((frame = 0), renderer.render(scene, camera))));
	controls.addEventListener('change', draw);
	const resize = new ResizeObserver(() => {
		const [w, h] = [host.clientWidth, host.clientHeight];
		if (!w || !h) return;
		renderer.setSize(w, h);
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		draw();
	});
	resize.observe(host);

	const swap = (old, next) => {
		if (old) {
			scene.remove(old);
			free(old);
		}
		if (next) scene.add(next);
		draw();
		return next;
	};

	/** Look at the whole model with some bed around it. */
	function frameOn(size) {
		const radius = Math.max(20, Math.hypot(...size) / 2);
		const away = (radius * 1.35) / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, camera.aspect || 1);
		controls.target.set(0, 0, size[2] / 2);
		camera.position.set(-0.45, -1, 0.55).normalize().multiplyScalar(away).add(controls.target);
		controls.minDistance = radius * 0.3;
		controls.maxDistance = away * 5;
		controls.update();
		draw();
	}

	return {
		canvas: renderer.domElement,

		/** Put one prepared STL on a bed. Resolves with its size and how much of it hangs. */
		async showPlate(url, bedMm) {
			const res = await fetch(url);
			if (!res.ok) throw new Error('The preview could not load.');
			const geometry = new STLLoader().parse(await res.arrayBuffer());
			geometry.computeBoundingBox();
			const { min, max } = geometry.boundingBox;
			geometry.translate(-(min.x + max.x) / 2, -(min.y + max.y) / 2, 0);
			const overhang = paintOverhangs(geometry);
			bed = swap(bed, bedGroup(bedMm));
			layers = swap(layers, null);
			plate = swap(plate, new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, flatShading: true })));
			const size = [max.x - min.x, max.y - min.y, max.z - min.z];
			frameOn(size);
			return { size, overhang };
		},

		/** Read a finished printer file. Resolves with its layers, bottom first. */
		async showGcode(file) {
			const read = await readInWorker(file);
			const { min, max } = read.box;
			const group = new THREE.Group();
			group.position.set(-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, 0);
			group.userData = { ...read, shell: beads(read.outside.lines, read.outside.kinds, read.outside.count > MANY_LINES), core: null };
			group.add(group.userData.shell);
			layers = swap(layers, group);
			return { layers: read.layers, kinds: read.kinds };
		},

		/** Draw layers 1 to n. */
		showLayer(n) {
			if (!layers) return;
			const data = layers.userData;
			const { z } = data.layers[n - 1];
			data.shell.geometry.instanceCount = data.outside.ends[n - 1];
			data.shell.material.uniforms.topLayer.value = z;
			if (data.core) {
				layers.remove(data.core);
				free(data.core);
			}
			const [from, to] = [n > INSIDE_LAYERS ? data.inside.ends[n - 1 - INSIDE_LAYERS] : 0, data.inside.ends[n - 1]];
			data.core = to > from ? beads(data.inside.lines.subarray(from * 8, to * 8), data.inside.kinds.subarray(from, to), to - from > MANY_LINES) : null;
			if (data.core) {
				data.core.material.uniforms.topLayer.value = z;
				layers.add(data.core);
			}
			draw();
		},

		/** 'plate' or 'layers'. */
		show(which) {
			if (plate) plate.visible = which === 'plate';
			if (layers) layers.visible = which === 'layers';
			draw();
		},

		dispose() {
			cancelAnimationFrame(frame);
			resize.disconnect();
			controls.dispose();
			[plate, layers, bed].forEach(free);
			renderer.dispose();
			renderer.domElement.remove();
		},
	};
}
