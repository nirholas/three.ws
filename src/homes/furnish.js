// Furnish a built plan: lay each room out (layout.js), load the model resolved
// for each role (the builder CLI stores them on the home record), fit it to its
// real-world footprint and add the cabinetry and taps that carry the material
// options (cabinets, counters, fixtures).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ROLES } from './furnish-roles.js';
import { layoutRoom, metricRooms } from './layout.js';

/** Cabinet runs are procedural: sized to the wall, so they never need a model. Largest that fits wins first. */
const COUNTER_RUNS = [
	{ role: 'counter-run', w: 2.4, d: 0.6, h: 0.9, place: 'wall' },
	{ role: 'counter-run', w: 1.8, d: 0.6, h: 0.9, place: 'wall' },
	{ role: 'counter-run', w: 1.2, d: 0.6, h: 0.9, place: 'wall' },
];

let loader = null;
function gltfLoader() {
	if (!loader) {
		loader = new GLTFLoader();
		loader.setMeshoptDecoder(MeshoptDecoder);
	}
	return loader;
}

const cache = new Map();

function loadModel(url) {
	if (!cache.has(url)) {
		cache.set(
			url,
			gltfLoader()
				.loadAsync(url)
				.then((g) => g.scene)
				.catch((err) => {
					cache.delete(url);
					throw err;
				}),
		);
	}
	return cache.get(url);
}

/** Scale a loaded model to the piece's footprint, stand it on the floor, centre it, and turn it so its long side is the width. */
function fitModel(source, item) {
	const model = source.clone(true);
	const box = new THREE.Box3().setFromObject(model);
	const size = box.getSize(new THREE.Vector3());
	const wantWide = item.w >= item.d;
	const isWide = size.x >= size.z;
	const wrap = new THREE.Group();
	wrap.add(model);
	if (wantWide !== isWide && Math.abs(item.w - item.d) > 0.1) {
		model.rotation.y = Math.PI / 2;
		model.updateMatrixWorld(true);
	}
	const b2 = new THREE.Box3().setFromObject(model);
	const s2 = b2.getSize(new THREE.Vector3());
	const k = Math.min(item.w / Math.max(s2.x, 1e-3), item.d / Math.max(s2.z, 1e-3), (item.h * 1.25) / Math.max(s2.y, 1e-3));
	model.scale.multiplyScalar(k);
	model.updateMatrixWorld(true);
	const b3 = new THREE.Box3().setFromObject(model);
	const c = b3.getCenter(new THREE.Vector3());
	model.position.set(-c.x, -b3.min.y, -c.z);
	model.traverse((o) => {
		if (o.isMesh) {
			o.castShadow = true;
			o.receiveShadow = true;
		}
	});
	return wrap;
}

function tagged(material, target) {
	material.userData.target = target;
	return material;
}

function faucet(material) {
	const g = new THREE.Group();
	g.name = 'Faucet';
	// Built here rather than cloned from the loader cache, so a caller that clears the furniture owns and disposes it.
	g.userData.procedural = true;
	const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.22, 16), material);
	stem.position.y = 0.11;
	const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 16), material);
	spout.rotation.x = Math.PI / 2;
	spout.position.set(0, 0.22, 0.08);
	g.add(stem, spout);
	return g;
}

/** Base cabinets, a countertop, upper cabinets and a tap, as one run against a wall. */
function counterRun(item) {
	const g = new THREE.Group();
	g.name = 'Kitchen run';
	g.userData.procedural = true;
	const cab = tagged(new THREE.MeshStandardMaterial({ name: 'Cabinets', color: '#ecebe7', roughness: 0.55 }), 'cabinets');
	const top = tagged(new THREE.MeshStandardMaterial({ name: 'Counter', color: '#c9c6c0', roughness: 0.5 }), 'counters');
	const metal = tagged(new THREE.MeshStandardMaterial({ name: 'Fixture', color: '#c8ccd0', roughness: 0.2, metalness: 0.9 }), 'fixtures');
	const base = new THREE.Mesh(new THREE.BoxGeometry(item.w, 0.86, item.d - 0.02), cab);
	base.position.set(0, 0.43, 0);
	base.name = 'Base cabinets';
	const slab = new THREE.Mesh(new THREE.BoxGeometry(item.w + 0.02, 0.04, item.d + 0.03), top);
	slab.position.set(0, 0.88, 0.005);
	slab.name = 'Countertop';
	const upper = new THREE.Mesh(new THREE.BoxGeometry(item.w, 0.7, 0.34), cab);
	upper.position.set(0, 1.55, -item.d / 2 + 0.17);
	upper.name = 'Upper cabinets';
	const tap = faucet(metal);
	tap.position.set(0, 0.9, -item.d / 2 + 0.12);
	// Cabinet pulls: a row of small bars on the base doors.
	const pulls = Math.max(2, Math.round(item.w / 0.6));
	for (let i = 0; i < pulls; i++) {
		const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.012, 0.012), metal);
		bar.position.set(-item.w / 2 + (item.w / pulls) * (i + 0.5), 0.74, item.d / 2 - 0.005);
		bar.name = 'Pull';
		g.add(bar);
	}
	g.add(base, slab, upper, tap);
	g.traverse((o) => {
		if (o.isMesh) {
			o.castShadow = true;
			o.receiveShadow = true;
		}
	});
	return g;
}

