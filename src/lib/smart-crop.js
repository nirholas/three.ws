/**
 * Focal-point cropping: cut an image to a target aspect ratio around the part
 * that matters instead of its geometric centre.
 *
 *   const { crop, focal } = await smartCrop(img, '1:1');
 *   ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, 0, 0, 256, 256);
 *
 * The focal point comes from one of two places:
 *
 * 1. Locally, with no network: the image is drawn onto a small canvas and the
 *    focal point is the centroid of its alpha (for a cut-out or a viewer frame
 *    on a transparent background), or else of its edge energy weighted by how
 *    far each pixel's colour is from the border colour (the background). A
 *    flat image falls back to the centre.
 * 2. Optionally, Moondream 3 on fal (`fal-ai/moondream3-preview/point`, prompt
 *    "focal point"), only when the caller passes its own fal key. The request
 *    goes straight from the browser to fal with that key; this module never
 *    stores the key or sends it anywhere else, and any failure falls back to
 *    the local point.
 *
 * calculateCrop and the Moondream request shape follow fal-ai-community/smart-crop
 * (src/components/FocalCropper.tsx), MIT License, Copyright (c) 2025 fal.ai:
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a copy
 *   of this software and associated documentation files (the "Software"), to deal
 *   in the Software without restriction, including without limitation the rights
 *   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 *   copies of the Software, and to permit persons to whom the Software is
 *   furnished to do so, subject to the following conditions:
 *
 *   The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 *   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 *   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 *   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 *   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 *   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 *   SOFTWARE.
 */

export const MOONDREAM_ENDPOINT = 'https://fal.run/fal-ai/moondream3-preview/point';
const SAMPLE_SIDE = 128;
const UPLOAD_SIDE = 768;

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** Aspect ratio as a positive number, from a number or a "W:H" string. */
export function parseAspect(aspect) {
	if (typeof aspect === 'number') {
		if (Number.isFinite(aspect) && aspect > 0) return aspect;
	} else if (typeof aspect === 'string') {
		const m = aspect.trim().match(/^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/);
		if (m && Number(m[1]) > 0 && Number(m[2]) > 0) return Number(m[1]) / Number(m[2]);
	}
	throw new Error(`aspect must be a positive number or "W:H", got ${JSON.stringify(aspect)}`);
}

/**
 * The largest crop of the target aspect that fits the image, centred on the
 * normalised focal point (0..1 on each axis) and clamped inside the image.
 * @returns {{ x: number, y: number, width: number, height: number }} in pixels
 */
export function calculateCrop(imageWidth, imageHeight, focalX, focalY, aspect) {
	if (!(imageWidth > 0 && imageHeight > 0)) throw new Error('image dimensions must be positive');
	const target = parseAspect(aspect);
	let width;
	let height;
	if (imageWidth / imageHeight > target) {
		height = imageHeight;
		width = height * target;
	} else {
		width = imageWidth;
		height = width / target;
	}
	const fx = Number.isFinite(focalX) ? clamp01(focalX) : 0.5;
	const fy = Number.isFinite(focalY) ? clamp01(focalY) : 0.5;
	const x = Math.max(0, Math.min(fx * imageWidth - width / 2, imageWidth - width));
	const y = Math.max(0, Math.min(fy * imageHeight - height / 2, imageHeight - height));
	return { x, y, width, height };
}

/**
 * Focal point of an RGBA pixel buffer, with no network.
 * @param {{ data: ArrayLike<number>, width: number, height: number }} pixels
 * @returns {{ x: number, y: number, source: 'alpha' | 'saliency' | 'center' }}
 */
export function localFocalPoint({ data, width, height }) {
	const n = width * height;
	if (!n || !data || data.length < n * 4) return { x: 0.5, y: 0.5, source: 'center' };

	// Alpha first: a cut-out or a render on a transparent background says
	// exactly where the subject is.
	let clear = 0;
	for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 250) clear++;
	const clearShare = clear / n;
	if (clearShare > 0.02 && clearShare < 0.98) {
		let sw = 0;
		let sx = 0;
		let sy = 0;
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const a = data[(y * width + x) * 4 + 3] / 255;
				sw += a;
				sx += a * (x + 0.5);
				sy += a * (y + 0.5);
			}
		}
		if (sw > 0) return { x: sx / sw / width, y: sy / sw / height, source: 'alpha' };
	}

	// Otherwise: edge energy, boosted where the colour differs from the border
	// (taken as the background), keeping only above-average pixels so a uniform
	// texture does not pull the point around.
	const lum = new Float32Array(n);
	let br = 0;
	let bg = 0;
	let bb = 0;
	let bn = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			lum[y * width + x] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
			if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
				br += data[i];
				bg += data[i + 1];
				bb += data[i + 2];
				bn++;
			}
		}
	}
	br /= bn;
	bg /= bn;
	bb /= bn;
	const energy = new Float32Array(n);
	let total = 0;
	for (let y = 1; y < height - 1; y++) {
		for (let x = 1; x < width - 1; x++) {
			const k = y * width + x;
			const gx = lum[k + 1] - lum[k - 1];
			const gy = lum[k + width] - lum[k - width];
			const i = k * 4;
			const dist = Math.hypot(data[i] - br, data[i + 1] - bg, data[i + 2] - bb) / 441.7;
			const e = (Math.abs(gx) + Math.abs(gy)) * (1 + 2 * dist) + 64 * dist;
			energy[k] = e;
			total += e;
		}
	}
	const mean = total / n;
	let sw = 0;
	let sx = 0;
	let sy = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const w = energy[y * width + x] - mean;
			if (w <= 0) continue;
			sw += w;
			sx += w * (x + 0.5);
			sy += w * (y + 0.5);
		}
	}
	if (sw <= 1e-6) return { x: 0.5, y: 0.5, source: 'center' };
	return { x: sx / sw / width, y: sy / sw / height, source: 'saliency' };
}

