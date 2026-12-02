// /twin/new: office files to factory twin.
//
// A plan (PPTX, PDF or image) and a machine list (XLSX or CSV) are read in the
// browser. Plan pictures go through the same tracing worker as /floor-plan-to-3d,
// the sheet through the column mapper, and every row is placed on the plan
// (src/twin/). Then: re-import with a change list, optimise the layout,
// simulate a shift, export OpenUSD or GLB. Nothing leaves the browser except
// the optional OR-Tools solve (/api/twin-factory) and the catalog lookup.

import { zipSync, strToU8 } from 'fflate';
import { classifyFile, extractPptxImages, renderPdfPages, planScore, KINDS, MAX_FILE_BYTES } from './twin/office.js';
import { readSheets } from './twin/sheet.js';
import { FIELDS, guessMapping, guessUnits, normalizeRows, rememberMapping, recallMapping } from './twin/mapper.js';
import { planFromVectorized, buildLayout, buildLayoutWithoutPlan } from './twin/pipeline.js';
import { diffItems, describeChange, applyChanges } from './twin/diff.js';
import { optimizeLayout, travelCost, findDepot } from './twin/optimize.js';
import { simulateShift, stationsFromItems, heatAt } from './twin/simulate.js';
import { exportFactoryUsd, SIM_TIME_CODES_PER_SECOND } from './twin/usd.js';
import { effectiveScale } from './floorplan/plan.js';
import { strictMatch } from './twin/catalog-match.js';

const $ = (id) => document.getElementById(id);
const RASTER_MAX = 1600;
const RASTER_MIN = 1000;
const SAMPLES = ['/twin-samples/machine-shop-plan.pptx', '/twin-samples/machine-shop.xlsx'];

const state = {
	files: [], // { id, name, kind, state: 'working'|'ok'|'error', note }
	plan: null, // { vec, name, file, plan, hallWidthM }
	sheet: null, // { file, sheets, idx, headers, rows, mapping, confidence, units, remembered }
	items: null, // accepted items
	firstLoad: true,
	changes: [],
	accepted: new Set(),
	layout: null,
	opt: null, // optimizeLayout result
	option: 'current',
	selected: null,
	sim: null,
	simIndex: 0,
	view: '2d',
	tab: 'machine',
	match: new Map(), // item id -> { status: 'matched'|'pending'|'own', title, url }
	token: 0,
};
let seq = 0;

/* ---------- small helpers ---------- */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n, d = 1) => (Number.isFinite(n) ? n.toLocaleString('en', { maximumFractionDigits: d }) : '-');
const clock = (s) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
const active = () => (state.option === 'optimized' && state.opt?.layout ? state.opt.layout : state.layout);

function setStatus(text, kind = '') {
	const el = $('tw-status');
	el.textContent = text;
	el.dataset.kind = kind;
}

function download(name, data, type) {
	const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
	const a = Object.assign(document.createElement('a'), { href: url, download: name });
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function working(title, note = '') {
	$('tw-working').hidden = false;
	$('tw-working-title').textContent = title;
	$('tw-working-note').textContent = note;
}
const idle = () => ($('tw-working').hidden = true);

/* ---------- plan pictures ---------- */

function toWorkingCanvas(source, w, h) {
	const side = Math.max(w, h);
	const k = side > RASTER_MAX ? RASTER_MAX / side : side < RASTER_MIN ? RASTER_MIN / side : 1;
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(16, Math.round(w * k));
	canvas.height = Math.max(16, Math.round(h * k));
	const g = canvas.getContext('2d', { willReadFrequently: true });
	g.fillStyle = '#fff';
	g.fillRect(0, 0, canvas.width, canvas.height);
	g.imageSmoothingQuality = 'high';
	g.drawImage(source, 0, 0, canvas.width, canvas.height);
	return canvas;
}

async function rasterize(blob) {
	const url = URL.createObjectURL(blob);
	try {
		const img = new Image();
		img.src = url;
		try {
			await img.decode();
		} catch {
			throw new Error('That picture could not be opened. Use a PNG, JPEG, WebP or SVG.');
		}
		return toWorkingCanvas(img, img.naturalWidth || 1400, img.naturalHeight || 1000);
	} finally {
		URL.revokeObjectURL(url);
	}
}

let worker = null;
let workerSeq = 0;
const waiting = new Map();

/** The shared tracing worker of /floor-plan-to-3d. */
function vectorize(canvas) {
	const { width, height } = canvas;
	const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height);
	if (!worker) {
		worker = new Worker(new URL('./floorplan/vectorize-worker.js', import.meta.url), { type: 'module' });
		worker.onmessage = (event) => {
			const { id, ok, result, error } = event.data || {};
			const wait = waiting.get(id);
			if (!wait) return;
			waiting.delete(id);
			if (ok) wait.resolve(result);
			else wait.reject(new Error(error || 'The tracing stopped.'));
		};
		worker.onerror = (event) => {
			event.preventDefault?.();
			for (const wait of waiting.values()) wait.reject(new Error(event.message || 'The tracing worker stopped.'));
			waiting.clear();
			worker.terminate();
			worker = null;
		};
	}
	return new Promise((resolve, reject) => {
		const id = ++workerSeq;
		waiting.set(id, { resolve, reject });
		worker.postMessage({ id, buffer: data.data.buffer, width, height }, [data.data.buffer]);
	});
}

/** Trace every candidate picture of one file and keep the most plan-like. */
async function readPlanFile(file, kind, buffer) {
	let canvases = [];
	let origin = '';
	if (kind === KINDS.image) canvases = [await rasterize(new Blob([buffer], { type: file.type || 'image/png' }))];
	else if (kind === KINDS.pptx) {
		const { images, skipped, slides } = extractPptxImages(buffer);
		if (!images.length) throw new Error(`No pictures found on the ${slides} slide${slides === 1 ? '' : 's'}. Put the plan on a slide as a picture, or export the slide as a PDF.${skipped ? ` ${skipped} vector picture${skipped === 1 ? ' was' : 's were'} skipped (EMF or WMF).` : ''}`);
		for (const img of images.slice(0, 6)) {
			try {
				canvases.push({ canvas: await rasterize(new Blob([img.bytes], { type: img.mime })), label: `slide ${img.slide || '?'}` });
			} catch {
				/* a picture the browser cannot decode is not the plan */
			}
		}
		canvases = canvases.map((c) => ({ ...c }));
	} else {
		const { pages } = await renderPdfPages(buffer, { maxPages: 6, scale: 2 });
		canvases = pages.map((p) => ({ canvas: toWorkingCanvas(p.canvas, p.canvas.width, p.canvas.height), label: `page ${p.page}` }));
	}
	const entries = canvases.map((c) => (c.canvas ? c : { canvas: c, label: '' }));
	if (!entries.length) throw new Error('Nothing in that file could be read as a picture.');
	let best = null;
	for (const e of entries) {
		const vec = await vectorize(e.canvas);
		const score = planScore(vec);
		if (!best || score > best.score) best = { vec, score, label: e.label };
	}
	if (!best || best.vec.walls.length < 3) throw new Error('No walls could be traced in that file. Use a drawing with dark walls on a light background.');
	origin = best.label;
	return { vec: best.vec, origin };
}

