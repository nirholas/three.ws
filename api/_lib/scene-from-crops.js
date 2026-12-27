// "Scene from a photo" without the SAM 3D Objects GPU worker: crop each object
// out of the photo, turn each crop into a 3D object on a free image-to-3D lane
// (api/_providers/hf-scene.js), and lay the objects out like the photo in one
// GLB. This module is the part with no network: cropping, reading the free
// detector's answer, the layout and the merge, so it unit-tests offline.
//
// The result has the worker's shape (workers/model-sam3d-objects/scene_layout.py):
// one node per object named object_01, object_02, ... and a manifest entry per
// object with its centroid, bbox, size and pose in the scene frame, so
// checkSceneResult and the page read it unchanged.
//
// The layout. The worker knows each object's depth and pose from the model; a
// crop does not, so the objects stand on a picture plane in front of the camera:
// the camera at the origin looking down -Z (the glTF convention), the photo's
// frame PLANE_HEIGHT tall at PLANE_DISTANCE, and each object scaled to fit its
// box on that plane and stood on the box's bottom edge. Left-right, up-down and
// relative size read like the photo; depth does not (every object is the same
// distance away). The objects come upright from the image-to-3D model, so no
// levelling is needed.

import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { mergeDocuments, prune, dedup, unpartition } from '@gltf-transform/functions';
import * as THREE from 'three';

export const PLANE_DISTANCE = 3;
export const PLANE_HEIGHT = 2;
// Room around the object in its crop, as a fraction of the box: the image-to-3D
// model reads an object better with some background around it.
export const CROP_PAD = 0.08;
export const CROP_MAX_SIDE = 1024;

export const objectName = (i) => `object_${String(i + 1).padStart(2, '0')}`;
const round = (values, n = 4) => values.map((v) => Math.round(Number(v) * 10 ** n) / 10 ** n);

/**
 * Cut one object out of the photo. `box` is [x0, y0, x1, y1] in fractions of the
 * frame; the crop is padded by CROP_PAD, clamped to the frame, and capped at
 * CROP_MAX_SIDE. Returns PNG bytes.
 */