function sourceSize(source) {
	const w = source.naturalWidth || source.videoWidth || source.width || 0;
	const h = source.naturalHeight || source.videoHeight || source.height || 0;
	return { w, h };
}

function makeCanvas(w, h) {
	if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	return c;
}

/**
 * Draws an image, canvas, bitmap or video frame onto a small canvas and reads
 * its pixels. Returns null when the source is cross-origin (a tainted canvas).
 */
export function samplePixels(source, maxSide = SAMPLE_SIDE) {
	const { w, h } = sourceSize(source);
	if (!w || !h) return null;
	const k = Math.min(1, maxSide / Math.max(w, h));
	const sw = Math.max(1, Math.round(w * k));
	const sh = Math.max(1, Math.round(h * k));
	const canvas = makeCanvas(sw, sh);
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(source, 0, 0, sw, sh);
	try {
		return ctx.getImageData(0, 0, sw, sh);
	} catch {
		return null;
	}
}

/** The local focal point of a drawable source; the centre when it cannot be read. */
export function localFocalPointOf(source) {
	const pixels = samplePixels(source);
	return pixels ? localFocalPoint(pixels) : { x: 0.5, y: 0.5, source: 'center' };
}

async function toDataUrl(source) {
	const { w, h } = sourceSize(source);
	const k = Math.min(1, UPLOAD_SIDE / Math.max(w, h));
	const canvas = makeCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
	canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
	if (canvas.convertToBlob) {
		const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
		return await new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result);
			reader.onerror = () => reject(reader.error);
			reader.readAsDataURL(blob);
		});
	}
	return canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * Asks Moondream 3 on fal for the focal point, with the caller's own fal key.
 * `image` is an https URL, a data URL, or a drawable source (sent as a
 * downscaled JPEG data URL). Throws on any failure; findFocalPoint catches it.
 * @returns {Promise<{ x: number, y: number, source: 'moondream' }>}
 */
export async function moondreamFocalPoint(image, { falKey, prompt = 'focal point', fetchImpl = globalThis.fetch, timeoutMs = 20000, signal } = {}) {
	if (typeof falKey !== 'string' || !falKey.trim()) throw new Error('a fal key is required for Moondream');
	const imageUrl = typeof image === 'string' ? image : await toDataUrl(image);
	const timeout = AbortSignal.timeout(timeoutMs);
	const res = await fetchImpl(MOONDREAM_ENDPOINT, {
		method: 'POST',
		headers: { authorization: `Key ${falKey.trim()}`, 'content-type': 'application/json' },
		body: JSON.stringify({ image_url: imageUrl, prompt }),
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	});
	if (!res.ok) throw new Error(`Moondream answered ${res.status}`);
	const body = await res.json();
	const p = body?.points?.[0];
	if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) {
		throw new Error('Moondream returned no usable point');
	}
	return { x: p.x, y: p.y, source: 'moondream' };
}

/**
 * The focal point of a drawable source: Moondream when `falKey` is given and it
 * answers, otherwise the local estimate.
 * @returns {Promise<{ x: number, y: number, source: string, error?: string }>}
 */
export async function findFocalPoint(source, options = {}) {
	if (options.falKey) {
		try {
			return await moondreamFocalPoint(options.imageUrl || source, options);
		} catch (err) {
			return { ...localFocalPointOf(source), error: String(err?.message || err) };
		}
	}
	return localFocalPointOf(source);
}

/**
 * The crop rectangle for a drawable source at a target aspect, and the focal
 * point it was centred on.
 */
export async function smartCrop(source, aspect, options = {}) {
	const { w, h } = sourceSize(source);
	const focal = await findFocalPoint(source, options);
	return { crop: calculateCrop(w, h, focal.x, focal.y, aspect), focal };
}

/** Synchronous, local-only crop rectangle, for callers that cannot await. */
export function smartCropLocal(source, aspect) {
	const { w, h } = sourceSize(source);
	const focal = localFocalPointOf(source);
	return { crop: calculateCrop(w, h, focal.x, focal.y, aspect), focal };
}