/**
 * Lay out and populate every room.
 * @param {{ plan: object, rooms: object[], built: object, furniture: {role:string,url:string,title:string}[] }} args
 * @returns {Promise<{ group: THREE.Group, placed: number, skipped: string[], obstacles: {x1:number,z1:number,x2:number,z2:number,r:number}[] }>}
 */
export async function furnishHouse({ plan, rooms, built, furniture }) {
	const byRole = new Map((furniture || []).map((f) => [f.role, f]));
	// Start every model download at once; the placement loop below then finds them in the cache instead of fetching one by one.
	for (const entry of byRole.values()) loadModel(entry.url).catch(() => {});
	const group = new THREE.Group();
	group.name = 'Furniture';
	const skipped = [];
	const obstacles = [];
	let placed = 0;
	const metric = metricRooms(plan, rooms);
	// Plan-to-world frames can differ from built's only by the shared centre; metricRooms uses the same one.
	for (const room of metric) {
		const spec = [...(ROLES[room.kind] || [])];
		if (room.kind === 'kitchen') spec.push(...COUNTER_RUNS);
		const { placements, skipped: why } = layoutRoom(room, room.doors, spec);
		skipped.push(...why.filter((s) => !s.startsWith('counter-run')).map((s) => `${room.name}: ${s}`));
		let runPlaced = false;
		for (const p of placements) {
			let node = null;
			if (p.role === 'counter-run') {
				// One run is enough per kitchen unless the wall plan left room for a second at a different size.
				node = counterRun(p);
				runPlaced = true;
			} else {
				const entry = byRole.get(p.role);
				if (!entry) {
					skipped.push(`${room.name}: ${p.role} has no model yet`);
					continue;
				}
				try {
					node = fitModel(await loadModel(entry.url), p);
				} catch (err) {
					skipped.push(`${room.name}: ${p.role} model failed to load (${err?.message || err})`);
					continue;
				}
			}
			node.name = `${room.name}: ${p.role}`;
			node.position.set(p.x, 0, p.z);
			node.rotation.y = p.rotY;
			node.userData.role = p.role;
			group.add(node);
			placed++;
			// A low-resolution footprint for walk collision: the long axis as a thick segment.
			const half = (Math.max(p.w, p.d) - Math.min(p.w, p.d)) / 2;
			const ax = p.w >= p.d ? [Math.cos(p.rotY), -Math.sin(p.rotY)] : [Math.sin(p.rotY), Math.cos(p.rotY)];
			obstacles.push({ x1: p.x - ax[0] * half, z1: p.z - ax[1] * half, x2: p.x + ax[0] * half, z2: p.z + ax[1] * half, r: Math.min(p.w, p.d) / 2 });
		}
		if (room.kind === 'kitchen' && !runPlaced) skipped.push(`${room.name}: no wall long enough for a counter run`);
	}
	// A bathroom sink gets its tap; the metal follows the fixtures option.
	const metal = tagged(new THREE.MeshStandardMaterial({ name: 'Fixture', color: '#c8ccd0', roughness: 0.2, metalness: 0.9 }), 'fixtures');
	for (const node of group.children) {
		if (node.userData.role === 'sink') {
			const tap = faucet(metal);
			const box = new THREE.Box3().setFromObject(node);
			const local = new THREE.Group();
			local.add(tap);
			tap.position.set(0, 0, -0.17);
			local.position.set(0, box.max.y - node.position.y, 0);
			node.add(local);
		}
	}
	return { group, placed, skipped, obstacles };
}