/* ---------- sheet ---------- */

function pickSheet(sheets) {
	let best = 0;
	let bestScore = -1;
	sheets.forEach((s, i) => {
		const { mapping } = guessMapping(s.headers, s.rows);
		const score = (mapping.name != null || mapping.id != null ? 1000 : 0) + s.rows.length;
		if (score > bestScore) {
			best = i;
			bestScore = score;
		}
	});
	return best;
}

function setSheetColumns(sheet) {
	const s = sheet.sheets[sheet.idx];
	sheet.headers = s.headers;
	sheet.rows = s.rows;
	const recalled = recallMapping(window.localStorage, s.headers);
	if (recalled) {
		sheet.mapping = recalled.mapping;
		sheet.units = recalled.units;
		sheet.confidence = {};
		sheet.remembered = true;
	} else {
		const g = guessMapping(s.headers, s.rows);
		sheet.mapping = g.mapping;
		sheet.confidence = g.confidence;
		sheet.units = guessUnits(s.headers, g.mapping, s.rows);
		sheet.remembered = false;
	}
}

function normalizeCurrent() {
	const sh = state.sheet;
	return normalizeRows(sh.headers, sh.rows, sh.mapping, sh.units, { file: sh.file, sheet: sh.sheets[sh.idx].name });
}

/* ---------- layout ---------- */

function rebuildLayout({ keepOpt = false } = {}) {
	const prev = state.layout;
	const items = state.items || [];
	state.layout = state.plan ? buildLayout(state.plan.plan, items) : buildLayoutWithoutPlan(items);
	if (!keepOpt) {
		state.opt = null;
		state.option = 'current';
	}
	state.sim = null;
	state.simIndex = 0;
	return prev;
}

function movedCount(prev, next) {
	if (!prev) return 0;
	const at = new Map(prev.machines.map((m) => [m.uid, m]));
	let n = 0;
	for (const m of next.machines) {
		const b = at.get(m.uid);
		if (!b || Math.abs(b.x - m.x) > 1e-3 || Math.abs(b.z - m.z) > 1e-3) n++;
	}
	for (const b of prev.machines) if (!next.machines.some((m) => m.uid === b.uid)) n++;
	return n;
}

/* ---------- ingest ---------- */

async function ingest(fileList) {
	const picked = [...fileList];
	if (!picked.length) return;
	const token = ++state.token;
	working('Reading your files', picked.map((f) => f.name).join(', '));
	setStatus('');
	const plans = [];
	const sheets = [];
	for (const file of picked) {
		const kind = classifyFile(file.name, file.type);
		const entry = { id: ++seq, name: file.name, kind, state: 'working', note: '' };
		// A newer file of the same role replaces the older chip.
		if (kind === KINDS.sheet) state.files = state.files.filter((f) => f.kind !== KINDS.sheet);
		else if (kind !== KINDS.unknown) state.files = state.files.filter((f) => f.kind === KINDS.sheet || f.kind === KINDS.unknown);
		state.files.push(entry);
		if (kind === KINDS.unknown) {
			Object.assign(entry, { state: 'error', note: 'Unsupported file type. Use PPTX, PDF, PNG, JPEG, SVG, XLSX or CSV.' });
			continue;
		}
		if (file.size > MAX_FILE_BYTES) {
			Object.assign(entry, { state: 'error', note: 'Over 40 MB.' });
			continue;
		}
		if (kind === KINDS.sheet) sheets.push({ file, entry });
		else plans.push({ file, entry, kind });
	}
	renderFiles();
	const errors = [];
	for (const p of plans) {
		try {
			$('tw-working-note').textContent = `Tracing ${p.file.name}`;
			const read = await readPlanFile(p.file, p.kind, await p.file.arrayBuffer());
			if (token !== state.token) return;
			state.plan = { vec: read.vec, name: p.file.name.replace(/\.[^.]+$/, ''), file: p.file.name, hallWidthM: 0, origin: read.origin };
			state.plan.plan = planFromVectorized(read.vec, { name: state.plan.name });
			Object.assign(p.entry, { state: 'ok', note: read.origin ? `traced from ${read.origin}` : 'traced' });
		} catch (err) {
			Object.assign(p.entry, { state: 'error', note: err.message });
			errors.push(`${p.file.name}: ${err.message}`);
		}
	}
	let incoming = null;
	for (const s of sheets) {
		try {
			$('tw-working-note').textContent = `Reading ${s.file.name}`;
			const read = await readSheets(await s.file.arrayBuffer(), s.file.name);
			if (token !== state.token) return;
			if (!read.length) throw new Error('No rows found. The first row must hold the column names.');
			incoming = { file: s.file.name, sheets: read, idx: pickSheet(read) };
			setSheetColumns(incoming);
			Object.assign(s.entry, { state: 'ok', note: `${read[incoming.idx].rows.length} rows` });
		} catch (err) {
			Object.assign(s.entry, { state: 'error', note: err.message });
			errors.push(`${s.file.name}: ${err.message}`);
		}
	}
	idle();
	if (incoming) await applyIncomingSheet(incoming);
	else if (plans.length && state.plan) {
		const prev = rebuildLayout();
		if (state.items) setStatus(`Plan replaced. ${movedCount(prev, state.layout)} machines changed position.`, 'success');
	}
	if (errors.length) setStatus(errors.join(' '), 'error');
	if (!state.items && state.plan) setStatus(`${state.plan.file} traced: ${state.plan.plan.walls.length} walls. Add the machine list (XLSX or CSV) to place machines.`, '');
	render();
}

async function applyIncomingSheet(incoming) {
	const hadItems = !!state.items;
	state.sheet = incoming;
	const { items, issues } = normalizeCurrent();
	state.issues = issues;
	if (!hadItems || state.firstLoad) {
		state.items = items;
		state.firstLoad = false;
		const prev = rebuildLayout();
		state.firstLoad = false;
		state.reimport = false;
		setStatus(`${state.layout.machines.length} machines placed${state.plan ? ` on ${state.plan.file}` : ' in a drawn hall'}.${issues.length ? ` ${issues.length} rows need a look (see Columns).` : ''}`, 'success');
		state.tab = 'machine';
		void prev;
		return;
	}
	state.reimport = true;
	recomputeChanges();
	state.tab = 'changes';
	setStatus(state.changes.length ? `${state.changes.length} change${state.changes.length === 1 ? '' : 's'} found in ${incoming.file}. Accept or skip each one.` : `${incoming.file} matches the twin: nothing changed.`, state.changes.length ? '' : 'success');
}

