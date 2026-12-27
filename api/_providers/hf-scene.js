// "Scene from a photo" on free Hugging Face ZeroGPU Spaces, for when the SAM 3D
// Objects worker (a 32 GB+ GPU) is not connected. Runs as the `sam3d` lane of
// api/_providers/hf-tools.js, which owns the job record, storage and quota cooldown.
//
//   find the objects   the vision chain, else Florence-2 on gokaygokay/Florence-2
//                      (Apache-2.0; its object detection, about 2 s of GPU)
//   each object        crop it out of the photo, then trellis-community/TRELLIS
//                      (MIT): background removal (no GPU), then image to textured
//                      GLB in one 120 s ZeroGPU slot (about 20-30 s used)
//   the scene          api/_lib/scene-from-crops.js lays the objects out like the
//                      photo in one GLB with the worker's node names and manifest
//
// Measured on 2026-12-27: TRELLIS's generate_and_extract_glb asks ZeroGPU for a
// 120 s slot, which a free account may request (TRELLIS.2 asks for 240 s, which
// it may not). ZeroGPU admits a call only when the slot fits in what is left of
// the day's quota, so a free account makes a handful of objects a day; objects
// run one after another, and once the quota is spent the rest are reported as
// skipped rather than failing the objects already made.
//
// Env: HF_SPACE_SAM3D (a TRELLIS Space slug to use instead), HF_SPACE_DETECT (a
// Florence-2 Space), HF_SCENE_MAX_OBJECTS (default 4).

import sharp from 'sharp';
import { callSpace, downloadFirst, fileCandidates, newSessionHash, uploadToSpace, SpaceError } from '../_lib/gradio-space.js';
import { composeScene, cropObject, parseFlorenceDetections } from '../_lib/scene-from-crops.js';
import { normalizeDetectedBoxes } from '../_lib/forge-objects.js';

export const TRELLIS_SPACE = 'trellis-community/TRELLIS';
export const FLORENCE_SPACE = 'gokaygokay/Florence-2';
const OBJECT_MAX_BYTES = 64 * 1024 * 1024;

export function sceneMaxObjects() {
	const n = Number(process.env.HF_SCENE_MAX_OBJECTS);
	return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 4;
}

const trellisSpace = () => process.env.HF_SPACE_SAM3D || TRELLIS_SPACE;
const florenceSpace = () => process.env.HF_SPACE_DETECT || FLORENCE_SPACE;

/** Run `fn(token)`; when the account's quota is spent, once more on the server's anonymous quota. */
export async function withAnonymousRetry(fn, token) {
	try {
		return await fn(token);
	} catch (err) {
		if (!(err instanceof SpaceError) || !err.quota || !token) throw err;
		return fn(null);
	}
}

const isFileNode = (n) => n && typeof n === 'object' && typeof n.path === 'string';

/** The photo, upright (EXIF applied), as PNG bytes with its size. */
export async function uprightPhoto(bytes) {
	const { data, info } = await sharp(bytes).rotate().png().toBuffer({ resolveWithObject: true });
	return { photo: data, width: info.width, height: info.height };
}

/**
 * Box the objects with Florence-2. Returns [{ label, box }] in fractions of the
 * frame, cleaned like the vision chain's answer (normalizeDetectedBoxes).
 */
export async function detectWithFlorence({ photo, width, height }, maxObjects, { token = null, fetchImpl } = {}) {
	const space = florenceSpace();
	const run = async (tok) => {
		const file = await uploadToSpace({ space, buffer: photo, name: 'photo.png', token: tok, fetchImpl });
		return callSpace({ space, api: 'process_image', data: [file, 'Object Detection', '', 'microsoft/Florence-2-large'], token: tok, timeoutMs: 120_000, fetchImpl });
	};
	const { output } = await withAnonymousRetry(run, token);
	const text = output.find((o) => typeof o === 'string') || '';
	return normalizeDetectedBoxes({ objects: parseFlorenceDetections(text, width, height) }, maxObjects);
}

/** One crop to one textured GLB on TRELLIS. Returns the GLB bytes. */
export async function trellisObject(png, { token = null, seed = 0, fetchImpl } = {}) {
	const space = trellisSpace();
	const sessionHash = newSessionHash();
	const call = (api, data, timeoutMs) => callSpace({ space, api, data, token, sessionHash, timeoutMs, fetchImpl });
	// Makes the session's working directory, where the GLB is written.
	await call('start_session', [], 60_000);
	const file = await uploadToSpace({ space, buffer: png, name: 'object.png', token, fetchImpl });
	// Background removal: a CPU step on the Space, no GPU quota.
	const pre = await call('preprocess_image', [file], 120_000);
	const image = pre.output.find(isFileNode);
	if (!image) throw new SpaceError('background removal returned no image');
	// image, multi-images, seed, sparse-structure guidance and steps, latent guidance
	// and steps, multi-image algorithm, mesh simplify, texture size: the Space's defaults.
	const run = await call('generate_and_extract_glb', [image, [], seed, 7.5, 12, 3.0, 12, 'stochastic', 0.95, 1024], 280_000);
	const glb = run.output.find((o) => isFileNode(o) && /\.glb$/i.test(o.path));
	if (!glb) throw new SpaceError('TRELLIS finished without a GLB');
	return downloadFirst(fileCandidates(glb, run.base, run.prefix), { token, maxBytes: OBJECT_MAX_BYTES, fetchImpl });
}

/**
 * The whole scene. `boxes` are [x0, y0, x1, y1] fractions, `labels` their names.
 * Returns { glb, objects, skipped }. Throws when no object could be made; a
 * SpaceError with quota=true when that was because the free GPU time is spent.
 */
export async function runScene({ photoBytes, boxes, labels = [], seed = 0, token = null, fetchImpl, makeObject = trellisObject }) {
	const { photo, width, height } = await uprightPhoto(photoBytes);
	const cap = sceneMaxObjects();
	const items = [];
	const skipped = [];
	let quotaError = null;
	for (const [i, box] of boxes.slice(0, cap).entries()) {
		if (quotaError) {
			skipped.push({ index: i, reason: 'the free GPU time for today ran out before this object' });
			continue;
		}
		try {
			const png = await cropObject(photo, box, { width, height });
			const glb = await withAnonymousRetry((tok) => makeObject(png, { token: tok, seed, fetchImpl }), token);
			items.push({ glb, box, label: labels[i] || null, inputIndex: i });
		} catch (err) {
			if (err instanceof SpaceError && err.quota) quotaError = err;
			skipped.push({ index: i, reason: String(err?.message || err).slice(0, 200) });
		}
	}
	for (let i = cap; i < boxes.length; i++) skipped.push({ index: i, reason: `the free lane makes at most ${cap} objects per scene` });

	const scene = items.length ? await composeScene(items, { aspect: width / height }) : { glb: null, objects: [], skipped: [] };
	const allSkipped = [...skipped, ...scene.skipped].sort((a, b) => a.index - b.index);
	if (!scene.objects.length) {
		if (quotaError) throw quotaError;
		throw new Error(`no object could be reconstructed (${allSkipped.map((s) => s.reason).join('; ') || 'no objects'})`);
	}
	return { glb: scene.glb, objects: scene.objects, skipped: allSkipped };
}