export async function cropObject(photo, box, { width, height, pad = CROP_PAD } = {}) {
	if (!width || !height) ({ width, height } = await sharp(photo).metadata());
	const [x0, y0, x1, y1] = box;
	const px = (x1 - x0) * pad;
	const py = (y1 - y0) * pad;
	const left = Math.max(0, Math.floor((x0 - px) * width));
	const top = Math.max(0, Math.floor((y0 - py) * height));
	const right = Math.min(width, Math.ceil((x1 + px) * width));
	const bottom = Math.min(height, Math.ceil((y1 + py) * height));
	const w = Math.max(1, right - left);
	const h = Math.max(1, bottom - top);
	return sharp(photo)
		.rotate() // honour EXIF orientation, as the box was drawn on the upright photo
		.extract({ left, top, width: w, height: h })
		.resize({ width: CROP_MAX_SIDE, height: CROP_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
		.png()
		.toBuffer();
}

// Things Florence-2 boxes that are the room, not an object to lift out (the same
// exclusions the vision chain's prompt asks for).
const NOT_AN_OBJECT = /^(wall|floor|ceiling|sky|ground|room|building|grass|road|street|tree|window|door|house|field)s?$/i;

/**
 * Read Florence-2's object-detection answer, which the Space prints as a Python
 * dict: "{'<OD>': {'bboxes': [[x0, y0, x1, y1], ...], 'labels': ['chair', ...]}}"
 * in pixels of the photo it was given. Returns the vision chain's shape,
 * [{ label, box_2d: [ymin, xmin, ymax, xmax] }] on 0..1000, for
 * normalizeDetectedBoxes to clean up.
 */
export function parseFlorenceDetections(text, width, height) {
	const raw = String(text || '');
	const boxesMatch = raw.match(/['"]bboxes['"]\s*:\s*(\[[\s\S]*?\]\s*\])/);
	const labelsMatch = raw.match(/['"]labels['"]\s*:\s*\[([\s\S]*?)\]/);
	if (!boxesMatch || !width || !height) return [];
	let boxes;
	try {
		boxes = JSON.parse(boxesMatch[1]);
	} catch {
		return [];
	}
	const labels = labelsMatch ? [...labelsMatch[1].matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1] ?? m[2]) : [];
	const out = [];
	boxes.forEach((b, i) => {
		if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => Number.isFinite(Number(v)))) return;
		const label = (labels[i] || '').trim();
		if (NOT_AN_OBJECT.test(label)) return;
		const [x0, y0, x1, y1] = b.map(Number);
		out.push({ label, box_2d: [(y0 / height) * 1000, (x0 / width) * 1000, (y1 / height) * 1000, (x1 / width) * 1000] });
	});
	return out;
}

/**
 * Where an object goes: uniform scale and translation that fit its own bounds
 * into its box on the picture plane, standing on the box's bottom edge.
 * `aspect` is the photo's width / height.
 */
export function placeInBox(bounds, box, aspect) {
	const planeW = PLANE_HEIGHT * aspect;
	const [x0, y0, x1, y1] = box;
	const boxW = (x1 - x0) * planeW;
	const boxH = (y1 - y0) * PLANE_HEIGHT;
	const size = [0, 1, 2].map((i) => bounds.max[i] - bounds.min[i]);
	const sx = size[0] > 1e-9 ? boxW / size[0] : Infinity;
	const sy = size[1] > 1e-9 ? boxH / size[1] : Infinity;
	let scale = Math.min(sx, sy);
	if (!Number.isFinite(scale) || scale <= 0) scale = 1;
	const centreX = ((x0 + x1) / 2 - 0.5) * planeW;
	const bottomY = (0.5 - y1) * PLANE_HEIGHT;
	const mid = [0, 1, 2].map((i) => (bounds.min[i] + bounds.max[i]) / 2);
	const translation = [centreX - scale * mid[0], bottomY - scale * bounds.min[1], -PLANE_DISTANCE - scale * mid[2]];
	return { scale, translation, size };
}

function nodeBounds(node) {
	const box = new THREE.Box3();
	const walk = (n, parent) => {
		const local = new THREE.Matrix4().compose(
			new THREE.Vector3(...n.getTranslation()),
			new THREE.Quaternion(...n.getRotation()),
			new THREE.Vector3(...n.getScale()),
		);
		const world = parent.clone().multiply(local);
		const mesh = n.getMesh();
		if (mesh) {
			const v = new THREE.Vector3();
			for (const prim of mesh.listPrimitives()) {
				const arr = prim.getAttribute('POSITION')?.getArray();
				if (!arr) continue;
				for (let i = 0; i < arr.length; i += 3) box.expandByPoint(v.set(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(world));
			}
		}
		for (const c of n.listChildren()) walk(c, world);
	};
	walk(node, new THREE.Matrix4());
	if (box.isEmpty()) return null;
	return { min: box.min.toArray(), max: box.max.toArray() };
}

function countGeometry(node) {
	let faces = 0;
	let vertices = 0;
	node.traverse((n) => {
		for (const prim of n.getMesh()?.listPrimitives() || []) {
			const count = prim.getAttribute('POSITION')?.getCount() || 0;
			vertices += count;
			const idx = prim.getIndices();
			faces += Math.floor((idx ? idx.getCount() : count) / 3);
		}
	});
	return { faces, vertices };
}

let ioPromise = null;
async function sharedIO() {
	if (!ioPromise) {
		ioPromise = (async () => {
			const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
			try {
				const draco = await import('draco3dgltf');
				io.registerDependencies({ 'draco3d.decoder': await draco.default.createDecoderModule() });
			} catch {
				// No Draco decoder: TRELLIS GLBs are not Draco-compressed.
			}
			return io;
		})();
	}
	return ioPromise;
}

/**
 * Merge the objects into one scene GLB, each under a node named object_NN laid
 * out by placeInBox. `items` are { glb: Buffer, box, label, inputIndex } in the
 * order the caller asked for them; one that cannot be read is skipped.
 * Returns { glb, objects, skipped } (skipped: [{ index, reason }], as the worker).
 */
export async function composeScene(items, { aspect }) {
	const io = await sharedIO();
	const doc = new Document();
	doc.createBuffer();
	doc.getRoot().getAsset().generator = 'three.ws scene from a photo (free lane) @gltf-transform';
	const scene = doc.createScene('Scene');
	doc.getRoot().setDefaultScene(scene);
	const objects = [];
	const skipped = [];

	for (const item of items) {
		try {
			const src = await io.readBinary(new Uint8Array(item.glb));
			const srcScene = src.getRoot().getDefaultScene() || src.getRoot().listScenes()[0] || null;
			const roots = srcScene ? srcScene.listChildren() : src.getRoot().listNodes().filter((n) => !n.getParentNode());
			if (!roots.length) throw new Error('no mesh in the object');
			const map = mergeDocuments(doc, src);
			if (srcScene) map.get(srcScene)?.dispose();
			const name = objectName(objects.length);
			const node = doc.createNode(name);
			for (const r of roots) {
				const merged = map.get(r);
				if (merged) node.addChild(merged);
			}
			const bounds = nodeBounds(node);
			if (!bounds) throw new Error('no mesh in the object');
			const { scale, translation, size } = placeInBox(bounds, item.box, aspect);
			node.setScale([scale, scale, scale]).setTranslation(translation);
			node.setExtras({ label: item.label || null, source: 'box', input_index: item.inputIndex });
			scene.addChild(node);
			const min = bounds.min.map((v, i) => scale * v + translation[i]);
			const max = bounds.max.map((v, i) => scale * v + translation[i]);
			const { faces, vertices } = countGeometry(node);
			objects.push({
				id: name,
				name,
				label: item.label || null,
				source: 'box',
				input_index: item.inputIndex,
				face_count: faces,
				vertex_count: vertices,
				bbox: { min: round(min), max: round(max) },
				centroid: round(min.map((v, i) => (v + max[i]) / 2)),
				size: round(size.map((v) => v * scale)),
				pose: { translation: round(translation), rotation_wxyz: [1, 0, 0, 0], scale: round([scale, scale, scale]) },
			});
		} catch (err) {
			skipped.push({ index: item.inputIndex, reason: String(err?.message || err).slice(0, 200) });
		}
	}
	if (!objects.length) return { glb: null, objects, skipped };
	try {
		await doc.transform(unpartition(), prune(), dedup());
	} catch {
		await doc.transform(unpartition());
	}
	return { glb: Buffer.from(await io.writeBinary(doc)), objects, skipped };
}
