// Compare the `diversity` sections of two synthetic dataset reports.
//
// The worker measures every finished dataset (workers/synthetic-data/labels.py,
// appearance_diversity): per class, how far the rendered instances spread in
// hue, saturation and brightness, and how often clutter occludes them. This
// module lines two reports up so a curriculum stage or a recipe change can be
// judged on numbers instead of on a preview grid. Pure: shared by the CLI and
// anything else that reads reports.

export const DIVERSITY_METRICS = [
	{ key: 'hue_spread_deg', label: 'hue spread (deg)', digits: 1 },
	{ key: 'mean_saturation', label: 'mean saturation', digits: 3 },
	{ key: 'saturation_sd', label: 'saturation spread', digits: 3 },
	{ key: 'brightness_sd', label: 'brightness spread', digits: 3 },
	{ key: 'occluded_share', label: 'share occluded', digits: 3 },
	{ key: 'mean_occlusion', label: 'mean occlusion', digits: 3 },
];

// Below this many labeled instances a class's spread figures move a lot from
// seed to seed, so the comparison says so instead of implying a trend.
export const SMALL_SAMPLE = 30;

function diversityOf(report, label) {
	if (!report || typeof report !== 'object') return { error: `${label} is not a report object.` };
	if (!report.diversity || typeof report.diversity !== 'object') {
		const worker = report.worker ? ` (rendered by ${report.worker})` : '';
		return { error: `${label} has no diversity section${worker}; datasets rendered by three.ws-synthetic-data/3 or later carry one.` };
	}
	return { diversity: report.diversity };
}

/**
 * Line up two reports class by class.
 * Returns { ok, errors, classes: [{ name, instances: [a, b], small_sample, metrics: [{ key, label, a, b, delta }] }] }.
 * A class present in only one report gets null on the other side.
 */
export function compareDiversity(before, after) {
	const a = diversityOf(before, 'The first report');
	const b = diversityOf(after, 'The second report');
	const errors = [a.error, b.error].filter(Boolean);
	if (errors.length) return { ok: false, errors, classes: [] };
	const names = [...new Set([...Object.keys(a.diversity), ...Object.keys(b.diversity)])].sort();
	const classes = names.map((name) => {
		const x = a.diversity[name] || null;
		const y = b.diversity[name] || null;
		const instances = [x ? x.instances : null, y ? y.instances : null];
		const metrics = DIVERSITY_METRICS.map(({ key, label, digits }) => {
			const va = x && typeof x[key] === 'number' ? x[key] : null;
			const vb = y && typeof y[key] === 'number' ? y[key] : null;
			const delta = va !== null && vb !== null ? Number((vb - va).toFixed(digits)) : null;
			return { key, label, a: va, b: vb, delta };
		});
		const small_sample = instances.some((n) => n !== null && n < SMALL_SAMPLE);
		return { name, instances, small_sample, metrics };
	});
	return { ok: true, errors: [], classes };
}

/** Plain-text lines for a terminal. */
export function formatComparison(result) {
	if (!result.ok) return result.errors;
	const lines = [];
	const show = (v, digits) => (v === null ? 'n/a' : v.toFixed(digits));
	for (const c of result.classes) {
		const [na, nb] = c.instances.map((n) => (n === null ? 'absent' : String(n)));
		lines.push(`${c.name}: ${na} -> ${nb} instances${c.small_sample ? ` (under ${SMALL_SAMPLE}: treat differences as noise)` : ''}`);
		for (const m of c.metrics) {
			const { digits } = DIVERSITY_METRICS.find((d) => d.key === m.key);
			const sign = m.delta === null ? '' : m.delta > 0 ? ' (+' + m.delta.toFixed(digits) + ')' : ' (' + m.delta.toFixed(digits) + ')';
			lines.push(`  ${m.label}: ${show(m.a, digits)} -> ${show(m.b, digits)}${sign}`);
		}
	}
	return lines;
}
