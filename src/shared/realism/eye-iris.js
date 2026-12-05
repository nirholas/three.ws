/**
 * Where the iris sits in an eye texture.
 *
 * Avatar eyes paint the iris, pupil and sclera into one base-colour texture
 * mapped onto an eyeball (wolf3d style) or a cap. The eye shader needs the
 * iris centre and radius in UV space to recess the iris under the cornea and to
 * draw the limbal ring on its edge.
 *
 * `detectIris` finds them from the pixels. It is a pure function over RGBA
 * bytes so it runs in the browser (after one canvas read per texture) and in
 * node tests. It never throws: an eye it cannot read returns `null`, and the
 * caller falls back to IRIS_TABLE (measured once for the shipped templates),
 * then to "no iris effects" for that avatar.
 *
 * Method: the iris is the dark disc around the texture's centre. The dark/light
 * threshold sits halfway between the 1st and 75th luma percentile. From the
 * centroid of the dark pixels, 96 rays march inward from the texture edge to the
 * first dark pixel. Marching inward is what makes a specular highlight painted
 * inside the iris harmless. The radius is the median ray length; the centre is
 * the median midpoint of opposite rays. The result is rejected when the rays
 * disagree (not a disc) or the disc is not plausible for an eye.
 */

const RAYS = 96;
const SAMPLE_SIZE = 128;

/**
 * Measured with detectIris on the three shipped templates by
 * tests/realism-eye-iris.test.js (which fails if the detector drifts from this
 * table). `flatSclera` is true when the white of the eye is an unpainted flat
 * colour, so the shader may add faint veins; the wolf3d eye bakes shading and
 * a skin-coloured surround into its texture and gets none.
 */
export const IRIS_TABLE = Object.freeze({
	Wolf3D_Eye: Object.freeze({ cx: 0.5, cy: 0.49, radius: 0.195, flatSclera: false }),
	Parametric_Eyes: Object.freeze({ cx: 0.5, cy: 0.5, radius: 0.077, flatSclera: true }),
	MHR_Eye: Object.freeze({ cx: 0.5, cy: 0.5, radius: 0.077, flatSclera: true }),
});

function lumaPlane(rgba, w, h) {
	const out = new Float32Array(w * h);
	for (let i = 0, p = 0; i < out.length; i++, p += 4) {
		out[i] = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) / 255;
	}
	return out;
}