function recomputeChanges() {
	const { items, issues } = normalizeCurrent();
	state.issues = issues;
	state.incomingItems = items;
	state.changes = diffItems(state.items, items);
	state.accepted = new Set(state.changes.map((c) => c.key));
}

function applyAccepted() {
	const n = state.accepted.size;
	state.items = applyChanges(state.items, state.changes, state.accepted);
	const prev = rebuildLayout();
	const moved = movedCount(prev, state.layout);
	state.changes = [];
	state.accepted = new Set();
	state.reimport = false;
	state.tab = 'machine';
	setStatus(`Applied ${n} change${n === 1 ? '' : 's'}. ${moved} machine${moved === 1 ? '' : 's'} moved.`, 'success');
	flashMoved(prev, state.layout);
	render();
}

let flash = new Set();
function flashMoved(prev, next) {
	const at = new Map(prev.machines.map((m) => [m.uid, m]));
	flash = new Set(next.machines.filter((m) => {
		const b = at.get(m.uid);
		return !b || Math.abs(b.x - m.x) > 1e-3 || Math.abs(b.z - m.z) > 1e-3;
	}).map((m) => m.uid));
	setTimeout(() => {
		flash = new Set();
		draw();
	}, 3500);
}

/* ---------- files bar ---------- */

function renderFiles() {
	$('tw-files').innerHTML = state.files
		.map((f) => `<span class="tw-file" data-state="${f.state}" title="${esc(f.note)}"><b>${esc(f.kind)}</b> ${esc(f.name)}${f.note ? ` <small>${esc(f.note.length > 48 ? `${f.note.slice(0, 46)}...` : f.note)}</small>` : ''}<button type="button" data-remove="${f.id}" aria-label="Remove ${esc(f.name)}">&times;</button></span>`)
		.join('');
}

$('tw-files').addEventListener('click', (e) => {
	const id = Number(e.target.closest('[data-remove]')?.dataset.remove);
	if (!id) return;
	const f = state.files.find((x) => x.id === id);
	state.files = state.files.filter((x) => x.id !== id);
	if (f?.kind === KINDS.sheet) {
		state.sheet = null;
		state.items = null;
		state.layout = null;
		state.changes = [];
		state.firstLoad = true;
	} else if (f) {
		state.plan = null;
		if (state.items) rebuildLayout();
		else state.layout = null;
	}
	render();
});

/* ---------- plan scale and column mapper panels ---------- */

function renderPlanCard() {
	const card = $('tw-plan-card');
	card.hidden = !state.plan;
	if (!state.plan) return;
	const p = state.plan.plan;
	const src = { calibrated: 'from the width you gave', door: 'guessed from door widths', wall: 'guessed from wall thickness', default: 'a default guess', dimension: 'from a written dimension' }[p.scaleSource] || `guessed (${p.scaleSource || 'unknown'})`;
	const g = state.layout?.geom;
	$('tw-scale-note').textContent = `Scale ${fmt(effectiveScale(p), 1)} px per metre, ${src}.${g ? ` Hall about ${fmt(g.widthM)} x ${fmt(g.depthM)} m.` : ''} A drawing has no measuring stick, so enter one real width to be exact.`;
	if (state.plan.hallWidthM) $('tw-hall').value = state.plan.hallWidthM;
}

function renderMapper() {
	const card = $('tw-map-card');
	const sh = state.sheet;
	card.hidden = !sh;
	if (!sh) return;
	const wrap = $('tw-sheet-pick-wrap');
	wrap.hidden = sh.sheets.length < 2;
	$('tw-sheet-pick').innerHTML = sh.sheets.map((s, i) => `<option value="${i}"${i === sh.idx ? ' selected' : ''}>${esc(s.name)} (${s.rows.length} rows)</option>`).join('');
	$('tw-map-note').textContent = sh.remembered ? 'Using the mapping you saved for this file shape. Change a column to update it.' : 'Columns were guessed from the headers and the values. Correct any that are wrong; the choice is remembered for files with these headers.';
	$('tw-map').innerHTML = FIELDS.map((f) => {
		const cur = sh.mapping[f.key];
		const opts = ['<option value="">(not in the file)</option>', ...sh.headers.map((h, i) => `<option value="${i}"${cur === i ? ' selected' : ''}>${esc(h)}</option>`)].join('');
		const tag = sh.confidence?.[f.key] ? `<span class="tw-guess">${sh.confidence[f.key] === 'header' ? 'guessed' : 'from values'}</span>` : '';
		return `<label for="tw-m-${f.key}">${esc(f.label)}${tag}<small>${esc(f.hint)}</small></label><select id="tw-m-${f.key}" data-field="${f.key}">${opts}</select>`;
	}).join('');
	$('tw-unit-dims').value = sh.units.dims;
	$('tw-unit-pos').value = sh.units.pos;
	const issues = state.issues || [];
	$('tw-issues').innerHTML = issues.slice(0, 40).map((i) => `<li>Row ${i.row}: ${esc(i.message)}</li>`).join('') + (issues.length > 40 ? `<li>${issues.length - 40} more.</li>` : '');
}

function mappingChanged() {
	const sh = state.sheet;
	rememberMapping(window.localStorage, sh.headers, sh.mapping, sh.units);
	sh.remembered = true;
	if (state.firstLoad || !state.items) {
		const { items, issues } = normalizeCurrent();
		state.items = items;
		state.issues = issues;
		const prev = rebuildLayout();
		void prev;
		setStatus(`${state.layout.machines.length} machines placed.`, 'success');
	} else recomputeChanges();
	render();
}

$('tw-map').addEventListener('change', (e) => {
	const key = e.target.dataset.field;
	if (!key) return;
	state.sheet.mapping[key] = e.target.value === '' ? null : Number(e.target.value);
	mappingChanged();
});
for (const id of ['tw-unit-dims', 'tw-unit-pos']) {
	$(id).addEventListener('change', (e) => {
		state.sheet.units[id === 'tw-unit-dims' ? 'dims' : 'pos'] = e.target.value;
		mappingChanged();
	});
}
$('tw-sheet-pick').addEventListener('change', (e) => {
	state.sheet.idx = Number(e.target.value);
	setSheetColumns(state.sheet);
	mappingChanged();
});
$('tw-hall-apply').addEventListener('click', () => {
	const m = Number($('tw-hall').value);
	if (!(m >= 1 && m <= 2000)) {
		setStatus('Enter the real width of the hall in metres, between 1 and 2000.', 'error');
		$('tw-hall').focus();
		return;
	}
	state.plan.hallWidthM = m;
	state.plan.plan = planFromVectorized(state.plan.vec, { name: state.plan.name, hallWidthM: m });
	rebuildLayout();
	setStatus(`Scale set from a hall width of ${fmt(m, 2)} m. Machines were placed again.`, 'success');
	render();
});
$('tw-hall').addEventListener('keydown', (e) => {
	if (e.key === 'Enter') $('tw-hall-apply').click();
});

/* ---------- catalog match (strict) ---------- */

