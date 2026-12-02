// Bring a furniture model down to what a phone can draw and download: a triangle budget,
// textures no larger than a set side re-encoded as WebP, and the usual dedup, weld and prune.
// A house shows a dozen of these at once on the buyer page and on /floor-plan-to-3d, and a
// Forge model arrives at 5 to 13 MB with 2048 or 4096 px PNG textures, which is most of a
// phone's texture memory for a single bed. Output stays inside standard glTF 2.0 plus
// EXT_texture_webp, which GLTFLoader reads without extra decoder wiring.

import { NodeIO, VertexLayout } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

export const SLIM_DEFAULTS = { maxTris: 25000, maxTexture: 1024, maxBytes: 2_000_000, error: 0.001, quality: 85 };

async function io() {
	await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
	return new NodeIO().setVertexLayout(VertexLayout.SEPARATE).registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
}

/** Triangles, largest texture side and byte size of a glTF document. */
export function measure(doc, bytes) {
	let tris = 0;
	for (const mesh of doc.getRoot().listMeshes()) {
		for (const prim of mesh.listPrimitives()) tris += (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')?.getCount() ?? 0) / 3;
	}
	let texture = 0;
	for (const tex of doc.getRoot().listTextures()) texture = Math.max(texture, ...(tex.getSize() || [0]));
	return { tris: Math.round(tris), texture, bytes };
}

/**
 * Slim a GLB held in memory.
 * @param {Uint8Array} input the GLB bytes
 * @param {Partial<typeof SLIM_DEFAULTS>} [options]
 * @returns {Promise<{ glb: Uint8Array, before: object, after: object, changed: boolean }>}
 *   `changed` is false when the model was already inside every budget; `glb` is then the input.
 */
export async function slimGlb(input, options = {}) {
	const o = { ...SLIM_DEFAULTS, ...options };
	const reader = await io();
	const doc = await reader.readBinary(input);
	const before = measure(doc, input.byteLength);
	if (before.tris <= o.maxTris && before.texture <= o.maxTexture && before.bytes <= o.maxBytes) {
		return { glb: input, before, after: before, changed: false };
	}
	await doc.transform(dedup(), weld());
	// meshoptimizer stops at its error bound before the ratio; loosen the bound step by step
	// (as a fraction of the model's size) until the budget holds, and stop at 5% so a piece
	// never collapses into a blob for the sake of a number.
	for (let error = o.error; measure(doc, 0).tris > o.maxTris && error <= 0.05; error *= 2.5) {
		const tris = measure(doc, 0).tris;
		await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: o.maxTris / tris, error, lockBorder: false }));
	}
	await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [o.maxTexture, o.maxTexture], quality: o.quality }), prune());
	const glb = await reader.writeBinary(doc);
	return { glb, before, after: measure(doc, glb.byteLength), changed: true };
}
