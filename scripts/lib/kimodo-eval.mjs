// Pure helpers for scripts/nvidia-kimodo-eval.mjs: the fixed 40-prompt set,
// the blind prompt-match judge's question and reply parser, the per-group
// summary and the markdown tables the eval doc quotes. No I/O here, so every
// rule the comparison relies on is unit-tested (tests/nvidia-kimodo-eval.test.js).

import { latencySummary } from './a2f-parity.mjs';

// Work order 872 task 6: "walks, gestures, dances, sports, idles, sit and stand
// transitions, taken from real motion prompt shapes". Every id is a prompt in
// data/motion-prompts.json, the set the animation library is generated from,
// so the current engine's side can also be read from clips it already made.
export const COMPARISON_GROUPS = Object.freeze({
	walks: ['walk-forward-relaxed', 'walk-confident', 'walk-tired', 'walk-sneak', 'walk-backward', 'jog-steady', 'run-sprint', 'walk-limp'],
	gestures: ['wave-hello', 'nod-yes', 'shrug', 'applaud', 'bow-formal', 'point-forward', 'cheer-fists', 'interaction-handshake'],
	dances: ['dance-hip-hop', 'dance-two-step', 'dance-robot', 'dance-salsa', 'dance-celebration-spin', 'dance-arms-up'],
	sports: ['sport-basketball-shot', 'sport-soccer-kick', 'sport-golf-swing', 'sport-tennis-serve', 'sport-jumping-jacks', 'sport-lunge'],
	idles: ['idle-breathing', 'idle-shift-weight', 'idle-arms-crossed', 'idle-look-around', 'idle-impatient', 'idle-combat-ready'],
	sit_stand: ['idle-sit-ground', 'idle-stand-up', 'idle-crouch-down', 'sport-squat', 'interaction-pickup-ground', 'sport-toe-touch'],
});

// Kimodo honors seeds; prompt i of the set is always sampled with SEED_BASE + i.
export const SEED_BASE = 872000;
export const KIMODO_MAX_SECONDS = 10;

/**
 * The comparison set, in group order, from the motion prompt library.
 * @param {{ prompts: Array<{ id: string, prompt: string, category: string, duration_seconds: number }> }} library
 */
export function buildPromptSet(library) {
	const byId = new Map(library.prompts.map((p) => [p.id, p]));
	const out = [];
	for (const [group, ids] of Object.entries(COMPARISON_GROUPS)) {
		for (const id of ids) {
			const p = byId.get(id);
			if (!p) throw new Error(`comparison prompt "${id}" is not in data/motion-prompts.json`);
			if (!(p.duration_seconds > 0 && p.duration_seconds <= KIMODO_MAX_SECONDS)) {
				throw new Error(`comparison prompt "${id}" asks for ${p.duration_seconds} s; Kimodo serves at most ${KIMODO_MAX_SECONDS} s`);
			}
			out.push({ id, group, category: p.category, prompt: p.prompt, duration_seconds: p.duration_seconds, seed: SEED_BASE + out.length });
		}
	}
	return out;
}

/**
 * The clip name both motion workers give a prompt (`_safe_name` in
 * workers/model-text2motion/main.py and workers/model-kimodo/main.py).
 */
export function workerClipName(prompt) {
	const slug = String(prompt)
		.toLowerCase()
		.replace(/[^a-z0-9]/g, '-')
		.replace(/^-+|-+$/g, '');
	return (slug.slice(0, 40) || 'generated').replace(/-+$/, '');
}

/**
 * The current engine's first take of a prompt among clips it already made.
 * The current engine takes no seed, so its earliest clip of a prompt is the
 * one a single request returned; later takes are seeding re-rolls.
 * @param {Array<{ name: string, url: string, created: string }>} objects
 */
export function firstTake(objects, prompt) {
	const want = workerClipName(prompt);
	const hits = objects.filter((o) => o.name === want);
	if (!hits.length) return null;
	return hits.reduce((a, b) => (Date.parse(b.created) < Date.parse(a.created) ? b : a));
}

// The judge sees one filmstrip and one description, never the engine.
export const JUDGE_SYSTEM =
	'You grade 3D character animations. You are shown a filmstrip of one animation on a neutral avatar: ' +
	'each row is one camera (top row from the front, bottom row from the side), time runs left to right, ' +
	'the grid is the floor and the faint red line is true vertical. Grade only what the frames show.';