let matching = false;
async function matchCatalog() {
	if (matching) return;
	matching = true;
	const todo = [...new Map(state.layout.machines.filter((m) => !state.match.has(m.id) && !m.rack).map((m) => [m.id, m])).values()].slice(0, 40);
	const token = state.token;
	let next = 0;
	async function run() {
		while (next < todo.length) {
			const m = todo[next++];
			let hit = null;
			try {
				const res = await fetch(`/api/catalog?kind=object&limit=8&q=${encodeURIComponent(m.name.replace(/\s+\d+$/, ''))}`, { headers: { accept: 'application/json' } });
				const body = res.ok ? await res.json() : null;
				if (body && !body.relaxed) hit = strictMatch(m.name, body.items || []);
			} catch {
				hit = null;
			}
			if (token !== state.token) return;
			state.match.set(m.id, hit ? { status: 'matched', title: hit.title, url: hit.url, catalogId: hit.id } : { status: 'pending' });
		}
	}
	await Promise.all([run(), run(), run()]);
	matching = false;
	if (token !== state.token) return;
	renderMachinePane();
	draw();
}

/* ---------- 2D canvas ---------- */

const canvas = $('tw-canvas');
const ctx = canvas.getContext('2d');
const cam = { s: 20, ox: 0, oy: 0, w: 0, h: 0, dpr: 1 };
let drag = null;

function sizeCanvas() {
	const wrap = $('tw-canvas-wrap');
	const dpr = Math.min(2, window.devicePixelRatio || 1);
	const w = wrap.clientWidth;
	const h = wrap.clientHeight;
	if (!w || !h) return false;
	if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
		canvas.width = Math.round(w * dpr);
		canvas.height = Math.round(h * dpr);
	}
	Object.assign(cam, { w, h, dpr });
	return true;
}

function bounds() {
	const l = state.layout;
	let minX = Infinity;
	let maxX = -Infinity;
	let minZ = Infinity;
	let maxZ = -Infinity;
	const add = (x, z) => {
		minX = Math.min(minX, x);
		maxX = Math.max(maxX, x);
		minZ = Math.min(minZ, z);
		maxZ = Math.max(maxZ, z);
	};
	for (const w of l.geom.walls) {
		add(w.x1, w.z1);
		add(w.x2, w.z2);
	}
	for (const m of l.machines) {
		add(m.x - m.w / 2, m.z - m.d / 2);
		add(m.x + m.w / 2, m.z + m.d / 2);
	}
	if (!Number.isFinite(minX)) return { minX: -6, maxX: 6, minZ: -4, maxZ: 4 };
	return { minX, maxX, minZ, maxZ };
}

function fit() {
	if (!state.layout || !sizeCanvas()) return;
	const b = bounds();
	const pad = 40;
	const s = Math.min((cam.w - pad * 2) / Math.max(1, b.maxX - b.minX), (cam.h - pad * 2) / Math.max(1, b.maxZ - b.minZ));
	cam.s = Math.max(2, s);
	cam.ox = cam.w / 2 - ((b.minX + b.maxX) / 2) * cam.s;
	cam.oy = cam.h / 2 - ((b.minZ + b.maxZ) / 2) * cam.s;
	draw();
}

const toScreen = (x, z) => [x * cam.s + cam.ox, z * cam.s + cam.oy];
const toWorld = (px, py) => [(px - cam.ox) / cam.s, (py - cam.oy) / cam.s];

function heatFor(m) {
	if (!state.sim) return null;
	return heatAt(state.sim, m.id, state.simIndex * state.sim.bucketSeconds);
}
const heatCss = (h) => (h.bottleneck ? 'hsl(2 80% 52%)' : `hsl(${Math.round(215 - 175 * Math.min(1, Math.max(0, h.busy)))} 65% 50%)`);

function draw() {
	if (state.view !== '2d' || !state.layout || !sizeCanvas()) return;
	const { dpr } = cam;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, cam.w, cam.h);
	const l = active();
	// rooms
	for (const r of l.geom.rooms) {
		ctx.beginPath();
		r.poly.forEach(([x, z], i) => {
			const [px, py] = toScreen(x, z);
			if (i) ctx.lineTo(px, py);
			else ctx.moveTo(px, py);
		});
		ctx.closePath();
		ctx.fillStyle = '#161a20';
		ctx.fill();
	}
	// grid hint: 1 m ticks when zoomed in
	// walls
	ctx.lineCap = 'butt';
	for (const w of l.geom.walls) {
		const [a, b] = [toScreen(w.x1, w.z1), toScreen(w.x2, w.z2)];
		ctx.strokeStyle = '#8b94a1';
		ctx.lineWidth = Math.max(2, w.t * cam.s);
		ctx.beginPath();
		ctx.moveTo(a[0], a[1]);
		ctx.lineTo(b[0], b[1]);
		ctx.stroke();
	}
	for (const o of l.geom.openings) {
		const [a, b] = [toScreen(o.x1, o.z1), toScreen(o.x2, o.z2)];
		ctx.strokeStyle = o.type === 'window' ? '#5aa7d8' : '#0c0e11';
		ctx.lineWidth = Math.max(3, 0.2 * cam.s);
		ctx.beginPath();
		ctx.moveTo(a[0], a[1]);
		ctx.lineTo(b[0], b[1]);
		ctx.stroke();
	}
	// moves of the optimized layout
	if (state.option === 'optimized' && state.opt?.layout) {
		const was = new Map(state.layout.machines.map((m) => [m.uid, m]));
		for (const m of state.opt.layout.machines) {
			const b = was.get(m.uid);
			if (!b || (Math.abs(b.x - m.x) < 1e-3 && Math.abs(b.z - m.z) < 1e-3)) continue;
			const [x0, y0] = toScreen(b.x, b.z);
			const [x1, y1] = toScreen(m.x, m.z);
			ctx.save();
			ctx.setLineDash([5, 4]);
			ctx.strokeStyle = 'rgba(110,231,162,0.7)';
			ctx.lineWidth = 1.5;
			ctx.beginPath();
			ctx.moveTo(x0, y0);
			ctx.lineTo(x1, y1);
			ctx.stroke();
			ctx.translate(x0, y0);
			ctx.rotate((b.rotation * Math.PI) / 180);
			ctx.strokeStyle = 'rgba(255,255,255,0.28)';
			ctx.strokeRect((-b.w / 2) * cam.s, (-b.d / 2) * cam.s, b.w * cam.s, b.d * cam.s);
			ctx.restore();
		}
	}
	// machines
	for (const m of l.machines) {
		const [px, py] = toScreen(m.x, m.z);
		const heat = heatFor(m);
		const match = state.match.get(m.id);
		ctx.save();
		ctx.translate(px, py);
		ctx.rotate((m.rotation * Math.PI) / 180);
		const w = m.w * cam.s;
		const d = m.d * cam.s;
		ctx.fillStyle = heat ? heatCss(heat) : m.rack ? '#b5742c' : match?.status === 'pending' ? '#6b6340' : '#3f6f95';
		ctx.fillRect(-w / 2, -d / 2, w, d);
		if (m.rack && m.boxes?.length) {
			ctx.fillStyle = 'rgba(255,230,180,0.22)';
			ctx.fillRect(-w / 2 + 2, -d / 2 + 2, Math.max(0, w - 4), Math.max(0, d - 4));
		}
		const sel = m.uid === state.selected;
		const flashed = flash.has(m.uid);
		ctx.lineWidth = sel || flashed ? 3 : 1;
		ctx.strokeStyle = flashed ? '#6ee7a2' : sel ? '#7cc4ff' : 'rgba(255,255,255,0.35)';
		if (m.placed === 'auto' && !sel && !flashed) ctx.setLineDash([4, 3]);
		ctx.strokeRect(-w / 2, -d / 2, w, d);
		ctx.restore();
		if (cam.s > 14 || sel) {
			ctx.fillStyle = '#f2f4f7';
			ctx.font = '11px Inter, system-ui, sans-serif';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(m.name, px, py);
		}
	}
	// depot
	const depot = findDepot(l.geom);
	if (depot) {
		const [dx, dy] = toScreen(depot.x, depot.z);
		ctx.fillStyle = '#6ee7a2';
		ctx.beginPath();
		ctx.arc(dx, dy, 5, 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = '#9aa3af';
		ctx.font = '10px Inter, system-ui, sans-serif';
		ctx.textAlign = 'left';
		ctx.fillText('door', dx + 8, dy + 3);
	}
}

