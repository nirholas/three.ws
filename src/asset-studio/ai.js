// Photo and AI leaves for Asset Studio. A prompt goes to the platform's
// text-to-image endpoint (/api/v1/ai/image, NVIDIA NIM FLUX, free daily
// allowance per visitor), or the visitor drops a photo. Either way the image
// is cut out in the browser, with no server and no model download:
//
//  1. estimate the backdrop colour from the image border,
//  2. flood-fill the backdrop from the border by perceptual (Lab) distance,
//  3. keep the largest connected foreground shape, soften and despill its edge,
//  4. turn it upright along its principal axis, stem end down,
//  5. crop to a card the leaf painter can lay along any twig.

const MAX_SIDE = 768;

// ── Colour space ─────────────────────────────────────────────────────────────

function srgbToLinear(c) {
	c /= 255;
	return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function toLab(r, g, b) {
	const R = srgbToLinear(r);
	const G = srgbToLinear(g);
	const B = srgbToLinear(b);
	let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
	let y = R * 0.2126 + G * 0.7152 + B * 0.0722;
	let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
	const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
	x = f(x);
	y = f(y);
	z = f(z);
	return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function median(values) {
	const s = [...values].sort((a, b) => a - b);
	return s[Math.floor(s.length / 2)];
}

/**
 * Cuts the subject out of `rgba` (w x h). Returns { alpha: Float32Array,
 * bbox, coverage, backdrop } or throws when nothing stands out from the
 * backdrop.
 */
export function cutout(rgba, w, h, { tolerance = 14 } = {}) {
	const n = w * h;
	const lab = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		const [L, A, B] = toLab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
		lab[i * 3] = L;
		lab[i * 3 + 1] = A;
		lab[i * 3 + 2] = B;
	}
	// Backdrop: median of the border ring.
	const ring = [[], [], []];
	const pushBorder = (i) => {
		ring[0].push(lab[i * 3]);
		ring[1].push(lab[i * 3 + 1]);
		ring[2].push(lab[i * 3 + 2]);
	};
	for (let x = 0; x < w; x++) {
		pushBorder(x);
		pushBorder((h - 1) * w + x);
	}
	for (let y = 0; y < h; y++) {
		pushBorder(y * w);
		pushBorder(y * w + w - 1);
	}
	const bg = [median(ring[0]), median(ring[1]), median(ring[2])];
	const dist = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const dl = lab[i * 3] - bg[0];
		const da = lab[i * 3 + 1] - bg[1];
		const db = lab[i * 3 + 2] - bg[2];
		// Lightness differences matter less than hue: a shadow is not a leaf.
		dist[i] = Math.sqrt(dl * dl * 0.5 + da * da + db * db);
	}

	// Flood the backdrop from every border pixel that looks like it.
	const isBg = new Uint8Array(n);
	const stack = new Int32Array(n);
	let sp = 0;
	const seed = (i) => {
		if (!isBg[i] && dist[i] < tolerance) {
			isBg[i] = 1;
			stack[sp++] = i;
		}
	};
	for (let x = 0; x < w; x++) {
		seed(x);
		seed((h - 1) * w + x);
	}
	for (let y = 0; y < h; y++) {
		seed(y * w);
		seed(y * w + w - 1);
	}
	while (sp) {
		const i = stack[--sp];
		const x = i % w;
		const y = (i / w) | 0;
		if (x > 0) seed(i - 1);
		if (x < w - 1) seed(i + 1);
		if (y > 0) seed(i - w);
		if (y < h - 1) seed(i + w);
	}

	// Largest connected foreground component.
	const label = new Int32Array(n).fill(-1);
	let best = -1;
	let bestSize = 0;
	let comp = 0;
	for (let i = 0; i < n; i++) {
		if (isBg[i] || label[i] !== -1) continue;
		let size = 0;
		sp = 0;
		stack[sp++] = i;
		label[i] = comp;
		while (sp) {
			const j = stack[--sp];
			size++;
			const x = j % w;
			const y = (j / w) | 0;
			const visit = (k) => {
				if (!isBg[k] && label[k] === -1) {
					label[k] = comp;
					stack[sp++] = k;
				}
			};
			if (x > 0) visit(j - 1);
			if (x < w - 1) visit(j + 1);
			if (y > 0) visit(j - w);
			if (y < h - 1) visit(j + w);
		}
		if (size > bestSize) {
			bestSize = size;
			best = comp;
		}
		comp++;
	}
	if (best < 0 || bestSize < n * 0.002) {
		throw new Error('Nothing stood out from the background. Try a photo with the leaf on a plain, contrasting surface, or raise the tolerance.');
	}
	if (bestSize > n * 0.97) {
		throw new Error('The leaf fills the whole frame, so there is no background to remove. Use a photo with some plain space around the leaf.');
	}

	// Soft edge: alpha ramps with colour distance near the boundary.
	const alpha = new Float32Array(n);
	let minX = w;
	let minY = h;
	let maxX = 0;
	let maxY = 0;
	for (let i = 0; i < n; i++) {
		if (label[i] !== best) continue;
		const x = i % w;
		const y = (i / w) | 0;
		const edge = (x > 0 && isBg[i - 1]) || (x < w - 1 && isBg[i + 1]) || (y > 0 && isBg[i - w]) || (y < h - 1 && isBg[i + w]);
		alpha[i] = edge ? Math.min(1, Math.max(0.15, (dist[i] - tolerance) / (tolerance * 1.5))) : 1;
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
	}
	return { alpha, bbox: { minX, minY, maxX, maxY }, coverage: bestSize / n, backdrop: bg };
}