export function judgeQuestion(prompt) {
	return (
		`The animation was requested with this description: "${prompt}"\n\n` +
		'Reply with JSON only, no prose: {"match": <1-5>, "natural": <1-5>, "reason": "<one sentence>"}\n' +
		'match: 5 = the frames clearly show the described action, 3 = partly (right kind of motion, wrong details), ' +
		'1 = a different action or no visible motion.\n' +
		'natural: 5 = plausible human motion, balanced, feet planted on the floor, 1 = broken (limbs folding wrongly, ' +
		'floating, sinking into the floor, sliding feet).'
	);
}

function grade(v, name) {
	const n = Number(v);
	if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error(`judge ${name} grade ${JSON.stringify(v)} is not an integer 1-5`);
	return n;
}

/** Parse the judge's reply; throws on anything that is not a valid grade. */
export function parseJudgeReply(text) {
	const s = String(text || '');
	const start = s.indexOf('{');
	const end = s.lastIndexOf('}');
	if (start < 0 || end <= start) throw new Error('judge reply has no JSON object');
	const j = JSON.parse(s.slice(start, end + 1));
	return { match: grade(j.match, 'match'), natural: grade(j.natural, 'natural'), reason: String(j.reason || '').slice(0, 300) };
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Per-group and overall summary of one engine's records.
 * A record: { group, error?, wallMs?, gate?: { pass, metrics? }, judge?: { match, natural } }.
 */
export function summarize(records) {
	const groups = [...new Set(records.map((r) => r.group))];
	const one = (rs) => {
		const produced = rs.filter((r) => !r.error && r.gate);
		const judged = produced.filter((r) => r.judge);
		const metric = (k) => mean(produced.map((r) => r.gate.metrics?.[k]).filter((v) => Number.isFinite(v)));
		return {
			n: rs.length,
			produced: produced.length,
			gatePass: produced.filter((r) => r.gate.pass).length,
			// A request succeeds when it returned a clip the gate lets through:
			// that is the clip a user would be served.
			successRate: rs.length ? produced.filter((r) => r.gate.pass).length / rs.length : null,
			wall: latencySummary(rs.map((r) => r.wallMs).filter((v) => Number.isFinite(v))),
			footSlideMetres: metric('footSlideMetres'),
			slidePerStride: metric('slidePerStride'),
			groundPenetrationMetres: metric('groundPenetrationMetres'),
			judged: judged.length,
			match: mean(judged.map((r) => r.judge.match)),
			natural: mean(judged.map((r) => r.judge.natural)),
		};
	};
	return { groups: Object.fromEntries(groups.map((g) => [g, one(records.filter((r) => r.group === g))])), all: one(records) };
}

const fmt = (v, d) => (v === null || v === undefined || Number.isNaN(v) ? 'n/a' : Number(v).toFixed(d));
const pct = (v) => (v === null || v === undefined ? 'n/a' : `${Math.round(v * 100)}%`);

/** The comparison table: one row per group per engine, then the totals. */
export function comparisonTable(byEngine) {
	const lines = [
		'| Group | Engine | Clips | Served (gate pass) | Latency p50 s | Foot slide m | Slide per stride | Prompt match (1-5) | Natural (1-5) |',
		'|---|---|---|---|---|---|---|---|---|',
	];
	const engines = Object.keys(byEngine);
	const groups = [...new Set(engines.flatMap((e) => Object.keys(byEngine[e].groups)))];
	const row = (label, engine, s) =>
		`| ${label} | ${engine} | ${s.produced}/${s.n} | ${s.gatePass} (${pct(s.successRate)}) | ${s.wall.p50 === null ? 'n/a' : fmt(s.wall.p50 / 1000, 1)} | ${fmt(s.footSlideMetres, 3)} | ${fmt(s.slidePerStride, 3)} | ${fmt(s.match, 2)} | ${fmt(s.natural, 2)} |`;
	for (const g of groups) for (const e of engines) if (byEngine[e].groups[g]) lines.push(row(g.replace('_', ' and '), e, byEngine[e].groups[g]));
	for (const e of engines) lines.push(row('**all**', e, byEngine[e].all));
	return lines.join('\n');
}

/** Replace the text between `<!-- name:start -->` and `<!-- name:end -->`. */
export function replaceBetweenMarkers(doc, name, content) {
	const open = `<!-- ${name}:start -->`;
	const close = `<!-- ${name}:end -->`;
	const a = doc.indexOf(open);
	const b = doc.indexOf(close);
	if (a < 0 || b < a) throw new Error(`markers ${open} ... ${close} not found`);
	return `${doc.slice(0, a + open.length)}\n${content.trim()}\n${doc.slice(b)}`;
}