function hit(px, py) {
	const [wx, wz] = toWorld(px, py);
	const ms = active().machines;
	for (let i = ms.length - 1; i >= 0; i--) {
		const m = ms[i];
		const a = (-m.rotation * Math.PI) / 180;
		const dx = wx - m.x;
		const dz = wz - m.z;
		const lx = dx * Math.cos(a) - dz * Math.sin(a);
		const lz = dx * Math.sin(a) + dz * Math.cos(a);
		if (Math.abs(lx) <= m.w / 2 && Math.abs(lz) <= m.d / 2) return m;
	}
	return null;
}

canvas.addEventListener('pointerdown', (e) => {
	canvas.setPointerCapture(e.pointerId);
	drag = { x: e.clientX, y: e.clientY, ox: cam.ox, oy: cam.oy, moved: false };
});
canvas.addEventListener('pointermove', (e) => {
	if (drag) {
		const dx = e.clientX - drag.x;
		const dy = e.clientY - drag.y;
		if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
		if (drag.moved) {
			cam.ox = drag.ox + dx;
			cam.oy = drag.oy + dy;
			draw();
		}
		return;
	}
	const r = canvas.getBoundingClientRect();
	const m = hit(e.clientX - r.left, e.clientY - r.top);
	canvas.style.cursor = m ? 'pointer' : 'grab';
	canvas.title = m ? `${m.name} (${m.type || 'machine'})` : '';
});
canvas.addEventListener('pointerup', (e) => {
	const wasClick = drag && !drag.moved;
	drag = null;
	if (!wasClick) return;
	const r = canvas.getBoundingClientRect();
	select(hit(e.clientX - r.left, e.clientY - r.top)?.uid || null);
});
canvas.addEventListener('wheel', (e) => {
	e.preventDefault();
	const r = canvas.getBoundingClientRect();
	zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });
function zoomAt(px, py, k) {
	const [wx, wz] = toWorld(px, py);
	cam.s = Math.min(400, Math.max(2, cam.s * k));
	cam.ox = px - wx * cam.s;
	cam.oy = py - wz * cam.s;
	draw();
}
canvas.addEventListener('keydown', (e) => {
	const step = 40;
	const keys = { f: () => fit(), '+': () => zoomAt(cam.w / 2, cam.h / 2, 1.2), '=': () => zoomAt(cam.w / 2, cam.h / 2, 1.2), '-': () => zoomAt(cam.w / 2, cam.h / 2, 1 / 1.2), ArrowLeft: () => ((cam.ox += step), draw()), ArrowRight: () => ((cam.ox -= step), draw()), ArrowUp: () => ((cam.oy += step), draw()), ArrowDown: () => ((cam.oy -= step), draw()), Escape: () => select(null) };
	const fn = keys[e.key];
	if (fn) {
		e.preventDefault();
		fn();
	}
});
$('tw-fit').addEventListener('click', fit);
new ResizeObserver(() => (state.layout ? (state.view === '2d' ? fit() : null) : null)).observe($('tw-canvas-wrap'));

function select(uid) {
	state.selected = uid;
	if (uid && state.tab !== 'machine') setTab('machine');
	view3d?.select(uid);
	renderMachinePane();
	draw();
}

/* ---------- 3D ---------- */

let view3d = null;
let view3dLoading = null;
const modelCache = new Map();

async function ensureView3d() {
	if (view3d) return view3d;
	view3dLoading ||= import('./twin/view3d.js').then(({ createView3d }) => {
		view3d = createView3d($('tw-3d'));
		view3d.onPick((uid) => select(uid));
		return view3d;
	});
	return view3dLoading;
}

async function sync3d({ fitView = false } = {}) {
	const v = await ensureView3d();
	const models = new Map();
	for (const [id, mt] of state.match) {
		if (mt.url && modelCache.has(mt.url)) models.set(id, modelCache.get(mt.url));
	}
	v.setLayout(active(), models, { fit: fitView });
	v.setHeat(heatMap());
	v.select(state.selected);
	for (const [id, mt] of state.match) {
		if ((mt.status === 'matched' || mt.status === 'own') && mt.url && !modelCache.has(mt.url)) {
			modelCache.set(mt.url, null);
			v.loadModel(mt.url).then((obj) => {
				modelCache.set(mt.url, obj);
				if (state.view === '3d') sync3d();
			}).catch(() => modelCache.delete(mt.url));
		}
	}
}

function heatMap() {
	if (!state.sim) return null;
	const out = new Map();
	for (const m of active().machines) {
		const h = heatFor(m);
		if (h) out.set(m.id, h);
	}
	return out;
}

function setView(v) {
	state.view = v;
	$('tw-v2d').setAttribute('aria-selected', String(v === '2d'));
	$('tw-v3d').setAttribute('aria-selected', String(v === '3d'));
	canvas.hidden = v === '3d';
	$('tw-3d').hidden = v !== '3d';
	if (v === '3d') {
		sync3d({ fitView: true }).catch((err) => {
			setStatus(`The 3D view could not start: ${err.message}. Your browser may have WebGL turned off.`, 'error');
			setView('2d');
		});
	} else fit();
}
$('tw-v2d').addEventListener('click', () => setView('2d'));
$('tw-v3d').addEventListener('click', () => setView('3d'));

/* ---------- action panes ---------- */

