// Seeded scene sampling for the /synthetic browser preview. Pure functions, no
// DOM and no three.js, so the same recipe and seed always lay out the same
// scene and the tests can pin it. The preview draws these placements with
// WebGL; the worker (workers/synthetic-data) draws its own placements with
// Blender and PyBullet physics, so the preview shows what the randomization
// ranges produce, not the exact frames the worker will render.

/** mulberry32: a small, fast, well-distributed 32-bit generator. */
export function rng(seed) {
	let a = seed >>> 0;
	const next = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return next;
}

const between = (r, [lo, hi]) => lo + (hi - lo) * r();
const intBetween = (r, [lo, hi]) => lo + Math.floor(r() * (hi - lo + 1));

/** Tanner Helland's blackbody approximation, 0..1 per channel. */
export function kelvinToRgb(kelvin) {
	const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
	const red = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
	const green = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
	const blue = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
	const c = (v) => Math.min(255, Math.max(0, v)) / 255;
	return [c(red), c(green), c(blue)];
}

/**
 * Sample one image's scene from a normalized recipe.
 * @param {object} recipe output of validateRecipe
 * @param {number} seed the image seed (recipe.seed + image index in the worker)
 * @param {{ radii: number[] }} sizes footprint radius in metres per class index, from the loaded models
 * @returns {{ objects: object[], light: object, camera: object }}
 */
export function sampleScene(recipe, seed, sizes) {
	const r = rng(seed);
	const rz = recipe.randomize;
	const count = intBetween(r, recipe.objects_per_image);
	const slots = [];
	const objects = [];
	const placeable = recipe.classes.length;
	for (let i = 0; i < count; i += 1) {
		const cls = Math.floor(r() * placeable);
		const scale = between(r, rz.scale);
		const radius = (sizes.radii[cls] || 0.3) * scale;
		let x = 0;
		let z = 0;
		let spread = Math.max(0.6, Math.sqrt(count) * 0.55);
		let placed = false;
		for (let attempt = 0; attempt < 40 && !placed; attempt += 1) {
			x = (r() - 0.5) * 2 * spread;
			z = (r() - 0.5) * 2 * spread;
			placed = slots.every((s) => Math.hypot(s.x - x, s.z - z) >= (s.radius + radius) * 0.9);
			if (!placed && attempt % 8 === 7) spread *= 1.25;
		}
		slots.push({ x, z, radius });
		objects.push({
			cls,
			instance: i + 1,
			x,
			z,
			yaw: (between(r, rz.yaw_deg) * Math.PI) / 180,
			tilt: (between(r, rz.tilt_deg) * Math.PI) / 180,
			tiltAxis: r() * Math.PI * 2,
			scale,
			hue: between(r, rz.hue_shift_deg),
			saturation: between(r, rz.saturation),
			brightness: between(r, rz.brightness),
		});
	}
	const light = {
		intensity: between(r, rz.light_intensity),
		kelvin: between(r, rz.color_temp_k),
		azimuth: r() * Math.PI * 2,
		elevation: ((35 + r() * 40) * Math.PI) / 180,
	};
	const camera = {
		fov: between(r, rz.fov_deg),
		distance: between(r, rz.distance),
		elevation: (between(r, rz.elevation_deg) * Math.PI) / 180,
		azimuth: r() * Math.PI * 2,
	};
	return { objects, light, camera };
}

/** Clamp a projected box to the frame; null when it is wholly outside or has no area. */
export function clipBox(box, width, height) {
	const x0 = Math.max(0, box.x0);
	const y0 = Math.max(0, box.y0);
	const x1 = Math.min(width, box.x1);
	const y1 = Math.min(height, box.y1);
	if (x1 - x0 < 1 || y1 - y0 < 1) return null;
	const full = (box.x1 - box.x0) * (box.y1 - box.y0);
	return { x0, y0, x1, y1, truncated: full > 0 ? 1 - ((x1 - x0) * (y1 - y0)) / full : 0 };
}

/** Distinct, stable colors for instance ids and class ids, as #rrggbb. */
export function idColor(index) {
	const h = ((index * 137.508) % 360) / 360;
	const s = 0.75;
	const l = (52 + ((index * 17) % 3) * 8) / 100;
	const a = s * Math.min(l, 1 - l);
	const f = (n) => {
		const k = (n + h * 12) % 12;
		const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
		return Math.round(v * 255).toString(16).padStart(2, '0');
	};
	return `#${f(0)}${f(8)}${f(4)}`;
}

export function packIdColor(id) {
	return [(id & 0xff) / 255, ((id >> 8) & 0xff) / 255, ((id >> 16) & 0xff) / 255];
}
