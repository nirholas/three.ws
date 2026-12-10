// A library thumbnail drawn in the browser from the GLB itself, so a card shows
// the model instead of a letter. The server stores the image next to the version
// (`thumbnail_data_url`, api/_lib/asset-store/ingest.js).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createRenderer } from '../webgl-support.js';
import { LENS } from '../render/standards.js';

const W = 480;
const H = 360;

/**
 * @param {ArrayBuffer} buffer the GLB bytes
 * @returns {Promise<string>} a JPEG data URL
 */
export async function renderThumbnail(buffer) {
	const loader = new GLTFLoader();
	const draco = new DRACOLoader();
	draco.setDecoderPath('/three/draco/gltf/');
	loader.setDRACOLoader(draco);
	loader.setMeshoptDecoder(MeshoptDecoder);
	const gltf = await loader.parseAsync(buffer, '');
	draco.dispose();

	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const renderer = createRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }, { fallback: canvas });
	renderer.setPixelRatio(1);
	renderer.setSize(W, H, false);
	try {
		const scene = new THREE.Scene();
		scene.background = new THREE.Color(0x15171a);
		const pmrem = new THREE.PMREMGenerator(renderer);
		scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
		scene.add(gltf.scene);

		const box = new THREE.Box3().setFromObject(gltf.scene);
		const size = box.getSize(new THREE.Vector3());
		const center = box.getCenter(new THREE.Vector3());
		const radius = Math.max(size.length() / 2, 1e-3);
		const camera = new THREE.PerspectiveCamera(LENS.portrait, W / H, radius / 100, radius * 100);
		const dist = radius / Math.sin((camera.fov * Math.PI) / 360);
		camera.position.copy(center).add(new THREE.Vector3(0.9, 0.55, 1).normalize().multiplyScalar(dist * 1.05));
		camera.lookAt(center);
		renderer.render(scene, camera);
		pmrem.dispose();
		return canvas.toDataURL('image/jpeg', 0.85);
	} finally {
		renderer.dispose();
		renderer.forceContextLoss();
	}
}

/** Best effort: a thumbnail for a file or a public link, or undefined when the browser cannot read it. */
export async function thumbnailFor({ file, url }) {
	try {
		let buffer;
		if (file) buffer = await file.arrayBuffer();
		else {
			const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
			if (!res.ok) return undefined;
			buffer = await res.arrayBuffer();
		}
		return await renderThumbnail(buffer);
	} catch {
		return undefined;
	}
}
