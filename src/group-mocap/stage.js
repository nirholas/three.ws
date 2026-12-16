// The 3D half of /video-to-motion: one avatar per performer on a shared stage.
//
// Owns the scene, the avatars and their clips. It keeps no clock of its own:
// the page asks for a moment with seek(), so the avatars, the footage and the
// video export all show the same instant.

import {
	AnimationClip,
	AnimationMixer,
	Box3,
	Color,
	DirectionalLight,
	GridHelper,
	Group,
	HemisphereLight,
	Mesh,
	MeshBasicMaterial,
	PerspectiveCamera,
	RingGeometry,
	Scene,
	Vector3,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import {
	hipGroundLocalY,
	hipRestLocalHeight,
	parseClipJSON,
	retargetClipToObject,
	trimClip,
} from '../animation-retarget.js';
import { canonicalizeBoneName, canonicalizeGLBBones } from '../glb-canonicalize.js';
import { applyStudioLook, createRenderLoop } from '../render/index.js';
import { LENS, STAGE } from '../render/standards.js';
import { getMeshoptDecoder } from '../viewer/internal.js';
import { createRenderer } from '../webgl-support.js';
import { CANONICAL_HIP_HEIGHT } from './solver.js';

export class RigError extends Error {}

const files = new Map();

async function fetchAvatar(url) {
	if (!files.has(url)) {
		const pending = fetch(url).then((r) => {
			if (!r.ok) throw new RigError(`That avatar could not be downloaded (${r.status}).`);
			return r.arrayBuffer();
		});
		files.set(url, pending);
		pending.catch(() => files.delete(url));
	}
	return files.get(url);
}

const positionTrack = (clip) =>
	clip.tracks.find((t) => t.name.endsWith('.position') && canonicalizeBoneName(t.name.split('.')[0]) === 'Hips');

/**
 * A clip as this stage plays it. A capture from the worker parks the hips at
 * the origin because its own page pins the avatar to the picture; played here
 * that would sink the avatar to its waist, so the track is dropped and the
 * avatar stands where it is.
 */
export function readClip(json, { inPlace = false } = {}) {
	const clip = parseClipJSON(json, 'video-to-motion');
	const root = positionTrack(clip);
	if (!root) return clip;
	if (root.values.every((v) => Math.abs(v) < 1e-6)) {
		clip.tracks = clip.tracks.filter((t) => t !== root);
	} else if (inPlace) {
		for (let i = 0; i < root.values.length; i += 3) {
			root.values[i] = 0;
			root.values[i + 2] = 0;
		}
	}
	return clip;
}

function disposeTree(root) {
	root.traverse((o) => {
		o.geometry?.dispose();
		for (const m of [o.material].flat()) {
			if (!m) continue;
			for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
			m.dispose();
		}
		o.skeleton?.dispose?.();
	});
}

export function createStage(canvas, { onFrame } = {}) {
	const renderer = createRenderer({ canvas, antialias: true });
	const scene = new Scene();
	scene.background = new Color(STAGE.base);
	applyStudioLook(renderer, scene, { environmentIntensity: 0.6 });
	const camera = new PerspectiveCamera(LENS.portrait, 16 / 9, 0.1, 80);
	scene.add(new HemisphereLight(0xffffff, 0x303033, 1.2));
	const key = new DirectionalLight(0xffffff, 1.8);
	key.position.set(1.5, 3, 4);
	scene.add(key);
	const grid = new GridHelper(12, 48, 0x2a2a2a, 0x1a1a1a);
	scene.add(grid);

	// Avatars live in their own group, so a whole-cast export is exactly this
	// group and never the grid, lights or floor markers.
	const cast = new Group();
	cast.name = 'Cast';
	scene.add(cast);

	const controls = new OrbitControls(camera, canvas);
	controls.enablePan = false;
	controls.enableZoom = true;
	controls.maxPolarAngle = Math.PI / 2 - 0.02;
	controls.minDistance = 1;
	controls.maxDistance = 30;

	/** @type {Map<string, object>} */
	const members = new Map();
	// The newest avatar request per performer, so a slow download that was
	// overtaken by another choice is thrown away.
	const pending = new Map();
	let time = 0;
	let inPlace = false;

	const hips = new Vector3();
	const loop = createRenderLoop({
		renderer,
		frame: (dt) => {
			onFrame?.(dt);
			controls.update();
			draw();
		},
	});

	function draw() {
		renderer.render(scene, camera);
	}

	function bind(m) {
		const clip = readClip(m.json, { inPlace });
		const root = positionTrack(clip);
		m.mixer?.stopAllAction();
		// The retarget measures the rig's rest pose from its nodes, so a rig that
		// has been playing has to be put back first.
		for (const [node, position, quaternion, scale] of m.rest) {
			node.position.copy(position);
			node.quaternion.copy(quaternion);
			node.scale.copy(scale);
		}
		m.root.updateMatrixWorld(true);
		const bound = retargetClipToObject(clip, m.root, {
			minCoverage: 0.3,
			hipScale: root && m.hipLocal > 0 ? m.hipLocal / CANONICAL_HIP_HEIGHT : 1,
			hipOffsetY: root ? m.hipFloor : 0,
		})?.clip;
		if (!bound) {
			throw new RigError('That model has no humanoid skeleton this can drive. Load a rigged avatar, or make one at /create.');
		}
		m.bound = bound;
		m.mixer = new AnimationMixer(m.root);
		m.mixer.clipAction(bound).play();

		// Root travel is scaled with the avatar's legs so its feet do not slide.
		// Re-centre a small or tall avatar on its performer's average spot, so the
		// cast keeps its formation.
		const scale = m.hipWorld / CANONICAL_HIP_HEIGHT;
		let x = 0;
		let z = 0;
		if (root && !inPlace) {
			const n = root.values.length / 3;
			for (let i = 0; i < root.values.length; i += 3) {
				x += root.values[i] / n;
				z += root.values[i + 2] / n;
			}
		}
		m.group.position.x = inPlace ? m.lane : x * (1 - scale);
		m.group.position.z = inPlace ? 0 : z * (1 - scale);
		pose(m, time);
	}

	// Just short of the end: at exactly the end a looping action shows frame 0.
	function pose(m, t) {
		m.mixer.setTime(Math.max(0, Math.min(t, m.bound.duration - 1e-4)));
	}

	/**
	 * Put a performer on stage, or change who plays them.
	 * @param {{ id:string, colour:string, clip:object, avatarUrl:string }} p
	 */
	async function setPerformer({ id, colour, clip, avatarUrl }) {
		const old = members.get(id);
		if (old && old.avatarUrl === avatarUrl) {
			old.json = clip;
			bind(old);
			return;
		}
		const token = {};
		pending.set(id, token);
		const source = await fetchAvatar(avatarUrl);
		let glb = source;
		try {
			const canon = canonicalizeGLBBones(source);
			glb = canon?.buffer ?? (canon instanceof ArrayBuffer ? canon : source);
		} catch {
			// Already canonical, or a container it does not know: the retarget step
			// maps bone names itself.
		}
		const loader = new GLTFLoader();
		loader.setMeshoptDecoder(await getMeshoptDecoder());
		let gltf;
		try {
			gltf = await loader.parseAsync(glb.slice(0), '');
		} catch {
			throw new RigError('That file is not a GLB model this can read.');
		}
		if (pending.get(id) !== token) {
			disposeTree(gltf.scene);
			return;
		}
		const group = new Group();
		group.name = `Performer ${id}`;
		group.add(gltf.scene);
		group.updateMatrixWorld(true);
		gltf.scene.traverse((o) => {
			// The skinned pose travels away from the bind-pose bounds.
			if (o.isSkinnedMesh) o.frustumCulled = false;
		});
		const rest = [];
		gltf.scene.traverse((o) => rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
		const hipLocal = hipRestLocalHeight(gltf.scene);
		const hipFloor = hipGroundLocalY(gltf.scene);
		const floor = new Box3().setFromObject(gltf.scene).min.y;
		let hipWorld = CANONICAL_HIP_HEIGHT;
		let hipNode = null;
		gltf.scene.traverse((o) => {
			if (!hipNode && o.name && canonicalizeBoneName(o.name) === 'Hips') hipNode = o;
		});
		if (hipNode) hipWorld = Math.max(0.05, hipNode.getWorldPosition(hips).y - floor);
		const ring = old?.ring ?? new Mesh(
			new RingGeometry(0.3, 0.34, 48).rotateX(-Math.PI / 2),
			new MeshBasicMaterial({ color: new Color(colour), transparent: true, opacity: 0.85 }),
		);
		const m = {
			id,
			json: clip,
			avatarUrl,
			root: gltf.scene,
			group,
			ring,
			hipNode,
			rest,
			hipLocal,
			hipFloor,
			hipWorld,
			visible: old?.visible ?? true,
			lane: 0,
		};
		group.position.y = -floor;
		try {
			bind(m);
		} catch (err) {
			disposeTree(gltf.scene);
			throw err;
		}
		if (old) {
			cast.remove(old.group);
			disposeTree(old.root);
		} else scene.add(ring);
		members.set(id, m);
		// Keep A, B, C, D order in the exported file whatever order they loaded.
		for (const each of [...members.values()].sort((a, b) => a.id.localeCompare(b.id))) cast.add(each.group);
		setVisible(id, m.visible);
		lanes();
	}

	function lanes() {
		const list = [...members.values()].sort((a, b) => a.id.localeCompare(b.id));
		list.forEach((m, i) => {
			m.lane = (i - (list.length - 1) / 2) * 1.3;
			if (inPlace) m.group.position.x = m.lane;
		});
	}

	function setVisible(id, on) {
		const m = members.get(id);
		if (!m) return;
		m.visible = on;
		m.group.visible = on;
		m.ring.visible = on;
	}

	function seek(t) {
		time = t;
		for (const m of members.values()) {
			pose(m, t);
			if (!m.hipNode) continue;
			m.hipNode.getWorldPosition(hips);
			m.ring.position.set(hips.x, 0.006, hips.z);
		}
	}

	/** Point the camera at everyone, with room for where they travel. */
	function frameCast() {
		const on = [...members.values()].filter((m) => m.visible);
		if (!on.length) return;
		let [x0, x1, z0, z1, top] = [Infinity, -Infinity, Infinity, -Infinity, 1.2];
		for (const m of on) {
			const root = positionTrack(readClip(m.json, { inPlace }));
			const spots = root && !inPlace ? root.values : [m.group.position.x, 0, m.group.position.z];
			for (let i = 0; i < spots.length; i += 3) {
				x0 = Math.min(x0, spots[i]);
				x1 = Math.max(x1, spots[i]);
				z0 = Math.min(z0, spots[i + 2]);
				z1 = Math.max(z1, spots[i + 2]);
			}
			top = Math.max(top, m.hipWorld * 1.95);
		}
		const width = x1 - x0 + 1.3;
		const height = top + 0.35;
		const fit = Math.tan((camera.fov * Math.PI) / 360);
		const distance = Math.max(height / (2 * fit), width / (2 * fit * camera.aspect)) * 1.04;
		controls.target.set((x0 + x1) / 2, top * 0.5, (z0 + z1) / 2);
		camera.position.set((x0 + x1) / 2, top * 0.5 + distance * 0.14, z1 + distance);
		controls.update();
	}

	function resize(width, height) {
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.updateProjectionMatrix();
	}

	function remove(id) {
		pending.delete(id);
		const m = members.get(id);
		if (!m) return;
		cast.remove(m.group);
		scene.remove(m.ring);
		m.ring.geometry.dispose();
		m.ring.material.dispose();
		disposeTree(m.root);
		members.delete(id);
		lanes();
	}

	/**
	 * Binary glTF of one performer, or of the whole cast in formation when `id`
	 * is null, with the motion trimmed to [start, end] seconds.
	 */
	async function exportGlb(id, start, end) {
		const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
		const list = id ? [members.get(id)] : [...members.values()].filter((m) => m.visible);
		if (!list.length || !list[0]) throw new Error('There is nobody on stage to export.');
		const trimmed = list.map((m) => trimClip(m.bound, start, end));
		let animation = trimmed[0];
		if (!id) {
			// Every avatar has its own "Hips", so in a shared file tracks are
			// addressed by node identity instead of by name.
			const tracks = trimmed.flatMap((clip, i) =>
				clip.tracks.map((track) => {
					const dot = track.name.lastIndexOf('.');
					const name = track.name.slice(0, dot);
					if (name.includes('[') || track.name.includes('morphTargetInfluences')) return null;
					const node = list[i].root.getObjectByName(name);
					if (!node) return null;
					const next = track.clone();
					next.name = `${node.uuid}${track.name.slice(dot)}`;
					return next;
				}),
			).filter(Boolean);
			animation = new AnimationClip('Group performance', trimmed[0].duration, tracks);
		}
		const input = id ? list[0].root : cast;
		const buffer = await new GLTFExporter().parseAsync(input, {
			binary: true,
			animations: [animation],
			onlyVisible: true,
		});
		return new Blob([buffer], { type: 'model/gltf-binary' });
	}

	return {
		renderer,
		canvas,
		camera,
		loop,
		draw,
		seek,
		resize,
		frameCast,
		setPerformer,
		setVisible,
		remove,
		exportGlb,
		ids: () => [...members.keys()],
		clear: () => [...members.keys()].forEach(remove),
		setInPlace(on) {
			inPlace = on;
			lanes();
			for (const m of members.values()) bind(m);
			seek(time);
			frameCast();
		},
	};
}
