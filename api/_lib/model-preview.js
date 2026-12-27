// The stand-in a visitor sees before they have the file.
//
// Whatever a browser displays can be saved, so the viewer is never sent the
// original. It gets this copy: far fewer triangles, small textures, no names,
// no animation. Someone who rips it gets the rough version.
//
// A model that is already simple cannot be made much rougher without changing
// its shape, so the counts go back to the caller and the seller is told.

import { getIO, glbHeaderSummary, isGlb } from './glb-optimize.js';
import { applyMeshOp, countTriangles } from '../../src/mesh-ops/gltf.js';

export const PREVIEW_MAX_TRIANGLES = 20_000;
export const PREVIEW_SHARE = 0.12;
export const PREVIEW_MIN_TRIANGLES = 400;
export const PREVIEW_TEXTURE_PX = 512;
/** At or above this share of the original's triangles, a preview hides little. */
export const PREVIEW_CLOSE_SHARE = 0.5;

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif']);

export const previewTarget = (faces) =>
	Math.max(PREVIEW_MIN_TRIANGLES, Math.min(PREVIEW_MAX_TRIANGLES, Math.floor(faces * PREVIEW_SHARE)));

/**
 * @param {Uint8Array} bytes the original GLB
 * @returns {Promise<{ glb: Uint8Array, faces: number, previewFaces: number, close: boolean }>}
 */
export async function makePreview(bytes) {
	if (!isGlb(bytes) || !glbHeaderSummary(bytes)) {
		throw Object.assign(new Error('That file is not a GLB model.'), { code: 'invalid_model' });
	}
	const { io, simplifier, logger } = await getIO();
	const { dequantize, prune, textureCompress } = await import('@gltf-transform/functions');
	const { default: sharp } = await import('sharp');
	const doc = await io.readBinary(bytes);
	doc.setLogger(logger);
	const root = doc.getRoot();
	await doc.transform(dequantize());

	const faces = countTriangles(doc);
	const target = previewTarget(faces);
	if (faces > target) {
		applyMeshOp(doc, 'repair', {}, { simplifier });
		applyMeshOp(doc, 'decimate', { targetTriangles: target }, { simplifier });
	}

	for (const animation of root.listAnimations()) animation.dispose();
	// A texture that cannot be shrunk would travel at full size, so it is left out.
	for (const texture of root.listTextures()) if (!IMAGE_TYPES.has(texture.getMimeType())) texture.dispose();
	await doc.transform(
		textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [PREVIEW_TEXTURE_PX, PREVIEW_TEXTURE_PX], quality: 70 }),
		prune({ keepExtras: false }),
	);
	for (const list of [root.listScenes(), root.listNodes(), root.listMeshes(), root.listMaterials(), root.listTextures()]) {
		for (const item of list) item.setName('').setExtras({});
	}
	for (const texture of root.listTextures()) texture.setURI('');
	root.setExtras({});
	const asset = root.getAsset();
	delete asset.copyright;
	delete asset.extras;

	const previewFaces = countTriangles(doc);
	return { glb: await io.writeBinary(doc), faces, previewFaces, close: previewFaces >= faces * PREVIEW_CLOSE_SHARE };
}