const TABS = ['machine', 'changes', 'optimize', 'simulate', 'export'];
function setTab(t) {
	state.tab = t;
	for (const k of TABS) {
		$(`tw-tab-${k}`).setAttribute('aria-selected', String(k === t));
		$(`tw-pane-${k}`).hidden = k !== t;
	}
}
for (const k of TABS) $(`tw-tab-${k}`).addEventListener('click', () => setTab(k));

function renderMachinePane() {
	const pane = $('tw-pane-machine');
	if (!state.layout) return;
	const l = active();
	const m = l.machines.find((x) => x.uid === state.selected);
	if (!m) {
		const racks = l.machines.filter((x) => x.rack).length;
		const auto = l.machines.filter((x) => x.placed === 'auto').length;
		pane.innerHTML = `<h3>${l.machines.length} placed</h3>
			<p>${l.machines.length - racks} machines and ${racks} rack${racks === 1 ? '' : 's'}${auto ? `, ${auto} without coordinates in the sheet (packed into free floor)` : ''}. Click a machine on the plan to see what it is and whether three.ws has a 3D model for it.</p>
			${l.issues.length ? `<ul class="tw-issues">${l.issues.slice(0, 12).map((i) => `<li>${esc(i.message)}</li>`).join('')}</ul>` : ''}`;
		return;
	}
	const mt = state.match.get(m.id);
	const prompt = `${m.name.replace(/\s+\d+$/, '')}, industrial equipment, about ${fmt(m.w, 2)} by ${fmt(m.d, 2)} by ${fmt(m.h, 2)} metres`;
	let model;
	if (m.rack) model = '<p>Racks are drawn as shelving filled with the inventory boxes from the sheet.</p>';
	else if (!mt) model = '<p>Looking for a matching model in the catalog...</p>';
	else if (mt.status === 'matched') model = `<p class="tw-good">Catalog match: ${esc(mt.title)}. It stands in for the block in 3D, scaled to the footprint.</p>`;
	else if (mt.status === 'own') model = `<p class="tw-good">Using your file ${esc(mt.title)} in 3D.</p>`;
	else model = `<p>No catalog model matches "${esc(m.name)}" closely enough, so it shows as a block. Generate one, or use your own file.</p>
		<div class="tw-actions"><a class="tw-btn tw-btn--sm" href="/forge?prompt=${encodeURIComponent(prompt)}" target="_blank" rel="noopener">Generate in Forge</a><button class="tw-btn tw-btn--sm" type="button" id="tw-own">Use my own GLB</button></div>`;
	pane.innerHTML = `<h3>${esc(m.name)}</h3>
		<dl class="tw-kv">
			<dt>Type</dt><dd>${esc(m.type || (m.rack ? 'rack' : 'machine'))}</dd>
			<dt>Position</dt><dd>${fmt(m.x, 2)}, ${fmt(m.z, 2)} m, ${fmt(m.rotation, 0)} deg${m.placed === 'auto' ? ' (auto-placed)' : m.placed === 'optimized' ? ' (optimized)' : ''}</dd>
			<dt>Footprint</dt><dd>${fmt(m.w, 2)} x ${fmt(m.d, 2)} x ${fmt(m.h, 2)} m</dd>
			${m.step != null ? `<dt>Process step</dt><dd>${fmt(m.step, 0)}${m.cycle ? `, ${fmt(m.cycle, 0)} s per part` : ''}</dd>` : ''}
			${m.freq ? `<dt>Visits per shift</dt><dd>${fmt(m.freq, 0)}</dd>` : ''}
			${m.rack ? `<dt>Inventory</dt><dd>${m.boxes.length} boxes</dd>` : ''}
			${m.source?.file ? `<dt>Source</dt><dd>${esc(m.source.file)}, row ${m.source.row}</dd>` : ''}
		</dl>${model}`;
	$('tw-own')?.addEventListener('click', () => {
		const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.glb,.gltf' });
		input.addEventListener('change', () => {
			const f = input.files?.[0];
			if (!f) return;
			state.match.set(m.id, { status: 'own', title: f.name, url: URL.createObjectURL(f) });
			renderMachinePane();
			if (state.view === '3d') sync3d();
		});
		input.click();
	});
}

function renderChangesPane() {
	const pane = $('tw-pane-changes');
	const n = state.changes.length;
	const badge = $('tw-changes-n');
	badge.hidden = !n;
	badge.textContent = n;
	if (!state.reimport) {
		pane.innerHTML = '<div class="tw-empty">Change a row in the spreadsheet and drop it here again. The twin lists what changed, and you accept or skip each change. Nothing moves until you accept.</div>';
		return;
	}
	if (!n) {
		pane.innerHTML = '<div class="tw-empty">The re-uploaded sheet matches the twin. Nothing changed.</div>';
		return;
	}
	pane.innerHTML = `<p>${n} change${n === 1 ? '' : 's'} in ${esc(state.sheet.file)}.</p>
		<ul class="tw-list">${state.changes.map((c) => `<li><input type="checkbox" id="tw-c-${esc(c.key)}" data-key="${esc(c.key)}"${state.accepted.has(c.key) ? ' checked' : ''} /><label for="tw-c-${esc(c.key)}"><b>${esc(c.kind)}</b> ${esc(describeChange(c))}</label></li>`).join('')}</ul>
		<div class="tw-actions"><button class="tw-btn tw-btn--primary" type="button" id="tw-apply">Apply ${state.accepted.size} selected</button><button class="tw-btn" type="button" id="tw-skip">Skip all</button></div>`;
	$('tw-apply').disabled = !state.accepted.size;
}
$('tw-pane-changes').addEventListener('change', (e) => {
	const key = e.target.dataset.key;
	if (!key) return;
	if (e.target.checked) state.accepted.add(key);
	else state.accepted.delete(key);
	renderChangesPane();
	$(`tw-c-${CSS.escape(key)}`)?.focus();
});
$('tw-pane-changes').addEventListener('click', (e) => {
	if (e.target.id === 'tw-apply') applyAccepted();
	if (e.target.id === 'tw-skip') {
		state.changes = [];
		state.accepted = new Set();
		state.reimport = false;
		setStatus('Skipped. The twin is unchanged.', '');
		render();
	}
});

/* optimize */

let optimizing = false;
let solverConfigured = null;
/** Ask once whether the server has the OR-Tools worker, so an unconfigured server is not hit with a failing POST. */
async function workerAvailable() {
	if (solverConfigured == null) {
		try {
			const res = await fetch('/api/twin-factory', { headers: { accept: 'application/json' } });
			solverConfigured = res.ok && !!(await res.json()).configured;
		} catch {
			solverConfigured = false;
		}
	}
	return solverConfigured;
}

async function remoteSolve(problem) {
	if (!(await workerAvailable())) throw new Error('the server solver is not configured');
	const res = await fetch('/api/twin-factory?action=optimize', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ problem }) });
	if (!res.ok) throw new Error(res.status === 503 ? 'not configured on this server' : `status ${res.status}`);
	const body = await res.json();
	if (!body?.ok || !Array.isArray(body.assign)) throw new Error('unusable answer');
	return { assign: body.assign, engine: 'ortools' };
}

