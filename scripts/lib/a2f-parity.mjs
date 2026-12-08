// Numbers for the self-hosted Audio2Face-3D eval (scripts/nvidia-a2f-selfhost-eval.mjs):
// how close our worker's track is to NVIDIA's hosted one for the same speech,
// and what the latency samples say.
//
// Both tracks are in the hosted name order (api/_lib/a2f-selfhost.js aligns the
// worker's raw SDK names before this runs). Frames are paired by time, not by
// index: the two services need not start at the same time code.

/** ARKit channels that move the mouth and jaw: what a viewer reads as lip sync. */
export function isMouthChannel(name) {
	return /^(Jaw|Mouth)/.test(String(name || ''));
}

/**
 * Pair each frame of `a` with the frame of `b` nearest in time, within half a
 * frame period. Returns parallel arrays of weight rows.
 */
export function pairFrames(a, b, fps = 30) {
	const tol = 0.5 / fps + 1e-6;
	const left = [];
	const right = [];
	let j = 0;
	for (const fa of a) {
		while (j + 1 < b.length && Math.abs(b[j + 1].t - fa.t) <= Math.abs(b[j].t - fa.t)) j++;
		if (b.length && Math.abs(b[j].t - fa.t) <= tol) {
			left.push(fa.w);
			right.push(b[j].w);
		}
	}
	return { left, right };
}

/** Pearson correlation, or null when either side does not vary. */
export function pearson(x, y) {
	const n = Math.min(x.length, y.length);
	if (n < 2) return null;
	let mx = 0;
	let my = 0;
	for (let i = 0; i < n; i++) {
		mx += x[i];
		my += y[i];
	}
	mx /= n;
	my /= n;
	let sxy = 0;
	let sxx = 0;
	let syy = 0;
	for (let i = 0; i < n; i++) {
		const dx = x[i] - mx;
		const dy = y[i] - my;
		sxy += dx * dy;
		sxx += dx * dx;
		syy += dy * dy;
	}
	if (sxx < 1e-12 || syy < 1e-12) return null;
	return sxy / Math.sqrt(sxx * syy);
}

export function meanAbsDiff(x, y) {
	const n = Math.min(x.length, y.length);
	if (!n) return null;
	let s = 0;
	for (let i = 0; i < n; i++) s += Math.abs(x[i] - y[i]);
	return s / n;
}

/**
 * Per-channel parity of one clip.
 * @returns {{ pairedFrames, channels: Array<{ name, mouth, corr, mad }> }}
 */
export function clipParity(names, hostedFrames, selfFrames, fps = 30) {
	const { left, right } = pairFrames(hostedFrames, selfFrames, fps);
	const channels = names.map((name, k) => {
		const x = left.map((w) => Number(w[k]) || 0);
		const y = right.map((w) => Number(w[k]) || 0);
		return { name, mouth: isMouthChannel(name), corr: pearson(x, y), mad: meanAbsDiff(x, y) };
	});
	return { pairedFrames: left.length, channels };
}

function mean(values) {
	const v = values.filter((n) => Number.isFinite(n));
	return v.length ? v.reduce((s, n) => s + n, 0) / v.length : null;
}

/**
 * Fold clip results into one row per channel and two summary groups.
 * A channel's correlation is averaged over the clips where both sides moved;
 * `corrClips` says how many that was.
 */
export function summarizeParity(names, clips) {
	const perChannel = names.map((name, k) => {
		const corrs = clips.map((c) => c.channels[k].corr).filter((n) => n !== null);
		return {
			name,
			mouth: isMouthChannel(name),
			corr: mean(corrs),
			corrClips: corrs.length,
			mad: mean(clips.map((c) => c.channels[k].mad)),
		};
	});
	const group = (rows) => ({
		channels: rows.length,
		meanCorr: mean(rows.map((r) => r.corr)),
		meanMad: mean(rows.map((r) => r.mad)),
	});
	return {
		clips: clips.length,
		pairedFrames: clips.reduce((s, c) => s + c.pairedFrames, 0),
		perChannel,
		mouth: group(perChannel.filter((r) => r.mouth)),
		other: group(perChannel.filter((r) => !r.mouth)),
	};
}

/** Nearest-rank percentile of a numeric sample. */
export function percentile(values, p) {
	const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
	if (!v.length) return null;
	const rank = Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1));
	return v[rank];
}

export function latencySummary(values) {
	const v = values.filter((n) => Number.isFinite(n));
	return {
		n: v.length,
		p50: percentile(v, 50),
		p95: percentile(v, 95),
		max: v.length ? Math.max(...v) : null,
		mean: mean(v),
	};
}

/**
 * Cost of one request on a Cloud Run GPU instance billed per instance-second.
 * `busySec` is the time the instance spends on the request; the idle tail a
 * scale-to-zero instance is billed for after its last request is reported
 * separately by the caller, because it is shared by every request in a burst.
 */
export function costPerRequest(busySec, { gpuPerSec, cpuPerVcpuSec, memPerGibSec, vcpu, memGib }) {
	const perSec = gpuPerSec + cpuPerVcpuSec * vcpu + memPerGibSec * memGib;
	return { perSec, usd: busySec * perSec };
}
