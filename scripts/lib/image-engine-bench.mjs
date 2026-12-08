// The fixed inputs and the arithmetic of the image-engine bench
// (scripts/nvidia-image-engine-bench.mjs). Pure: no network, no GCP, so the
// prompt set, the scoring and the tables are unit tested
// (tests/image-engine-bench.test.js) and every run measures the same thing.

// Thirty prompts in the shapes Forge users type into text-to-3D: short subject
// phrases with a material or two, across the four kinds the order names. Each
// carries its own fixed seed, so a rerun (or the other candidate, or the
// keyless rung) draws the same noise for the same prompt.
export const BENCH_PROMPTS = Object.freeze(
	[
		['character', 'a knight in weathered plate armor holding a longsword'],
		['character', 'a cute cartoon robot with round glowing eyes'],
		['character', 'an elderly wizard in a blue robe with a crooked wooden staff'],
		['character', 'a female astronaut in a white spacesuit, helmet under her arm'],
		['character', 'a chibi samurai girl with a red scarf'],
		['character', 'a muscular blacksmith in a leather apron'],
		['character', 'a low poly pirate captain with a tricorn hat and a peg leg'],
		['character', 'a cyberpunk street racer in a neon jacket'],
		['prop', 'a treasure chest with iron bands and a brass lock'],
		['prop', 'a vintage brass pocket watch, open, showing the dial'],
		['prop', 'a red fire hydrant'],
		['prop', 'a wooden barrel with metal hoops'],
		['prop', 'a sci-fi plasma rifle with glowing blue coils'],
		['prop', 'a ceramic teapot painted with blue flowers'],
		['prop', 'a stack of three old leather-bound books'],
		['prop', 'an antique brass floor lamp with a cream fabric shade'],
		['creature', 'a small green dragon with folded wings'],
		['creature', 'a red fox sitting upright'],
		['creature', 'a fluffy white owl perched on a branch'],
		['creature', 'a giant armored beetle with an iridescent shell'],
		['creature', 'a friendly slime monster, translucent and blue'],
		['creature', 'a golden retriever puppy lying down'],
		['creature', 'a stone golem covered in moss'],
		['vehicle', 'a vintage 1960s cafe racer motorcycle'],
		['vehicle', 'a matte black electric pickup truck, three-quarter view'],
		['vehicle', 'a cartoon steam locomotive in bright red and gold'],
		['vehicle', 'a small propeller seaplane with yellow floats'],
		['vehicle', 'a futuristic hover bike'],
		['vehicle', 'a wooden rowboat with two oars'],
		['vehicle', 'a lunar rover with six mesh wheels'],
	].map(([category, prompt], i) => Object.freeze({ id: `ie${String(i + 1).padStart(2, '0')}`, category, prompt, seed: benchSeed(i) })),
);

/** The fixed seed of prompt `i`: spread across uint32, reproducible forever. */
export function benchSeed(i) {
	return (1_000_003 + i * 2_654_435_761) % 4_294_967_296;
}

/** Nearest-rank percentile of finite numbers; null for none. */
export function percentile(values, p) {
	const xs = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (!xs.length) return null;
	const rank = Math.ceil((p / 100) * xs.length);
	return xs[Math.min(xs.length, Math.max(1, rank)) - 1];
}

export function latencySummary(values) {
	const xs = values.filter(Number.isFinite);
	if (!xs.length) return { n: 0, p50: null, p95: null, max: null, mean: null };
	return {
		n: xs.length,
		p50: percentile(xs, 50),
		p95: percentile(xs, 95),
		max: Math.max(...xs),
		mean: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length),
	};
}

/**
 * One image's verdict from the two checks the Forge ladder itself uses: the
 * blank-frame check (isBlankFrame) and the reference-image judge
 * (validateForgeImage). The judge fails open, so a skipped verdict is
 * recorded as unjudged, never counted as usable.
 */
export function verdict({ error = null, blank = false, judge = null } = {}) {
	if (error) return { outcome: 'failed', issue: String(error).slice(0, 160) };
	if (blank) return { outcome: 'blank', issue: 'blank frame' };
	if (!judge || judge.skipped) return { outcome: 'unjudged', issue: judge?.skipped ? `judge ${judge.skipped}` : 'judge not run' };
	if (judge.ok) return { outcome: 'usable', subject: judge.subject ?? null };
	return { outcome: 'rejected', issue: judge.issue || 'rejected', subject: judge.subject ?? null };
}

/**
 * Quality over a set of verdicts. `score` is usable over judged images
 * (usable + rejected + blank); failed requests count against `success`, not
 * against the judge.
 */
