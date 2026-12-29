// Offscreen renders of the cropped subject from the ring cameras, with Spark's
// render-target path: update() waits for the splat sort for that exact camera,
// renderTarget() draws, readTarget() reads the pixels back. Each view comes back
// as a canvas.

import { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { sharePackedSplats } from './spark-scan.js';

/**
 * @param {object} p
 * @param {object} p.SPARK @sparkjsdev/spark module
 * @param {object} p.packed PackedSplats of the cropped subject (payload space); still usable afterwards
 * @param {number[]} p.matrix payload to canonical (column-major 4x4)
 * @param {import('./cameras.js').Camera[]} p.cameras
 * @param {number} [p.background=0x6b6f76] clear colour: a mid grey keeps dark hair and dark clothes separable
 * @param {(done: number, total: number) => void} [p.onView]
 * @returns {Promise<{ camera: object, canvas: HTMLCanvasElement }[]>}
 */
export async function renderViews({ SPARK, packed, matrix, cameras, background = 0x6b6f76, onView = null }) {
	if (!cameras.length) return [];
	const { width, height } = cameras[0];
	const glCanvas = document.createElement('canvas');
	glCanvas.width = width;
	glCanvas.height = height;
	const renderer = new WebGLRenderer({ canvas: glCanvas, antialias: false, alpha: false, preserveDrawingBuffer: false });
	let spark, mesh;
	const out = [];
	try {
		renderer.setPixelRatio(1);
		renderer.setSize(width, height, false);
		renderer.setClearColor(background, 1);
		const scene = new Scene();
		spark = new SPARK.SparkRenderer({ renderer, autoUpdate: false, target: { width, height, superXY: 2 } });
		scene.add(spark);
		// A SplatMesh empties its PackedSplats when disposed and resets their encoding when
		// created, so give it a copy that shares the data, and the encoding.
		mesh = new SPARK.SplatMesh({ packedSplats: sharePackedSplats(SPARK, packed), splatEncoding: { ...packed.splatEncoding } });
		await mesh.initialized;
		mesh.matrixAutoUpdate = false;
		mesh.matrix.fromArray(matrix);
		scene.add(mesh);
		scene.updateMatrixWorld(true);
		for (let k = 0; k < cameras.length; k++) {
			const c = cameras[k];
			const cam = new PerspectiveCamera(c.fovDeg, c.width / c.height, c.near, c.far);
			cam.position.fromArray(c.position);
			cam.up.fromArray(c.up);
			cam.lookAt(new Vector3().fromArray(c.target));
			cam.updateMatrixWorld(true);
			await spark.update({ scene, camera: cam });
			spark.renderTarget({ scene, camera: cam });
			const pixels = await spark.readTarget();
			out.push({ camera: c, canvas: pixelsToCanvas(pixels, c.width, c.height) });
			onView?.(k + 1, cameras.length);
		}
	} finally {
		mesh?.dispose();
		spark?.dispose();
		renderer.dispose();
		renderer.forceContextLoss();
	}
	return out;
}

/** WebGL reads rows bottom-up; flip into a top-down canvas. */
function pixelsToCanvas(pixels, width, height) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext('2d');
	const img = ctx.createImageData(width, height);
	const row = width * 4;
	for (let y = 0; y < height; y++) {
		img.data.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row);
	}
	for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
	ctx.putImageData(img, 0, 0);
	return canvas;
}

/** JPEG data URL of a view canvas, scaled to at most `max` pixels on a side. */
export function viewToDataUrl(canvas, { max = 512, type = 'image/jpeg', quality = 0.85 } = {}) {
	const s = Math.min(1, max / Math.max(canvas.width, canvas.height));
	if (s === 1) return canvas.toDataURL(type, quality);
	const c = document.createElement('canvas');
	c.width = Math.round(canvas.width * s);
	c.height = Math.round(canvas.height * s);
	c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
	return c.toDataURL(type, quality);
}
