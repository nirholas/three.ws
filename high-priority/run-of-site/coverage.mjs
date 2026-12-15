#!/usr/bin/env node
/**
 * Puts every page registered in data/pages.json into the film and says when it
 * is on screen, so "every page of three.ws" is a checked number, not a slogan.
 *
 *   node high-priority/run-of-site/coverage.mjs                 # summary per act
 *   node high-priority/run-of-site/coverage.mjs --act=foundry   # every page in one act
 *   node high-priority/run-of-site/coverage.mjs --csv           # out/coverage.csv, one row per page
 *
 * Each page is either a shot (listed in film.json with its frame count) or a
 * tile on that act's walls. Exits 1 when a shot names a page that is not
 * registered, when an act's shots do not fit its frames, or when its walls
 * would need more tiles on screen at once than film.json allows.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const film = JSON.parse(readFileSync(path.join(HERE, 'film.json'), 'utf8'));
const registry = JSON.parse(readFileSync(path.join(HERE, '../../data/pages.json'), 'utf8'));
const args = Object.fromEntries(
	process.argv.slice(2).map((a) => {
		const m = /^--([a-z]+)(?:=(.*))?$/.exec(a);
		if (!m) throw new Error(`Unexpected argument "${a}".`);
		return [m[1], m[2] ?? true];
	}),
);

const framesPerBar = film.framesPerBeat * film.beatsPerBar;
const errors = [];
if ((film.fps * 60) / film.bpm !== film.framesPerBeat) {
	errors.push(`${film.bpm} bpm at ${film.fps} fps is not ${film.framesPerBeat} frames per beat`);
}

let cursor = 0;
const acts = film.acts.map((act) => {
	const frames = act.bars * framesPerBar;
	const start = cursor;
	cursor += frames;
	return { ...act, frames, start, pages: [] };
});
const byId = new Map(acts.map((a) => [a.id, a]));
const shotAct = new Map(acts.flatMap((a) => Object.keys(a.shots).map((p) => [p, a.id])));
const rules = film.rules.map((r) => ({ act: r.act, re: new RegExp(r.match) }));

const seen = new Set();
for (const section of registry.sections) {
	for (const page of section.pages) {
		if (seen.has(page.path)) errors.push(`${page.path} is registered twice`);
		seen.add(page.path);
		const id =
			shotAct.get(page.path) ??
			rules.find((r) => r.re.test(page.path))?.act ??
			film.sectionDefaults[section.id];
		if (!byId.has(id)) errors.push(`${page.path} (section ${section.id}) has no act`);
		else byId.get(id).pages.push({ path: page.path, title: page.title });
	}
}
for (const p of shotAct.keys()) if (!seen.has(p)) errors.push(`shot ${p} is not in data/pages.json`);

const rows = [];
for (const act of acts) {
	let at = act.start;
	for (const [p, frames] of Object.entries(act.shots)) {
		const page = act.pages.find((x) => x.path === p);
		if (page) rows.push({ act: act.id, kind: 'shot', ...page, from: at, to: at + frames });
		at += frames;
	}
	if (at > act.start + act.frames) {
		errors.push(`${act.id}: shots need ${at - act.start} frames, the act has ${act.frames}`);
	}
	const tiles = act.pages.filter((x) => !(x.path in act.shots));
	const { minVisibleFrames, maxVisibleFrames, maxOnScreen } = film.wall;
	const roomy = Math.floor((maxOnScreen * act.frames) / (tiles.length - 1 + maxOnScreen));
	const window = Math.max(minVisibleFrames, Math.min(maxVisibleFrames, roomy));
	const step = tiles.length > 1 ? (act.frames - window) / (tiles.length - 1) : 0;
	const load = new Map();
	tiles.forEach((page, i) => {
		const from = act.start + Math.floor(i * step);
		for (let f = from; f < from + window; f++) load.set(f, (load.get(f) ?? 0) + 1);
		rows.push({ act: act.id, kind: 'tile', ...page, from, to: from + window });
	});
	act.tiles = tiles.length;
	act.visible = window;
	act.onScreen = Math.max(0, ...load.values());
	if (act.onScreen > maxOnScreen) {
		errors.push(`${act.id}: ${act.onScreen} tiles on screen at once, the limit is ${maxOnScreen}`);
	}
}
if (rows.length !== seen.size) errors.push(`${seen.size} pages registered, ${rows.length} scheduled`);

const time = (f) => `${(f / film.fps).toFixed(2)}s`;
if (args.act) {
	const act = byId.get(args.act);
	if (!act) throw new Error(`No act "${args.act}". Acts: ${[...byId.keys()].join(', ')}`);
	for (const r of rows.filter((x) => x.act === act.id)) {
		console.log(`${r.kind}  ${time(r.from).padStart(7)} to ${time(r.to).padStart(7)}  ${r.path}  ${r.title}`);
	}
} else {
	for (const a of acts) {
		console.log(
			`${a.id.padEnd(9)} ${time(a.start).padStart(7)} to ${time(a.start + a.frames).padStart(7)}  ` +
				`${String(Object.keys(a.shots).length).padStart(2)} shots  ${String(a.tiles).padStart(3)} tiles  ` +
				`${String(a.onScreen).padStart(2)} at once, ${a.tiles ? a.visible : 0} frames each  "${a.title}"`,
		);
	}
	const shots = rows.filter((r) => r.kind === 'shot').length;
	console.log(`\n${rows.length} pages: ${shots} shots, ${rows.length - shots} tiles, ${cursor} frames, ${time(cursor)}`);
}
if (args.csv) {
	const cell = (v) => `"${String(v).replaceAll('"', '""')}"`;
	const head = ['act', 'kind', 'path', 'title', 'from', 'to'];
	mkdirSync(path.join(HERE, 'out'), { recursive: true });
	const file = path.join(HERE, 'out/coverage.csv');
	writeFileSync(file, [head, ...rows.map((r) => head.map((k) => r[k]))].map((r) => r.map(cell).join(',')).join('\n') + '\n');
	console.log(`wrote ${path.relative(process.cwd(), file)}`);
}
if (errors.length) {
	console.error(errors.map((e) => `error: ${e}`).join('\n'));
	process.exit(1);
}