/** Angle (radians) that turns the shape's principal axis vertical. */
export function uprightAngle(alpha, w, h) {
	let sx = 0;
	let sy = 0;
	let sw = 0;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const a = alpha[y * w + x];
			if (!a) continue;
			sx += x * a;
			sy += y * a;
			sw += a;
		}
	}
	const cx = sx / sw;
	const cy = sy / sw;
	let xx = 0;
	let yy = 0;
	let xy = 0;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const a = alpha[y * w + x];
			if (!a) continue;
			const dx = x - cx;
			const dy = y - cy;
			xx += dx * dx * a;
			yy += dy * dy * a;
			xy += dx * dy * a;
		}
	}
	// Eigenvalues of the second-moment matrix: a near-round shape (a maple,
	// a clover) has no meaningful long axis, so keep the photo's own
	// orientation rather than spinning it by noise.
	const tr = xx + yy;
	const disc = Math.sqrt(Math.max(0, (xx - yy) * (xx - yy) + 4 * xy * xy));
	const elongation = (tr + disc) / Math.max(1e-9, tr - disc);
	if (elongation < 1.8) return 0;
	const theta = 0.5 * Math.atan2(2 * xy, xx - yy); // principal axis angle
	// The smallest turn that stands the principal axis upright. Prompts ask
	// for the stem end down and most photos are shot that way, so the
	// smallest turn keeps the base where it was; the editor offers a flip.
	let rot = Math.PI / 2 - theta;
	while (rot > Math.PI / 2) rot -= Math.PI;
	while (rot < -Math.PI / 2) rot += Math.PI;
	return rot;
}

/** Loads a Blob or URL into an ImageBitmap no larger than MAX_SIDE. */
export async function loadBitmap(src) {
	const blob = typeof src === 'string' ? await fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`The image could not be downloaded (${r.status}).`)))) : src;
	if (!blob.type.startsWith('image/')) throw new Error('That file is not an image. Use a JPEG, PNG or WebP photo.');
	return createImageBitmap(blob);
}

/**
 * Full pipeline: bitmap → upright transparent PNG card (data URL) plus the
 * subject's average colour. `rotate` adds a manual quarter-turn correction.
 */