function renderOptimizePane() {
	const pane = $('tw-pane-optimize');
	const r = state.opt;
	const depot = state.layout ? findDepot(state.layout.geom) : null;
	let result = '';
	if (optimizing) result = '<div class="tw-skel" aria-hidden="true"><span></span><span></span><span></span></div><p role="status">Solving the layout...</p>';
	else if (r && !r.ok) result = `<div class="tw-error" role="alert">${esc(r.reason)}</div>`;
	else if (r) {
		const engine = r.engine === 'ortools' ? 'OR-Tools CP-SAT (server)' : 'built-in solver (in this browser)';
		result = `<div class="tw-metric"><b class="${r.unchanged ? '' : 'tw-good'}">${r.unchanged ? '0' : `-${fmt(r.improvementPct, 1)}`}%</b><span>weighted travel, ${fmt(r.before, 0)} to ${fmt(r.after, 0)} metre-visits per shift</span></div>
			<p>${esc(r.note || '')} Solved with the ${engine} in ${fmt(r.ms, 0)} ms. Travel is every walk to a machine, weighted by its visits per shift, from the door and between consecutive process steps.</p>`;
	}
	pane.innerHTML = `<h3>Optimize the layout</h3>
		<p>Rearranges the machines that are not marked Fixed to cut walking. The picture shows each move; the current layout stays one click away.</p>
		<div class="tw-actions"><button class="tw-btn tw-btn--primary" type="button" id="tw-run-opt"${optimizing || !state.layout ? ' disabled' : ''}>${r?.ok ? 'Optimize again' : 'Optimize layout'}</button></div>
		${depot ? '' : '<p>The plan has no door, so travel is measured between machines only.</p>'}${result}`;
	$('tw-options').hidden = !(r?.ok && !r.unchanged);
	$('tw-opt-current').setAttribute('aria-pressed', String(state.option === 'current'));
	$('tw-opt-optimized').setAttribute('aria-pressed', String(state.option === 'optimized'));
}
$('tw-pane-optimize').addEventListener('click', async (e) => {
	if (e.target.id !== 'tw-run-opt') return;
	optimizing = true;
	renderOptimizePane();
	state.opt = await optimizeLayout(state.layout, { remote: remoteSolve });
	optimizing = false;
	if (state.opt.ok && !state.opt.unchanged) {
		state.option = 'optimized';
		setStatus(`Travel cut by ${fmt(state.opt.improvementPct, 1)}% (${fmt(state.opt.before, 0)} to ${fmt(state.opt.after, 0)}).`, 'success');
	} else if (state.opt.ok) setStatus('The layout is already as good as the solver could make it.', '');
	else setStatus(state.opt.reason, 'error');
	state.sim = null;
	render();
});
function setOption(o) {
	if (o === 'optimized' && !state.opt?.layout) return;
	state.option = o;
	state.sim = null;
	render();
}
$('tw-opt-current').addEventListener('click', () => setOption('current'));
$('tw-opt-optimized').addEventListener('click', () => setOption('optimized'));

/* simulate */

let playing = 0;
function renderSimulatePane() {
	const pane = $('tw-pane-simulate');
	const stations = state.items ? stationsFromItems(state.items) : [];
	const s = state.sim;
	if (stations.length < 2) {
		pane.innerHTML = '<div class="tw-empty">A shift needs at least two machines with a Process step and a Cycle time in the sheet. Map those columns on the left, or add them to the sheet and re-upload it.</div>';
		return;
	}
	let body = '';
	if (s) {
		const name = s.stations.find((x) => x.id === s.bottleneck)?.name || s.bottleneck;
		body = `<dl class="tw-kv"><dt>Bottleneck</dt><dd><b>${esc(name)}</b></dd><dt>Completed</dt><dd>${fmt(s.completed, 0)} parts in ${clock(s.shiftSeconds)} h</dd><dt>Throughput</dt><dd>${fmt(s.throughputPerHour, 1)} per hour (ceiling ${fmt(s.theoreticalPerHour, 1)})</dd></dl>
			<div class="tw-bars">${s.stations.map((st) => `<div class="tw-bar-row" data-bottleneck="${st.id === s.bottleneck}"><span>${esc(st.name)}</span><span class="tw-track" title="busy ${fmt(st.utilization * 100, 0)}%, blocked ${fmt(st.blocked * 100, 0)}%, starved ${fmt(st.starved * 100, 0)}%"><i style="width:${st.utilization * 100}%;background:#6ee7a2"></i><i style="width:${st.blocked * 100}%;background:#f2706b"></i><i style="width:${st.starved * 100}%;background:#5a6472"></i></span><span>${fmt(st.utilization * 100, 0)}%</span></div>`).join('')}</div>
			<p>Bars: busy (green), blocked by a full buffer (red), starved of parts (grey). Drag the timeline under the plan to watch the heat move.</p>`;
	}
	pane.innerHTML = `<h3>Simulate a shift</h3>
		<p>Runs the ${stations.length} process steps in order for 8 hours with finite buffers and one operator pool per step. Each machine turns blue (idle) to amber (busy); the bottleneck is red.</p>
		<div class="tw-actions"><button class="tw-btn tw-btn--primary" type="button" id="tw-run-sim">${s ? 'Run again' : 'Simulate the shift'}</button></div>${body}`;
}
$('tw-pane-simulate').addEventListener('click', (e) => {
	if (e.target.id !== 'tw-run-sim') return;
	const res = simulateShift(stationsFromItems(state.items));
	if (!res.ok) {
		setStatus(res.reason || 'The simulation could not run.', 'error');
		return;
	}
	state.sim = res;
	state.simIndex = 0;
	setStatus(`Bottleneck: ${res.stations.find((x) => x.id === res.bottleneck)?.name}. ${fmt(res.completed, 0)} parts in a shift.`, 'success');
	render();
});
const slider = $('tw-time');
slider.addEventListener('input', () => {
	state.simIndex = Number(slider.value);
	stopPlay();
	paintTime();
});
$('tw-play').addEventListener('click', () => {
	if (playing) return stopPlay();
	if (state.simIndex >= state.sim.timeline.length - 1) state.simIndex = 0;
	let last = performance.now();
	const tick = (now) => {
		if (now - last > 80) {
			last = now;
			state.simIndex++;
			if (state.simIndex >= state.sim.timeline.length - 1) {
				state.simIndex = state.sim.timeline.length - 1;
				paintTime();
				return stopPlay();
			}
			paintTime();
		}
		playing = requestAnimationFrame(tick);
	};
	$('tw-play').textContent = 'Pause';
	playing = requestAnimationFrame(tick);
});
function stopPlay() {
	if (playing) cancelAnimationFrame(playing);
	playing = 0;
	$('tw-play').textContent = 'Play';
}
function paintTime() {
	slider.value = state.simIndex;
	$('tw-time-out').textContent = clock(state.simIndex * state.sim.bucketSeconds);
	draw();
	if (state.view === '3d') view3d?.setHeat(heatMap());
}

