// The 3D view of the factory twin: the plan walls and floors from the shared
// floor plan builder, machines as footprint-sized blocks (or the catalog model
// that matched, fitted to the footprint), racks with their inventory boxes, and
// a heat colour per machine while a shift is scrubbed. Loaded on demand, so the
// 2D view and the exports work without three.js.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildPlan3D } from '../floorplan/build3d.js';
import { createRenderer } from '../webgl-support.js';

const COLORS = { machine: 0x6f8fa6, rack: 0x4f6f9a, box: 0xc79a5b, pending: 0x8a7a55, selected: 0x7cc4ff };

/** Blue (idle) to amber (busy), red when the machine is blocked or starved the most. */
export function heatColor(h) {
	if (!h) return null;
	const c = new THREE.Color();
	if (h.bottleneck) return c.setHSL(0.0, 0.8, 0.5);
	const load = Math.min(1, Math.max(0, h.busy));
	return c.setHSL(0.6 - 0.5 * load, 0.65, 0.5);
}

export function createView3d(container) {
	const renderer = createRenderer({ antialias: true, preserveDrawingBuffer: false }, { fallback: container });
	renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
	renderer.shadowMap.enabled = true;
	container.appendChild(renderer.domElement);
	renderer.domElement.setAttribute('aria-label', 'Factory twin in 3D');
	const scene = new THREE.Scene();
	scene.background = new THREE.Color(0x0c0e11);
	const pm = new THREE.PMREMGenerator(renderer);
	scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
	const sun = new THREE.DirectionalLight(0xffffff, 1.1);
	sun.position.set(10, 18, 8);
	sun.castShadow = true;
	sun.shadow.mapSize.set(2048, 2048);
	scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x303338, 0.5));
	const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 400);
	const controls = new OrbitControls(camera, renderer.domElement);
	controls.enableDamping = true;
	const loader = new GLTFLoader();

	let root = null;
	const byUid = new Map();
	let raf = 0;
	let onPick = null;

	function resize() {
		const w = Math.max(40, container.clientWidth);
		const h = Math.max(40, container.clientHeight);
		renderer.setSize(w, h, false);
		renderer.domElement.style.width = '100%';
		renderer.domElement.style.height = '100%';
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
	}
	const ro = new ResizeObserver(resize);
	ro.observe(container);
	resize();

	function frame() {
		raf = requestAnimationFrame(frame);
		controls.update();
		renderer.render(scene, camera);
	}
	frame();

	function material(color) {
		return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25 });
	}

	function buildMachine(m, model) {
		const g = new THREE.Group();
		g.name = m.name;
		g.userData.uid = m.uid;
		g.position.set(m.x, 0, m.z);
		g.rotation.y = (-m.rotation * Math.PI) / 180;
		const body = new THREE.Mesh(new THREE.BoxGeometry(m.w, m.h, m.d), material(m.rack ? COLORS.rack : model ? COLORS.machine : COLORS.pending));
		body.position.y = m.h / 2;
		body.castShadow = true;
		body.receiveShadow = true;
		body.name = 'body';
		if (model) {
			// The matched catalog model stands in for the block, fitted to the footprint.
			const box = new THREE.Box3().setFromObject(model);
			const size = box.getSize(new THREE.Vector3());
			const k = Math.min(m.w / (size.x || 1), m.h / (size.y || 1), m.d / (size.z || 1));
			model.scale.multiplyScalar(k);
			const fitted = new THREE.Box3().setFromObject(model);
			const c = fitted.getCenter(new THREE.Vector3());
			model.position.set(-c.x, -fitted.min.y, -c.z);
			model.name = 'model';
			g.add(model);
			body.visible = false;
		}
		g.add(body);
		if (m.boxes?.length) {
			const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material(COLORS.box), m.boxes.length);
			const d = new THREE.Object3D();
			m.boxes.forEach((b, i) => {
				d.position.set(b.x, b.y, b.z);
				d.scale.set(b.l, b.h, b.w);
				d.updateMatrix();
				mesh.setMatrixAt(i, d.matrix);
			});
			mesh.name = 'Inventory';
			mesh.castShadow = true;
			g.add(mesh);
		}
		return g;
	}

	/**
	 * @param {{ plan: object, rooms: object[], machines: object[] }} layout
	 * @param {Map<string, THREE.Object3D>} models matched catalog models by item id
	 */
	function setLayout(layout, models = new Map(), { fit = false } = {}) {
		if (root) {
			scene.remove(root);
			root.traverse((o) => {
				o.geometry?.dispose?.();
				if (o.material && !Array.isArray(o.material)) o.material.dispose?.();
			});
		}
		byUid.clear();
		const built = buildPlan3D(layout.plan, layout.rooms);
		root = new THREE.Group();
		root.name = 'Factory twin';
		root.add(built.group);
		const machines = new THREE.Group();
		machines.name = 'Machines';
		for (const m of layout.machines) {
			const src = models.get(m.id);
			const g = buildMachine(m, src ? src.clone(true) : null);
			byUid.set(m.uid, g);
			machines.add(g);
		}
		root.add(machines);
		scene.add(root);
		if (fit || !controls.userData?.fitted) {
			const r = Math.max(built.size.x, built.size.z);
			camera.position.set(r * 0.55, r * 0.75, r * 0.85);
			controls.target.set(0, 0, 0);
			controls.userData = { fitted: true };
		}
	}

	/** Paint machines by heat; `heat` maps item id to { busy, bottleneck } or is null to restore. */
	function setHeat(heat) {
		for (const [uid, g] of byUid) {
			const body = g.getObjectByName('body');
			if (!body) continue;
			const h = heat?.get(g.userData.uid.split('.')[0]) || heat?.get(uid);
			const c = heatColor(h);
			if (c) {
				body.material.color.copy(c);
				body.visible = true;
				g.getObjectByName('model')?.traverse((o) => {
					if (o.isMesh) o.visible = false;
				});
			}
		}
	}

	function select(uid) {
		for (const [id, g] of byUid) g.getObjectByName('body')?.material.emissive?.setHex(id === uid ? 0x1b4a73 : 0x000000);
	}

	const ray = new THREE.Raycaster();
	renderer.domElement.addEventListener('click', (e) => {
		if (!onPick) return;
		const r = renderer.domElement.getBoundingClientRect();
		ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
		const hits = ray.intersectObjects([...byUid.values()], true);
		let o = hits[0]?.object;
		while (o && !o.userData.uid) o = o.parent;
		onPick(o?.userData.uid || null);
	});

	return {
		setLayout,
		setHeat,
		select,
		resize,
		onPick: (fn) => (onPick = fn),
		/** The whole twin as a binary glTF. */
		exportGlb: () => new GLTFExporter().parseAsync(root, { binary: true }),
		/** A catalog model fetched and parsed, ready for setLayout. */
		loadModel: (url) => loader.loadAsync(url).then((gltf) => gltf.scene),
		dispose() {
			cancelAnimationFrame(raf);
			ro.disconnect();
			controls.dispose();
			renderer.dispose();
			renderer.domElement.remove();
		},
	};
}