export function makeLeafCard(bitmap, { tolerance = 14, rotate = 0, auto = true } = {}) {
	const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
	const w = Math.max(8, Math.round(bitmap.width * scale));
	const h = Math.max(8, Math.round(bitmap.height * scale));
	const src = document.createElement('canvas');
	src.width = w;
	src.height = h;
	const sctx = src.getContext('2d', { willReadFrequently: true });
	sctx.drawImage(bitmap, 0, 0, w, h);
	const img = sctx.getImageData(0, 0, w, h);
	const { alpha, bbox, coverage, backdrop } = cutout(img.data, w, h, { tolerance });

	// Despill: remove the backdrop's tint from semi-transparent edge pixels.
	let r = 0;
	let g = 0;
	let b = 0;
	let cnt = 0;
	const d = img.data;
	const bgRgb = labBackdropToRgb(d, w, h);
	for (let i = 0; i < w * h; i++) {
		const a = alpha[i];
		if (a <= 0) {
			d[i * 4 + 3] = 0;
			continue;
		}
		if (a < 1) {
			for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.max(0, Math.min(255, (d[i * 4 + k] - bgRgb[k] * (1 - a)) / a));
		} else {
			r += d[i * 4];
			g += d[i * 4 + 1];
			b += d[i * 4 + 2];
			cnt++;
		}
		d[i * 4 + 3] = Math.round(a * 255);
	}
	sctx.putImageData(img, 0, 0);

	const angle = (auto ? uprightAngle(alpha, w, h) : 0) + (rotate * Math.PI) / 2;
	// Rotate the cropped subject into a fresh canvas sized to its new bounds.
	const bw = bbox.maxX - bbox.minX + 1;
	const bh = bbox.maxY - bbox.minY + 1;
	const cos = Math.abs(Math.cos(angle));
	const sin = Math.abs(Math.sin(angle));
	const ow = Math.ceil(bw * cos + bh * sin);
	const oh = Math.ceil(bw * sin + bh * cos);
	const pad = Math.round(Math.max(ow, oh) * 0.02);
	const out = document.createElement('canvas');
	const fit = Math.min(1, 512 / Math.max(ow + pad * 2, oh + pad * 2));
	out.width = Math.max(8, Math.round((ow + pad * 2) * fit));
	out.height = Math.max(8, Math.round((oh + pad * 2) * fit));
	const octx = out.getContext('2d');
	octx.translate(out.width / 2, out.height / 2);
	octx.rotate(angle);
	octx.scale(fit, fit);
	octx.drawImage(src, bbox.minX, bbox.minY, bw, bh, -bw / 2, -bh / 2, bw, bh);
	const hex = (v) => Math.round(v).toString(16).padStart(2, '0');
	return {
		dataUrl: out.toDataURL('image/png'),
		width: out.width,
		height: out.height,
		coverage,
		backdrop,
		color: cnt ? `#${hex(r / cnt)}${hex(g / cnt)}${hex(b / cnt)}` : '#4f7a2c',
	};
}

/** Backdrop colour in sRGB, as the median of the border pixels. */
function labBackdropToRgb(d, w, h) {
	const ch = [[], [], []];
	const push = (i) => {
		for (let k = 0; k < 3; k++) ch[k].push(d[i * 4 + k]);
	};
	for (let x = 0; x < w; x++) {
		push(x);
		push((h - 1) * w + x);
	}
	for (let y = 0; y < h; y++) {
		push(y * w);
		push(y * w + w - 1);
	}
	return ch.map(median);
}

// ── Text to image ────────────────────────────────────────────────────────────

const LIGHT_SUBJECT = /\b(white|cream|ivory|pale|snow|silver|frost|light|blond|yellow)\b/i;

/** The prompt the studio sends; the backdrop contrasts with the subject. */
export function leafPrompt(subject, part = 'leaf') {
	const clean = String(subject || '').trim().slice(0, 200);
	const backdrop = LIGHT_SUBJECT.test(clean) ? 'solid matte black' : 'solid pure white';
	const what = part === 'petal' ? `a single ${clean} flower petal` : `a single ${clean} leaf`;
	return `${what}, flat lay botanical specimen photographed from directly above, stem end pointing down, the whole ${part} visible with empty margin around it, centered, isolated on a ${backdrop} background, even soft studio lighting, no shadow, no text, sharp natural detail, photorealistic`;
}

/**
 * Calls the platform image endpoint. Resolves { url, remaining } or throws an
 * Error whose `code` the UI turns into the right recovery step.
 */
export async function generateLeafImage(subject, part) {
	const res = await fetch('/api/v1/ai/image', {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify({ prompt: leafPrompt(subject, part), aspect_ratio: '1:1' }),
	});
	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	if (res.ok && body?.url) return { url: body.url, remaining: body.quota?.remaining ?? null };
	const err = new Error(body?.message || body?.error_description || `Image generation failed (${res.status}).`);
	if (res.status === 402 || body?.error === 'free_quota_exhausted' || body?.code === 'free_quota_exhausted' || res.status === 429) {
		err.code = 'quota';
		err.message = 'The free AI images for your connection are used up for today. Upload a photo of a leaf instead (it works the same and never runs out), or come back tomorrow.';
	} else if (res.status === 503) {
		err.code = 'unavailable';
		err.message = 'The image service is busy right now. Try again in a minute, or upload a photo instead.';
	} else if (res.status === 400 || res.status === 422) {
		err.code = 'input';
	}
	throw err;
}