function percentile(values, q) {
	const sorted = Float32Array.from(values).sort();
	return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

function median(values) {
	const sorted = Array.from(values).sort((a, b) => a - b);
	const n = sorted.length;
	return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

/**
 * @param {Uint8ClampedArray|Uint8Array} rgba row-major, top row first
 * @param {number} width
 * @param {number} height
 * @returns {{ cx: number, cy: number, radius: number, flatSclera: boolean, confidence: number } | null}
 *   centre and radius in UV (0..1 of the texture width, v measured from the top row)
 */
export function detectIris(rgba, width, height) {
	if (!rgba || width < 16 || height < 16 || rgba.length < width * height * 4) return null;
	const luma = lumaPlane(rgba, width, height);
	const lo = percentile(luma, 0.01);
	const hi = percentile(luma, 0.75);
	if (hi - lo < 0.12) return null; // no contrast: nothing painted that reads as an iris
	const threshold = lo + 0.5 * (hi - lo);
	const at = (x, y) => {
		const ix = Math.min(width - 1, Math.max(0, Math.round(x)));
		const iy = Math.min(height - 1, Math.max(0, Math.round(y)));
		return luma[iy * width + ix];
	};

	// Centroid of the dark pixels in the central half of the texture.
	let sx = 0;
	let sy = 0;
	let count = 0;
	for (let y = Math.floor(height * 0.2); y < Math.ceil(height * 0.8); y++) {
		for (let x = Math.floor(width * 0.2); x < Math.ceil(width * 0.8); x++) {
			if (luma[y * width + x] < threshold) {
				sx += x;
				sy += y;
				count++;
			}
		}
	}
	if (count < 12) return null;
	let cx = sx / count;
	let cy = sy / count;

	const maxR = Math.min(width, height) * 0.45;
	const edgeAt = (angle, ox, oy) => {
		const dx = Math.cos(angle);
		const dy = Math.sin(angle);
		for (let r = maxR; r > 1; r -= 0.5) {
			if (at(ox + dx * r, oy + dy * r) < threshold) return r;
		}
		return 0;
	};

	// Two passes: the second recentres on the disc the first found.
	let radii = [];
	for (let pass = 0; pass < 2; pass++) {
		radii = [];
		const midsX = [];
		const midsY = [];
		const half = RAYS / 2;
		const reach = new Float32Array(RAYS);
		for (let k = 0; k < RAYS; k++) reach[k] = edgeAt((k / RAYS) * Math.PI * 2, cx, cy);
		for (let k = 0; k < half; k++) {
			const a = (k / RAYS) * Math.PI * 2;
			const r1 = reach[k];
			const r2 = reach[k + half];
			radii.push(r1, r2);
			midsX.push((cx + Math.cos(a) * r1 + cx - Math.cos(a) * r2) / 2);
			midsY.push((cy + Math.sin(a) * r1 + cy - Math.sin(a) * r2) / 2);
		}
		cx = median(midsX);
		cy = median(midsY);
	}

	const r = median(radii);
	const deviations = radii.map((v) => Math.abs(v - r));
	const spread = median(deviations) / Math.max(r, 1e-6);
	const rUv = r / width;
	const cxUv = cx / width;
	const cyUv = cy / height;
	if (!(spread < 0.12) || rUv < 0.03 || rUv > 0.33) return null;
	if (cxUv < 0.25 || cxUv > 0.75 || cyUv < 0.25 || cyUv > 0.75) return null;

	// Sclera flatness: luma spread in the annulus between 1.6 r and the maxR circle.
	const annulus = [];
	for (let k = 0; k < 256; k++) {
		const a = (k / 256) * Math.PI * 2;
		for (let rr = r * 1.6; rr < maxR; rr += Math.max(1, (maxR - r * 1.6) / 6)) {
			annulus.push(at(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr));
		}
	}
	const flatSclera = annulus.length > 0 && percentile(annulus, 0.95) - percentile(annulus, 0.05) < 0.06;

	return {
		cx: cxUv,
		cy: cyUv,
		radius: rUv,
		flatSclera,
		confidence: Math.max(0, 1 - spread / 0.12),
	};
}

const cache = new WeakMap();

function readPixels(image, size) {
	const w = image.naturalWidth || image.videoWidth || image.width;
	const h = image.naturalHeight || image.videoHeight || image.height;
	if (!w || !h) return null;
	const scale = Math.min(1, size / Math.max(w, h));
	const cw = Math.max(16, Math.round(w * scale));
	const ch = Math.max(16, Math.round(h * scale));
	const canvas =
		typeof OffscreenCanvas !== 'undefined'
			? new OffscreenCanvas(cw, ch)
			: Object.assign(document.createElement('canvas'), { width: cw, height: ch });
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) return null;
	ctx.drawImage(image, 0, 0, cw, ch);
	return { data: ctx.getImageData(0, 0, cw, ch).data, width: cw, height: ch };
}

/**
 * Detect the iris of a three.js texture, once (cached per texture). Returns the
 * detector result in the UV convention the shader samples with, or null.
 */
export function measureTextureIris(texture) {
	if (!texture?.image) return null;
	if (cache.has(texture)) return cache.get(texture);
	let result = null;
	try {
		const px = readPixels(texture.image, SAMPLE_SIZE);
		result = px ? detectIris(px.data, px.width, px.height) : null;
		// A texture uploaded with flipY has v measured from the bottom row.
		if (result && texture.flipY) result = { ...result, cy: 1 - result.cy };
	} catch {
		result = null; // tainted or unreadable image: fall back to the table
	}
	cache.set(texture, result);
	return result;
}

/**
 * The iris of an eye material: detector first, then the shipped-template table
 * by material name, then null (the shader then skips the iris effects).
 *
 * @returns {{ cx: number, cy: number, radius: number, flatSclera: boolean, source: 'detected'|'table' } | null}
 */
export function resolveIris(material) {
	const detected = measureTextureIris(material?.map);
	if (detected) return { ...detected, source: 'detected' };
	const row = IRIS_TABLE[material?.name];
	return row ? { ...row, source: 'table' } : null;
}