export function qualitySummary(verdicts) {
	const count = (o) => verdicts.filter((v) => v.outcome === o).length;
	const usable = count('usable');
	const rejected = count('rejected');
	const blank = count('blank');
	const unjudged = count('unjudged');
	const failed = count('failed');
	const judged = usable + rejected + blank;
	const total = verdicts.length;
	return {
		total,
		images: total - failed,
		usable,
		rejected,
		blank,
		unjudged,
		failed,
		success_pct: total ? round1(((total - failed) / total) * 100) : null,
		score_pct: judged ? round1((usable / judged) * 100) : null,
	};
}

function round1(x) {
	return Math.round(x * 10) / 10;
}

const fmtMs = (v) => (Number.isFinite(v) ? `${(v / 1000).toFixed(2)} s` : 'n/a');
const fmtNum = (v, unit = '') => (Number.isFinite(v) ? `${v}${unit}` : 'n/a');

/** The tables the eval doc quotes, from one run's JSON. */
export function renderResultsMarkdown(run) {
	const lines = [];
	lines.push(`# Image engine bench results, ${run.date}`, '');
	lines.push(`Service \`${run.service}\` in \`${run.region}\`, ${run.prompts} prompts with fixed seeds (scripts/lib/image-engine-bench.mjs).`, '');
	lines.push('## Per candidate, on the L4', '');
	lines.push('| model | cold round trip p50 / max | instance load p50 | warm gen p50 / p95 | warm round trip p50 | VRAM peak | success | judge score (usable / judged) | same seed, same PNG |');
	lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
	for (const c of run.candidates) {
		const q = c.quality;
		lines.push(
			`| \`${c.model}\` | ${fmtMs(c.cold.round_trip.p50)} / ${fmtMs(c.cold.round_trip.max)} | ${fmtMs(c.cold.load.p50)} | ` +
				`${fmtMs(c.warm.gen.p50)} / ${fmtMs(c.warm.gen.p95)} | ${fmtMs(c.warm.round_trip.p50)} | ${fmtNum(c.warm.vram_peak_mb, ' MiB')} | ` +
				`${fmtNum(q.success_pct, '%')} | ${fmtNum(q.score_pct, '%')} (${q.usable} / ${q.usable + q.rejected + q.blank}) | ` +
				`${c.determinism.identical} of ${c.determinism.checked} |`,
		);
	}
	if (run.keyless) {
		const q = run.keyless.quality;
		lines.push('', '## Side by side with the keyless rung, same prompts and seeds', '');
		lines.push('| lane | round trip p50 / p95 | success | judge score (usable / judged) | blank | unjudged |');
		lines.push('| --- | --- | --- | --- | --- | --- |');
		lines.push(
			`| keyless (\`${run.keyless.model}\`) | ${fmtMs(run.keyless.round_trip.p50)} / ${fmtMs(run.keyless.round_trip.p95)} | ` +
				`${fmtNum(q.success_pct, '%')} | ${fmtNum(q.score_pct, '%')} (${q.usable} / ${q.usable + q.rejected + q.blank}) | ${q.blank} | ${q.unjudged} |`,
		);
		for (const c of run.candidates) {
			const cq = c.quality;
			lines.push(
				`| engine (\`${c.model}\`) | ${fmtMs(c.warm.round_trip.p50)} / ${fmtMs(c.warm.round_trip.p95)} | ` +
					`${fmtNum(cq.success_pct, '%')} | ${fmtNum(cq.score_pct, '%')} (${cq.usable} / ${cq.usable + cq.rejected + cq.blank}) | ${cq.blank} | ${cq.unjudged} |`,
			);
		}
	}
	lines.push('', '## Per prompt', '');
	const header = ['prompt', ...run.candidates.map((c) => c.model), ...(run.keyless ? ['keyless'] : [])];
	lines.push(`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`);
	const cell = (s) => (s ? `${s.verdict.outcome}${Number.isFinite(s.gen_ms ?? s.round_trip_ms) ? `, ${fmtMs(s.gen_ms ?? s.round_trip_ms)}` : ''}` : 'n/a');
	for (const p of BENCH_PROMPTS.slice(0, run.prompts)) {
		const row = [`${p.id} ${p.category}: ${p.prompt}`];
		for (const c of run.candidates) row.push(cell(c.samples.find((s) => s.id === p.id)));
		if (run.keyless) row.push(cell(run.keyless.samples.find((s) => s.id === p.id)));
		lines.push(`| ${row.join(' | ')} |`);
	}
	return `${lines.join('\n')}\n`;
}
