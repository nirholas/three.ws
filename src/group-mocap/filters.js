// Small 1-D signal filters for offline motion clean-up. Every function takes a
// plain numeric array (one value per frame), returns a new Float64Array, and
// treats the ends of the clip as held values, so a filter never pulls the first
// or last frame toward zero.

function at(a, i) {
	return a[i < 0 ? 0 : i >= a.length ? a.length - 1 : i];
}

/** Gaussian smoothing with `sigma` in frames. */
export function gaussian(a, sigma) {
	const n = a.length;
	const out = new Float64Array(n);
	if (!(sigma > 0.05) || n < 2) return Float64Array.from(a);
	const r = Math.max(1, Math.ceil(sigma * 4));
	const k = new Float64Array(r + 1);
	let sum = 0;
	for (let i = 0; i <= r; i++) {
		k[i] = Math.exp(-0.5 * (i / sigma) ** 2);
		sum += i ? 2 * k[i] : k[i];
	}
	for (let t = 0; t < n; t++) {
		let v = a[t] * k[0];
		for (let i = 1; i <= r; i++) v += k[i] * (at(a, t - i) + at(a, t + i));
		out[t] = v / sum;
	}
	return out;
}

/** Rolling percentile (0 to 100) over an odd window of `size` frames. */
export function rollingPercentile(a, percentile, size) {
	const n = a.length;
	const half = Math.max(0, Math.floor(size / 2));
	const out = new Float64Array(n);
	for (let t = 0; t < n; t++) {
		const w = [];
		for (let i = -half; i <= half; i++) w.push(at(a, t + i));
		w.sort((x, y) => x - y);
		out[t] = w[Math.min(w.length - 1, Math.floor((percentile / 100) * w.length))];
	}
	return out;
}

export function rollingMedian(a, size) {
	return rollingPercentile(a, 50, size);
}

export function rollingMax(a, size) {
	return rollingPercentile(a, 100, size);
}

export function median(a) {
	const w = Array.from(a).filter(Number.isFinite).sort((x, y) => x - y);
	if (!w.length) return NaN;
	const m = w.length >> 1;
	return w.length % 2 ? w[m] : 0.5 * (w[m - 1] + w[m]);
}

/** Closed [start, end] index ranges where `test(i)` holds. */
export function spans(n, test) {
	const out = [];
	let start = -1;
	for (let i = 0; i <= n; i++) {
		const on = i < n && Boolean(test(i));
		if (on && start < 0) start = i;
		if (!on && start >= 0) {
			out.push([start, i - 1]);
			start = -1;
		}
	}
	return out;
}

/**
 * Fill non-finite samples by linear interpolation between their neighbours,
 * holding the nearest known value past either end. All-missing input is zeros.
 */
export function fillGaps(a) {
	const n = a.length;
	const out = Float64Array.from(a);
	let prev = -1;
	for (let t = 0; t < n; t++) {
		if (!Number.isFinite(a[t])) continue;
		if (prev < 0) out.fill(a[t], 0, t);
		else {
			for (let i = prev + 1; i < t; i++) {
				out[i] = a[prev] + ((a[t] - a[prev]) * (i - prev)) / (t - prev);
			}
		}
		prev = t;
	}
	if (prev < 0) return new Float64Array(n);
	out.fill(a[prev], prev + 1);
	return out;
}

/** Unwrap a sequence of radians so consecutive samples never jump by 2 pi. */
export function unwrap(a) {
	const out = Float64Array.from(a);
	for (let t = 1; t < out.length; t++) {
		const d = a[t] - a[t - 1];
		out[t] = out[t - 1] + Math.atan2(Math.sin(d), Math.cos(d));
	}
	return out;
}