/* export */

function renderExportPane() {
	const pane = $('tw-pane-export');
	const both = state.opt?.ok && !state.opt.unchanged;
	pane.innerHTML = `<h3>Export</h3>
		<p><b>OpenUSD</b> (.zip): one layer per source file (${esc(state.plan?.file || 'the hall')}, ${esc(state.sheet?.file || 'the machines')}) and a <code>layout</code> variant set${both ? ' with current and optimized' : ''} on the machines. Open the root layer in any USD viewer and switch the variant.</p>
		<p>${state.sim ? `<b>Includes the simulated shift</b> as an animated layer: each machine's heat, the parts waiting in every buffer and the running part count, one time code per minute (${clock(state.sim.shiftSeconds)} h plays in ${fmt(state.sim.shiftSeconds / 60 / SIM_TIME_CODES_PER_SECOND, 0)} s). Press play on the viewer's timeline.` : 'Run <b>Simulate a shift</b> first to add the shift to the USD as animation: machine heat, buffer levels and parts completed over time.'}</p>
		<div class="tw-actions"><button class="tw-btn tw-btn--primary" type="button" id="tw-x-usd"${state.layout ? '' : ' disabled'}>Download USD</button><button class="tw-btn" type="button" id="tw-x-glb"${state.layout ? '' : ' disabled'}>Download GLB</button></div>
		<p>The GLB is the layout you are looking at (${state.option === 'optimized' ? 'optimized' : 'current'}), with racks and inventory boxes.</p>`;
}
$('tw-pane-export').addEventListener('click', async (e) => {
	if (e.target.id === 'tw-x-usd') {
		const options = [{ name: 'current', machines: state.layout.machines }];
		if (state.opt?.ok && !state.opt.unchanged) options.push({ name: 'optimized', machines: state.opt.layout.machines });
		const out = exportFactoryUsd(state.layout, options, { planFile: state.plan?.file || '', sheetFile: state.sheet?.file || '', select: state.option, simulation: state.sim });
		const files = Object.fromEntries(Object.entries(out.files).map(([k, v]) => [k, strToU8(v)]));
		download('factory-twin-usd.zip', new Blob([zipSync(files)], { type: 'application/zip' }));
		const simNote = out.simulation ? `, and the shift animated on ${out.simulation.animated} machines` : '';
		setStatus(`Exported ${Object.keys(files).length} USD layers with the layout variants ${out.variants.join(', ')}${simNote}.`, 'success');
	}
	if (e.target.id === 'tw-x-glb') {
		try {
			await sync3d();
			const glb = await view3d.exportGlb();
			download('factory-twin.glb', new Blob([glb], { type: 'model/gltf-binary' }));
			setStatus('Exported factory-twin.glb.', 'success');
		} catch (err) {
			setStatus(`The GLB export failed: ${err.message}. Your browser may have WebGL turned off; the USD export still works.`, 'error');
		}
	}
});

/* ---------- render and events ---------- */

function render() {
	const has = !!state.layout;
	$('tw-empty').hidden = has || state.files.some((f) => f.state === 'working');
	$('tw-bar').hidden = !state.files.length;
	$('tw-grid').hidden = !has;
	renderFiles();
	if (!has) {
		setTab('machine');
		return;
	}
	renderPlanCard();
	renderMapper();
	renderMachinePane();
	renderChangesPane();
	renderOptimizePane();
	renderSimulatePane();
	renderExportPane();
	setTab(state.tab);
	const hasSim = !!state.sim;
	$('tw-scrub').hidden = !hasSim;
	$('tw-legend').hidden = !hasSim;
	if (hasSim) {
		slider.max = state.sim.timeline.length - 1;
		slider.value = state.simIndex;
		$('tw-time-out').textContent = clock(state.simIndex * state.sim.bucketSeconds);
		$('tw-legend').innerHTML = '<span><i style="background:hsl(215 65% 50%)"></i>idle</span><span><i style="background:hsl(40 65% 50%)"></i>busy</span><span><i style="background:hsl(2 80% 52%)"></i>bottleneck</span>';
	}
	if (state.view === '3d') sync3d();
	else requestAnimationFrame(() => (cam.w ? draw() : fit()));
	if (!state.firstFitDone) {
		state.firstFitDone = true;
		requestAnimationFrame(fit);
	}
	matchCatalog();
}

function reset() {
	state.token++;
	stopPlay();
	Object.assign(state, { files: [], plan: null, sheet: null, items: null, firstLoad: true, changes: [], accepted: new Set(), layout: null, opt: null, option: 'current', selected: null, sim: null, simIndex: 0, reimport: false, firstFitDone: false, issues: [] });
	state.match.clear();
	setStatus('');
	render();
}

$('tw-reset').addEventListener('click', reset);
const input = $('tw-file');
const choose = () => input.click();
$('tw-drop').addEventListener('click', choose);
$('tw-drop').addEventListener('keydown', (e) => {
	if (e.key === 'Enter' || e.key === ' ') {
		e.preventDefault();
		choose();
	}
});
$('tw-add').addEventListener('click', choose);
input.addEventListener('change', () => {
	ingest(input.files);
	input.value = '';
});
const stage = $('tw-stage');
for (const type of ['dragenter', 'dragover']) {
	stage.addEventListener(type, (e) => {
		e.preventDefault();
		$('tw-drop').classList.add('is-over');
	});
}
for (const type of ['dragleave', 'drop']) stage.addEventListener(type, () => $('tw-drop').classList.remove('is-over'));
stage.addEventListener('drop', (e) => {
	e.preventDefault();
	if (e.dataTransfer?.files?.length) ingest(e.dataTransfer.files);
});
$('tw-sample').addEventListener('click', async () => {
	working('Loading the sample machine shop', 'A PowerPoint plan and an Excel machine list');
	try {
		const files = await Promise.all(SAMPLES.map(async (u) => {
			const res = await fetch(u);
			if (!res.ok) throw new Error(`${u} returned ${res.status}`);
			return new File([await res.blob()], u.split('/').pop());
		}));
		await ingest(files);
	} catch (err) {
		idle();
		setStatus(`The sample could not be loaded: ${err.message}. Check your connection and try again.`, 'error');
	}
});

setTab('machine');
render();

// Read-only inspection hooks for the browser check (scripts/twin-new-browser-check.mjs).
if (new URLSearchParams(location.search).has('probe')) {
	window.__twin = {
		positions: () => Object.fromEntries((state.layout?.machines || []).map((m) => [m.uid, { x: m.x, z: m.z }])),
		screenOf: (uid) => {
			const m = active().machines.find((x) => x.uid === uid);
			const r = canvas.getBoundingClientRect();
			const [px, py] = toScreen(m.x, m.z);
			return { x: r.left + px, y: r.top + py };
		},
	};
}
