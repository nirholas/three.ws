// /floor-plan-to-3d: upload a floor plan, get an editable 3D model.
//
// The image is traced in a Web Worker (src/floorplan/vectorize.js) into walls,
// doors, windows and a scale, while /api/floorplan?action=analyze reads room
// names and written dimensions through the free vision chain. The result is a
// plan model (src/floorplan/plan.js) that the canvas editor in this file edits
// and src/floorplan/build3d.js turns into the 3D view (orbit, cutaway, walk).
// Exports: GLB download, Scene Studio hand-off, save and share, OpenUSD.
//
// The drawing itself never leaves the browser except as one downscaled JPEG for
// the room-name reading. A saved plan stores geometry and the GLB, not the image.

import * as THREE from 'three';
import { isPdf, pdfToImage } from './floorplan/pdf-raster.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
	LIMITS,
	applySemantics,
	computeRooms,
	createPlan,
	effectiveScale,
	nearestWall,
	newId,
	openingOnWall,
	openingsOnWall,
	planStats,
	renameRoom,
	snapLabelsToRooms,
	typicalThickness,
	validatePlan,
	wallBounds,
} from './floorplan/plan.js';
import { pointInPolygon, pointToSegment, wallLength } from './floorplan/vectorize.js';
import { buildPlan3D, collide } from './floorplan/build3d.js';
import { furnishHouse } from './homes/furnish.js';
import { putSceneHandoff } from './shared/scene-handoff.js';
import { exportUsd, hingedText } from './forge-openusd.js';
import { createRenderer } from './webgl-support.js';
import { EXPOSURE, LENS, ORBIT } from './render/standards.js';

const $ = (id) => document.getElementById(id);

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const RASTER_MAX = 1600;
const RASTER_MIN = 1000;
const DOOR_M = 0.9;
const WINDOW_M = 1.2;
const EYE_M = 1.6;
const WALKER_R = 0.22;
const CUTAWAY_M = 1.2;
const HISTORY_MAX = 100;
const DRAFT_KEY = 'fp-draft';
const DRAFT_MAX_AGE = 30 * 60 * 1000;

const KIND_COLORS = {
	living: '#e8b86a',
	bedroom: '#8fb7ff',
	kitchen: '#f19b6a',
	bath: '#6fd6e0',
	utility: '#b8a6e8',
	circulation: '#9aa0a6',
	outdoor: '#8fd18f',
	other: '#c9b48a',
};

const SCALE_TEXT = {
	doors: 'Read from the doors',
	dimensions: 'Read from the dimensions written on the drawing',
	walls: 'Estimated from the wall thickness',
	calibrated: 'Set by you',
};

const TOOL_HINTS = {
	select: 'Drag to pan, scroll to zoom. Click a wall, door or room to select it; drag to move it.',
	wall: 'Click to place corners. Double-click, Esc or click the first corner to finish. Shift turns off snapping.',
	door: 'Click a wall to add a 0.9 m door.',
	window: 'Click a wall to add a 1.2 m window.',
	label: 'Click inside a room to name it.',
	calibrate: 'Click the two ends of a length you know, such as a dimension line or a wall.',
};

const el = {
	stage: $('fp-stage'),
	toolbar: $('fp-toolbar'),
	tools: $('fp-tools'),
	undo: $('fp-undo'),
	redo: $('fp-redo'),
	del: $('fp-delete'),
	drawing: $('fp-drawing'),
	fit: $('fp-fit'),
	calibrate: $('fp-calibrate'),
	calLen: $('fp-cal-len'),
	calUnit: $('fp-cal-unit'),
	calApply: $('fp-cal-apply'),
	calCancel: $('fp-cal-cancel'),
	plan: $('fp-plan'),
	toolHint: $('fp-tool-hint'),
	view3d: $('fp-3d'),
	viewHint: $('fp-view-hint'),
	walk: $('fp-walk'),
	cutaway: $('fp-cutaway'),
	labels: $('fp-labels'),
	furnish: $('fp-furnish'),
	furnishNote: $('fp-furnish-note'),
	height: $('fp-height'),
	heightOut: $('fp-height-out'),
	walkHint: $('fp-walk-hint'),
	walkPad: $('fp-walk-pad'),
	stats: $('fp-stats'),
	empty: $('fp-empty'),
	drop: $('fp-drop'),
	sample: $('fp-sample'),
	file: $('fp-file'),
	working: $('fp-working'),
	workingTitle: $('fp-working-title'),
	steps: $('fp-steps'),
	notplan: $('fp-notplan'),
	notplanReason: $('fp-notplan-reason'),
	notplanOther: $('fp-notplan-other'),
	notplanAnyway: $('fp-notplan-anyway'),
	failed: $('fp-failed'),
	failReason: $('fp-fail-reason'),
	retry: $('fp-retry'),
	loading: $('fp-loading'),
	status: $('fp-status'),
	side: $('fp-side'),
	rooms: $('fp-rooms'),
	roomsEmpty: $('fp-rooms-empty'),
	scale: $('fp-scale'),
	scaleCal: $('fp-scale-cal'),
	name: $('fp-name'),
	glb: $('fp-glb'),
	scene: $('fp-scene'),
	save: $('fp-save'),
	usd: $('fp-usd'),
	share: $('fp-share'),
	shareUrl: $('fp-share-url'),
	shareCopy: $('fp-share-copy'),
	usdBox: $('fp-usd-box'),
	usdProgress: $('fp-usd-progress'),
	usdStatus: $('fp-usd-status'),
	usdFiles: $('fp-usd-files'),
};

const state = {
	plan: null,
	rooms: [],
	image: null,
	showDrawing: true,
	tool: 'select',
	selection: null,
	hover: null,
	hoverRoom: null,
	history: [],
	future: [],
	version: 0,
	saved: null,
	saving: null,
	exportingUsd: false,
	token: 0,
	pending: null,
	view: { s: 1, ox: 0, oy: 0 },
	draft: null,
	calib: null,
	drag: null,
	pointers: new Map(),
	pinch: null,
	cursor: null,
	shift: false,
	space: false,
};

/** An error whose message is written for the person, shown as is. */
class UserError extends Error {}

// ---------------------------------------------------------------------------
// Small helpers

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 1) => {
	const k = 10 ** d;
	return Math.round(v * k) / k;
};
const fmtM = (m) => (m >= 10 ? m.toFixed(1) : m.toFixed(2));

function slugify(name) {
	return (
		String(name || 'floor-plan')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 60) || 'floor-plan'
	);
}

function setStatus(text, kind = 'info', html = false) {
	if (!text) {
		el.status.hidden = true;
		el.status.textContent = '';
		return;
	}
	el.status.hidden = false;
	el.status.dataset.kind = kind;
	if (html) el.status.innerHTML = text;
	else el.status.textContent = text;
}

function showOverlay(name) {
	for (const key of ['empty', 'working', 'notplan', 'failed', 'loading']) el[key].hidden = key !== name;
}

function setWorkspaceVisible(on) {
	el.toolbar.hidden = !on;
	el.stats.hidden = !on;
	el.side.hidden = !on;
}

function setStep(step, stateName, detail) {
	const li = el.steps.querySelector(`[data-step="${step}"]`);
	if (!li) return;
	if (stateName) li.dataset.state = stateName;
	else delete li.dataset.state;
	li.querySelector('small')?.remove();
	if (detail) {
		const small = document.createElement('small');
		small.textContent = detail;
		li.append(small);
	}
}

function resetSteps() {
	for (const li of el.steps.querySelectorAll('li')) {
		delete li.dataset.state;
		li.querySelector('small')?.remove();
	}
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

// ---------------------------------------------------------------------------
// Image in

async function rasterize(blob) {
	const url = URL.createObjectURL(blob);
	try {
		const img = new Image();
		img.decoding = 'async';
		img.src = url;
		try {
			await img.decode();
		} catch {
			throw new UserError('That file could not be opened as an image. Use a PNG, JPEG, WebP or SVG.');
		}
		let w = img.naturalWidth;
		let h = img.naturalHeight;
		// An SVG with no width or height of its own: give it a working size.
		if (!w || !h) {
			w = 1400;
			h = 1000;
		}
		const side = Math.max(w, h);
		const k = side > RASTER_MAX ? RASTER_MAX / side : side < RASTER_MIN ? RASTER_MIN / side : 1;
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(16, Math.round(w * k));
		canvas.height = Math.max(16, Math.round(h * k));
		const g = canvas.getContext('2d', { willReadFrequently: true });
		// Transparent PNGs and SVGs trace against white paper.
		g.fillStyle = '#fff';
		g.fillRect(0, 0, canvas.width, canvas.height);
		g.imageSmoothingQuality = 'high';
		g.drawImage(img, 0, 0, canvas.width, canvas.height);
		return canvas;
	} finally {
		URL.revokeObjectURL(url);
	}
}

function jpegDataUrl(canvas) {
	let url = canvas.toDataURL('image/jpeg', 0.85);
	// The API takes up to 4 MB; a busy 1600 px scan can exceed that at 0.85.
	if (url.length > 5_000_000) url = canvas.toDataURL('image/jpeg', 0.6);
	return url;
}

let worker = null;
let workerSeq = 0;
const workerWaiting = new Map();

function vectorizeInWorker(canvas) {
	const { width, height } = canvas;
	const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height);
	if (!worker) {
		worker = new Worker(new URL('./floorplan/vectorize-worker.js', import.meta.url), { type: 'module' });
		worker.onmessage = (event) => {
			const { id, ok, result, error } = event.data || {};
			const wait = workerWaiting.get(id);
			if (!wait) return;
			workerWaiting.delete(id);
			if (ok) wait.resolve(result);
			else wait.reject(new Error(error || 'The tracing stopped.'));
		};
		worker.onerror = (event) => {
			event.preventDefault?.();
			for (const wait of workerWaiting.values()) wait.reject(new Error(event.message || 'The tracing worker stopped.'));
			workerWaiting.clear();
			worker.terminate();
			worker = null;
		};
	}
	return new Promise((resolve, reject) => {
		const id = ++workerSeq;
		workerWaiting.set(id, { resolve, reject });
		worker.postMessage({ id, buffer: data.data.buffer, width, height }, [data.data.buffer]);
	});
}

async function analyzeRemote(canvas) {
	let res;
	try {
		res = await fetch('/api/floorplan?action=analyze', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ image: jpegDataUrl(canvas) }),
		});
	} catch {
		return { ok: false, reason: 'Skipped: three.ws could not be reached. Rooms are numbered; name them by hand.' };
	}
	const body = await res.json().catch(() => ({}));
	if (res.ok) return { ok: true, data: body };
	if (res.status === 429) return { ok: false, reason: 'Skipped: too many plans read from this network this hour. Name rooms by hand.' };
	return { ok: false, reason: body.error_description || 'Skipped: room names could not be read right now. Name rooms by hand.' };
}

async function processImage(blob, name) {
	if (blob.size > MAX_FILE_BYTES) {
		failWith('That file is over 20 MB. Export a smaller copy; 2000 px on the long side is plenty.');
		return;
	}
	if (blob.type && !/^image\//.test(blob.type)) {
		failWith(
			blob.type === 'application/pdf'
				? 'PDFs are not read directly yet. Open the PDF, export the plan page as a PNG, and drop that here.'
				: 'That is not an image. Use a PNG, JPEG, WebP or SVG of the plan.',
		);
		return;
	}
	const token = ++state.token;
	stopWalk();
	setStatus('');
	resetSteps();
	el.workingTitle.textContent = 'Building your plan';
	showOverlay('working');
	setStep('trace', 'active');
	let canvas;
	try {
		canvas = await rasterize(blob);
	} catch (err) {
		if (token === state.token) failWith(err instanceof UserError ? err.message : 'That file could not be opened as an image.');
		return;
	}
	if (token !== state.token) return;
	setStep('name', 'active');
	const analysis = analyzeRemote(canvas).then((r) => {
		if (token === state.token) setStep('name', r.ok ? 'done' : 'skipped', r.ok ? namesDetail(r.data) : r.reason);
		return r;
	});
	let vec;
	try {
		vec = await vectorizeInWorker(canvas);
	} catch (err) {
		if (token === state.token) failWith(`The drawing could not be traced: ${err.message}`);
		return;
	}
	if (token !== state.token) return;
	const doors = vec.openings.filter((o) => o.type === 'door').length;
	setStep('trace', 'done', `${vec.walls.length} walls, ${doors} doors, ${vec.openings.length - doors} windows`);
	const sem = await analysis;
	if (token !== state.token) return;

	const plan = createPlan(vec, { name: name || 'Floor plan' });
	if (sem.ok) {
		applySemantics(plan, sem.data);
		snapLabelsToRooms(plan, computeRooms(plan));
	}
	const looksWrong = vec.walls.length < 3 || (sem.ok && sem.data.is_floor_plan === false);
	if (looksWrong) {
		state.pending = { plan, image: canvas };
		el.notplanReason.textContent =
			vec.walls.length < 3
				? 'No walls could be traced. Photos, 3D renders, elevations and very faint scans cannot be read. You can still trace the walls over it by hand.'
				: 'The drawing reads as something other than a floor plan (a photo, render, elevation or section). The walls found may not mean much.';
		el.notplanAnyway.textContent = vec.walls.length < 3 ? 'Trace it by hand' : 'Use it anyway';
		showOverlay('notplan');
		return;
	}
	setStep('build', 'active');
	await nextFrame();
	if (token !== state.token) return;
	openPlan(plan, canvas);
	const notes = [];
	if (plan.scaleSource === 'dimensions') notes.push('Scale read from the written dimensions.');
	else if (!plan.pxPerM) notes.push('No scale found: measurements are a guess until you calibrate (C).');
	if (!sem.ok) notes.push('Room names were skipped; click a room name in the list to rename it.');
	setStatus(notes.join(' '), notes.length ? 'info' : 'success');
}

function namesDetail(data) {
	const n = Array.isArray(data?.rooms) ? data.rooms.length : 0;
	if (!n) return 'No room names on the drawing';
	return `${n} room name${n === 1 ? '' : 's'} found`;
}

function failWith(message) {
	el.failReason.textContent = message;
	showOverlay('failed');
	if (!state.plan) setWorkspaceVisible(false);
}

function backToStart() {
	state.token++;
	state.pending = null;
	stopWalk();
	if (state.plan) {
		showOverlay(null);
		return;
	}
	setWorkspaceVisible(false);
	showOverlay('empty');
	if (location.search) history.replaceState(null, '', location.pathname);
}

/** Images go straight to the vectorizer; a PDF is rasterized (page 1) first. */
async function processPlanFile(f) {
	if (!isPdf(f)) return processImage(f, fileBaseName(f));
	try {
		processImage(await pdfToImage(f), fileBaseName(f));
	} catch (err) {
		failWith(`That PDF could not be read (${err?.message || err}). Export the plan page as an image and drop that instead.`);
	}
}

function fileBaseName(file) {
	const base = String(file?.name || '')
		.replace(/\.[a-z0-9]+$/i, '')
		.replace(/[_-]+/g, ' ')
		.trim();
	return base ? base.slice(0, LIMITS.name) : 'Floor plan';
}

// ---------------------------------------------------------------------------
// Opening a plan

function openPlan(plan, image, { tool = 'select', saved = null } = {}) {
	state.plan = plan;
	state.image = image;
	state.showDrawing = !!image;
	state.selection = null;
	state.hover = null;
	state.draft = null;
	state.calib = null;
	state.history = [];
	state.future = [];
	state.version = 0;
	state.saved = saved ? { ...saved, version: 0 } : null;
	el.calibrate.hidden = true;
	el.name.value = plan.name;
	el.height.value = String(plan.wallHeight);
	el.heightOut.textContent = `${plan.wallHeight.toFixed(2)} m`;
	el.drawing.disabled = !image;
	el.drawing.setAttribute('aria-pressed', String(!!image));
	el.drawing.title = image ? 'Show or hide the original drawing (H)' : 'A shared plan keeps only its geometry, not the drawing';
	resetUsd();
	renderShare();
	showOverlay(null);
	setWorkspaceVisible(true);
	setTool(tool);
	ensure3D();
	sizePlanCanvas();
	fitView();
	commit({ changed: false, refit: true });
}

// ---------------------------------------------------------------------------
// Commit, history

function snapshot() {
	const p = state.plan;
	return JSON.stringify({ walls: p.walls, openings: p.openings, labels: p.labels, pxPerM: p.pxPerM, scaleSource: p.scaleSource });
}

function remember() {
	state.history.push(snapshot());
	if (state.history.length > HISTORY_MAX) state.history.shift();
	state.future.length = 0;
}

function restore(json) {
	Object.assign(state.plan, JSON.parse(json));
	state.selection = null;
	state.draft = null;
	commit();
}

function undo() {
	if (!state.history.length) return;
	state.future.push(snapshot());
	restore(state.history.pop());
}

function redo() {
	if (!state.future.length) return;
	state.history.push(snapshot());
	restore(state.future.pop());
}

/** Recompute rooms and refresh every view after the plan changed. */
function commit({ changed = true, refit = false } = {}) {
	if (!state.plan) return;
	if (changed) state.version++;
	state.rooms = computeRooms(state.plan);
	if (state.selection && !resolveSelection()) state.selection = null;
	renderRooms();
	renderStats();
	renderScale();
	renderShare();
	updateButtons();
	drawPlan();
	schedule3D(refit);
}

function updateButtons() {
	el.undo.disabled = !state.history.length;
	el.redo.disabled = !state.future.length;
	el.del.disabled = !state.selection;
	const hasWalls = state.plan.walls.length > 0;
	for (const b of [el.glb, el.scene, el.save]) b.disabled = !hasWalls;
	el.usd.disabled = !hasWalls || state.exportingUsd;
	el.walk.disabled = !hasWalls || !three.ok;
}

// ---------------------------------------------------------------------------
// Sidebar

function renderRooms() {
	const rooms = state.rooms; // computeRooms returns them largest first
	el.rooms.replaceChildren();
	el.roomsEmpty.hidden = rooms.length > 0;
	const selected = selectedRoom();
	for (const room of rooms) {
		const li = document.createElement('li');
		if (selected && selected.id === room.id) li.classList.add('is-selected');
		const sw = document.createElement('span');
		sw.className = 'fp-swatch';
		sw.style.background = KIND_COLORS[room.kind] || KIND_COLORS.other;
		sw.title = room.kind === 'other' ? 'Unclassified room' : `Reads as ${room.kind}`;
		const input = document.createElement('input');
		input.type = 'text';
		input.maxLength = LIMITS.label;
		input.value = room.named ? room.name : '';
		input.placeholder = room.name;
		input.setAttribute('aria-label', `Name for ${room.name}`);
		input.addEventListener('focus', () => {
			state.selection = { kind: 'room', x: room.cx, y: room.cy };
			state.hoverRoom = room.id;
			el.del.disabled = false;
			drawPlan();
		});
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') input.blur();
			if (e.key === 'Escape') {
				input.value = room.named ? room.name : '';
				input.blur();
			}
		});
		input.addEventListener('change', () => {
			const next = input.value.trim();
			if (next === (room.named ? room.name : '')) return;
			remember();
			renameRoom(state.plan, room, next);
			commit();
		});
		const area = document.createElement('span');
		area.className = 'fp-area';
		area.textContent = `${round(room.areaM2)} m²`;
		li.append(sw, input, area);
		li.addEventListener('pointerenter', () => {
			state.hoverRoom = room.id;
			drawPlan();
		});
		li.addEventListener('pointerleave', () => {
			state.hoverRoom = null;
			drawPlan();
		});
		el.rooms.append(li);
	}
}

function renderStats() {
	const s = planStats(state.plan, state.rooms);
	const parts = [
		`<span><b>${s.rooms}</b> room${s.rooms === 1 ? '' : 's'}</span>`,
		`<span><b>${round(s.areaM2)} m²</b> floor</span>`,
		`<span><b>${fmtM(s.widthM)} × ${fmtM(s.depthM)} m</b> footprint</span>`,
		`<span><b>${s.doors}</b> door${s.doors === 1 ? '' : 's'}</span>`,
		`<span><b>${s.windows}</b> window${s.windows === 1 ? '' : 's'}</span>`,
	];
	if (!state.plan.pxPerM) parts.push('<span class="fp-warn">Scale is a guess: calibrate it (C)</span>');
	else parts.push(`<span>Scale: ${SCALE_TEXT[state.plan.scaleSource] ? SCALE_TEXT[state.plan.scaleSource].toLowerCase() : 'known'}</span>`);
	el.stats.innerHTML = parts.join('');
}

function renderScale() {
	const p = state.plan;
	if (!p.pxPerM) {
		el.scale.dataset.kind = 'guess';
		el.scale.textContent = 'No scale found. Assuming the drawing spans about 12 m, so every measurement is a guess until you calibrate.';
		return;
	}
	delete el.scale.dataset.kind;
	el.scale.replaceChildren();
	const b = document.createElement('b');
	b.textContent = `${round(p.pxPerM)} px per metre`;
	el.scale.append(`${SCALE_TEXT[p.scaleSource] || 'Known scale'}: `, b, '.');
}

function renderShare() {
	const saved = state.saved && state.saved.version === state.version ? state.saved : null;
	el.share.hidden = !saved;
	el.save.textContent = saved ? 'Saved' : state.saved ? 'Save changes as a new link' : 'Save and share';
	if (saved) el.shareUrl.value = new URL(saved.url, location.origin).href;
	else if (state.saved && /[?&]p=/.test(location.search)) history.replaceState(null, '', location.pathname);
}

// ---------------------------------------------------------------------------
// 2D editor: view

const ctx = el.plan.getContext('2d');
let planCss = { w: 0, h: 0 };

function sizePlanCanvas() {
	const r = el.plan.getBoundingClientRect();
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	planCss = { w: r.width, h: r.height };
	el.plan.width = Math.max(1, Math.round(r.width * dpr));
	el.plan.height = Math.max(1, Math.round(r.height * dpr));
}

function fitView() {
	if (!state.plan) return;
	const p = state.plan;
	const b = state.image ? { minX: 0, minY: 0, maxX: p.width, maxY: p.height } : wallBounds(p);
	const pad = 28;
	const top = 34;
	const w = Math.max(1, b.maxX - b.minX);
	const h = Math.max(1, b.maxY - b.minY);
	const s = Math.min((planCss.w - pad * 2) / w, (planCss.h - pad - top) / h);
	state.view.s = s > 0 ? s : 1;
	state.view.ox = (planCss.w - w * state.view.s) / 2 - b.minX * state.view.s;
	state.view.oy = top + (planCss.h - top - pad - h * state.view.s) / 2 - b.minY * state.view.s;
	drawPlan();
}

function zoomAt(sx, sy, factor) {
	const v = state.view;
	const s = clamp(v.s * factor, 0.05, 40);
	const k = s / v.s;
	v.ox = sx - (sx - v.ox) * k;
	v.oy = sy - (sy - v.oy) * k;
	v.s = s;
	drawPlan();
}

function toPlan(e) {
	const r = el.plan.getBoundingClientRect();
	const sx = e.clientX - r.left;
	const sy = e.clientY - r.top;
	return { x: (sx - state.view.ox) / state.view.s, y: (sy - state.view.oy) / state.view.s, sx, sy };
}

// ---------------------------------------------------------------------------
// 2D editor: drawing

function cssVar(name, fallback) {
	return getComputedStyle(document.querySelector('.fp-page')).getPropertyValue(name).trim() || fallback;
}

let palette = null;
function readPalette() {
	palette = {
		wall: cssVar('--fp-wall', '#f2efe9'),
		sel: cssVar('--fp-sel', '#7cc4ff'),
		light: document.documentElement.dataset.theme === 'light',
	};
}

let drawQueued = false;
function drawPlan() {
	if (drawQueued) return;
	drawQueued = true;
	requestAnimationFrame(() => {
		drawQueued = false;
		paintPlan();
	});
}

function paintPlan() {
	const dpr = el.plan.width / Math.max(1, planCss.w);
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, el.plan.width, el.plan.height);
	const p = state.plan;
	if (!p) return;
	if (!palette) readPalette();
	const { s, ox, oy } = state.view;
	ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
	const px = 1 / s;
	const ppm = effectiveScale(p);

	if (state.image && state.showDrawing) {
		ctx.globalAlpha = palette.light ? 0.55 : 0.32;
		ctx.drawImage(state.image, 0, 0);
		ctx.globalAlpha = 1;
	} else {
		drawGrid(ppm, px);
	}

	const selRoom = selectedRoom();
	for (const r of state.rooms) {
		const hot = r.id === state.hoverRoom || (selRoom && selRoom.id === r.id) || (state.hover?.kind === 'room' && state.hover.room.id === r.id);
		ctx.beginPath();
		r.polygon.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
		ctx.closePath();
		ctx.fillStyle = KIND_COLORS[r.kind] || KIND_COLORS.other;
		ctx.globalAlpha = hot ? 0.42 : 0.17;
		ctx.fill();
		ctx.globalAlpha = 1;
		if (selRoom && selRoom.id === r.id) {
			ctx.strokeStyle = palette.sel;
			ctx.lineWidth = 2 * px;
			ctx.stroke();
		}
	}

	const sel = state.selection;
	const hov = state.hover;
	for (const w of p.walls) drawWall(w, px, sel?.kind === 'wall' && sel.id === w.id, hov?.kind === 'wall' && hov.wall.id === w.id);
	for (const o of p.openings) drawOpening(o, px, sel?.kind === 'opening' && sel.id === o.id, hov?.kind === 'opening' && hov.opening.id === o.id);

	drawRoomNames(px);

	if (sel?.kind === 'wall') {
		const w = p.walls.find((x) => x.id === sel.id);
		if (w) for (const [x, y] of [[w.x1, w.y1], [w.x2, w.y2]]) handle(x, y, px);
	}
	if (hov?.kind === 'ghost') drawOpening(hov.opening, px, false, true, true);
	if (state.draft) drawDraft(px, ppm);
	if (state.calib) drawCalib(px, ppm);
	if (state.snap) {
		ctx.strokeStyle = palette.sel;
		ctx.lineWidth = 1.5 * px;
		ctx.beginPath();
		ctx.arc(state.snap.x, state.snap.y, 6 * px, 0, Math.PI * 2);
		ctx.stroke();
	}
}

function drawGrid(ppm, px) {
	if (ppm * state.view.s < 6) return;
	const b = wallBounds(state.plan);
	const x0 = Math.floor(b.minX / ppm) * ppm - ppm;
	const y0 = Math.floor(b.minY / ppm) * ppm - ppm;
	ctx.strokeStyle = palette.light ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.05)';
	ctx.lineWidth = px;
	ctx.beginPath();
	for (let x = x0; x <= b.maxX + ppm; x += ppm) {
		ctx.moveTo(x, y0);
		ctx.lineTo(x, b.maxY + ppm);
	}
	for (let y = y0; y <= b.maxY + ppm; y += ppm) {
		ctx.moveTo(x0, y);
		ctx.lineTo(b.maxX + ppm, y);
	}
	ctx.stroke();
}

function drawWall(w, px, selected, hovered) {
	const len = wallLength(w);
	if (len < 0.5) return;
	const ux = (w.x2 - w.x1) / len;
	const uy = (w.y2 - w.y1) / len;
	const ext = w.t / 2;
	let cursor = -ext;
	const solid = [];
	for (const c of openingsOnWall(state.plan, w)) {
		if (c.s > cursor) solid.push([cursor, c.s]);
		cursor = Math.max(cursor, c.e);
	}
	if (len + ext > cursor) solid.push([cursor, len + ext]);
	ctx.lineCap = 'butt';
	ctx.lineWidth = Math.max(w.t, 2.5 * px);
	ctx.strokeStyle = selected ? palette.sel : hovered ? hoverColor() : palette.wall;
	ctx.beginPath();
	for (const [a, b] of solid) {
		ctx.moveTo(w.x1 + ux * a, w.y1 + uy * a);
		ctx.lineTo(w.x1 + ux * b, w.y1 + uy * b);
	}
	ctx.stroke();
}

const hoverColor = () => (palette.light ? '#4a6c8c' : '#c6dcef');

function hostWall(o) {
	let best = null;
	for (const w of state.plan.walls) {
		for (const c of openingsOnWall(state.plan, w)) {
			if (c.opening === o) {
				best = w;
				break;
			}
		}
		if (best) break;
	}
	return best;
}

function drawOpening(o, px, selected, hovered, ghost = false) {
	const len = Math.hypot(o.x2 - o.x1, o.y2 - o.y1);
	if (len < 0.5) return;
	const ux = (o.x2 - o.x1) / len;
	const uy = (o.y2 - o.y1) / len;
	const nx = -uy;
	const ny = ux;
	const t = (ghost ? null : hostWall(o))?.t || typicalThickness(state.plan);
	const color = selected ? palette.sel : hovered ? hoverColor() : palette.wall;
	ctx.strokeStyle = color;
	ctx.globalAlpha = ghost ? 0.6 : 1;
	if (o.type === 'door') {
		// Leaf at 90 degrees from the hinge, and the swing arc.
		ctx.lineWidth = Math.max(1.5 * px, t * 0.18);
		ctx.beginPath();
		ctx.moveTo(o.x1, o.y1);
		ctx.lineTo(o.x1 + nx * len, o.y1 + ny * len);
		ctx.stroke();
		ctx.lineWidth = 1 * px;
		ctx.setLineDash([4 * px, 3 * px]);
		const a0 = Math.atan2(ny, nx);
		const a1 = Math.atan2(uy, ux);
		ctx.beginPath();
		ctx.arc(o.x1, o.y1, len, a0, a1, angleCcw(a0, a1));
		ctx.stroke();
		ctx.setLineDash([]);
	} else {
		ctx.lineWidth = Math.max(1.2 * px, t * 0.12);
		ctx.beginPath();
		for (const off of [-t / 4, t / 4]) {
			ctx.moveTo(o.x1 + nx * off, o.y1 + ny * off);
			ctx.lineTo(o.x2 + nx * off, o.y2 + ny * off);
		}
		for (const [x, y] of [[o.x1, o.y1], [o.x2, o.y2]]) {
			ctx.moveTo(x - nx * (t / 2), y - ny * (t / 2));
			ctx.lineTo(x + nx * (t / 2), y + ny * (t / 2));
		}
		ctx.stroke();
		ctx.fillStyle = color;
		ctx.globalAlpha = (ghost ? 0.6 : 1) * 0.18;
		ctx.beginPath();
		ctx.moveTo(o.x1 - nx * (t / 4), o.y1 - ny * (t / 4));
		ctx.lineTo(o.x2 - nx * (t / 4), o.y2 - ny * (t / 4));
		ctx.lineTo(o.x2 + nx * (t / 4), o.y2 + ny * (t / 4));
		ctx.lineTo(o.x1 + nx * (t / 4), o.y1 + ny * (t / 4));
		ctx.closePath();
		ctx.fill();
	}
	ctx.globalAlpha = 1;
}

/** True when the short way from a0 to a1 runs counter-clockwise. */
function angleCcw(a0, a1) {
	let d = a1 - a0;
	while (d > Math.PI) d -= Math.PI * 2;
	while (d < -Math.PI) d += Math.PI * 2;
	return d < 0;
}

function drawRoomNames(px) {
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const halo = palette.light ? 'rgba(255,255,255,0.85)' : 'rgba(10,10,12,0.85)';
	for (const r of state.rooms) {
		const name = r.name;
		const area = `${round(r.areaM2)} m²`;
		ctx.font = `600 ${12 * px}px Inter, system-ui, sans-serif`;
		ctx.lineWidth = 3 * px;
		ctx.strokeStyle = halo;
		ctx.fillStyle = r.named ? palette.wall : palette.light ? '#666' : '#9a9a9a';
		ctx.strokeText(name, r.cx, r.cy - 7 * px);
		ctx.fillText(name, r.cx, r.cy - 7 * px);
		ctx.font = `${11 * px}px Inter, system-ui, sans-serif`;
		ctx.fillStyle = palette.light ? '#555' : '#b4b4b4';
		ctx.strokeText(area, r.cx, r.cy + 8 * px);
		ctx.fillText(area, r.cx, r.cy + 8 * px);
	}
}

function handle(x, y, px) {
	ctx.fillStyle = palette.light ? '#fff' : '#0e0e10';
	ctx.strokeStyle = palette.sel;
	ctx.lineWidth = 2 * px;
	ctx.beginPath();
	ctx.arc(x, y, 5 * px, 0, Math.PI * 2);
	ctx.fill();
	ctx.stroke();
}

function lengthTag(x1, y1, x2, y2, px, ppm) {
	const m = Math.hypot(x2 - x1, y2 - y1) / ppm;
	const text = `${fmtM(m)} m`;
	ctx.font = `600 ${11 * px}px Inter, system-ui, sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const mx = (x1 + x2) / 2;
	const my = (y1 + y2) / 2 - 12 * px;
	const w = ctx.measureText(text).width + 10 * px;
	ctx.fillStyle = palette.light ? 'rgba(255,255,255,0.92)' : 'rgba(10,10,12,0.88)';
	ctx.fillRect(mx - w / 2, my - 9 * px, w, 18 * px);
	ctx.fillStyle = palette.sel;
	ctx.fillText(text, mx, my);
}

function drawDraft(px, ppm) {
	const d = state.draft;
	const t = typicalThickness(state.plan);
	ctx.strokeStyle = palette.sel;
	ctx.lineCap = 'square';
	ctx.lineWidth = Math.max(t, 2 * px);
	ctx.globalAlpha = 0.85;
	ctx.beginPath();
	d.points.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
	ctx.stroke();
	ctx.globalAlpha = 1;
	const last = d.points[d.points.length - 1];
	if (d.hover) {
		ctx.setLineDash([6 * px, 4 * px]);
		ctx.lineWidth = Math.max(t * 0.6, 1.5 * px);
		ctx.beginPath();
		ctx.moveTo(last.x, last.y);
		ctx.lineTo(d.hover.x, d.hover.y);
		ctx.stroke();
		ctx.setLineDash([]);
		lengthTag(last.x, last.y, d.hover.x, d.hover.y, px, ppm);
	}
	for (const q of d.points) handle(q.x, q.y, px);
}

function drawCalib(px, ppm) {
	const c = state.calib;
	const b = c.b || c.hover;
	ctx.strokeStyle = '#f5c66b';
	ctx.lineWidth = 2 * px;
	ctx.setLineDash([6 * px, 4 * px]);
	if (b) {
		ctx.beginPath();
		ctx.moveTo(c.a.x, c.a.y);
		ctx.lineTo(b.x, b.y);
		ctx.stroke();
	}
	ctx.setLineDash([]);
	for (const q of [c.a, b].filter(Boolean)) {
		ctx.beginPath();
		ctx.arc(q.x, q.y, 5 * px, 0, Math.PI * 2);
		ctx.stroke();
	}
	if (b) {
		const len = Math.hypot(b.x - c.a.x, b.y - c.a.y);
		const text = state.plan.pxPerM ? `${fmtM(len / ppm)} m now` : `${Math.round(len)} px`;
		ctx.font = `600 ${11 * px}px Inter, system-ui, sans-serif`;
		ctx.textAlign = 'center';
		ctx.fillStyle = '#f5c66b';
		ctx.fillText(text, (c.a.x + b.x) / 2, (c.a.y + b.y) / 2 - 12 * px);
	}
}

// ---------------------------------------------------------------------------
// 2D editor: hit testing and snapping

function selectedRoom() {
	const sel = state.selection;
	if (sel?.kind !== 'room') return null;
	return state.rooms.find((r) => pointInPolygon(sel.x, sel.y, r.polygon)) || null;
}

function resolveSelection() {
	const sel = state.selection;
	if (!sel) return null;
	if (sel.kind === 'wall') return state.plan.walls.find((w) => w.id === sel.id) || null;
	if (sel.kind === 'opening') return state.plan.openings.find((o) => o.id === sel.id) || null;
	return selectedRoom();
}

function hitTest(p) {
	const tol = 7 / state.view.s;
	const sel = state.selection;
	if (sel?.kind === 'wall') {
		const w = state.plan.walls.find((x) => x.id === sel.id);
		if (w) {
			const r = 10 / state.view.s;
			if (Math.hypot(p.x - w.x1, p.y - w.y1) <= r) return { kind: 'end', wall: w, end: 1 };
			if (Math.hypot(p.x - w.x2, p.y - w.y2) <= r) return { kind: 'end', wall: w, end: 2 };
		}
	}
	let best = null;
	for (const o of state.plan.openings) {
		const d = pointToSegment(p.x, p.y, o.x1, o.y1, o.x2, o.y2).d;
		const reach = Math.max(tol, typicalThickness(state.plan) / 2);
		if (d <= reach && (!best || d < best.d)) best = { kind: 'opening', opening: o, d };
	}
	if (best) return best;
	for (const w of state.plan.walls) {
		const d = pointToSegment(p.x, p.y, w.x1, w.y1, w.x2, w.y2).d;
		if (d <= Math.max(tol, w.t / 2) && (!best || d < best.d)) best = { kind: 'wall', wall: w, d };
	}
	if (best) return best;
	const room = state.rooms.find((r) => pointInPolygon(p.x, p.y, r.polygon));
	return room ? { kind: 'room', room } : null;
}

/**
 * Snap a point for drawing: to a wall end, else (unless Shift) square to the
 * previous corner and onto a wall's centreline for a T-junction.
 */
function snapPoint(p, { from = null, skipEnds = new Set(), skipWalls = new Set(), extra = [] } = {}) {
	const tol = 10 / state.view.s;
	let best = null;
	const consider = (x, y) => {
		const d = Math.hypot(p.x - x, p.y - y);
		if (d <= tol && (!best || d < best.d)) best = { x, y, d };
	};
	for (const w of state.plan.walls) {
		if (!skipEnds.has(`${w.id}:1`)) consider(w.x1, w.y1);
		if (!skipEnds.has(`${w.id}:2`)) consider(w.x2, w.y2);
	}
	for (const q of extra) consider(q.x, q.y);
	if (best) return { x: best.x, y: best.y, snapped: true };
	if (state.shift) return { x: p.x, y: p.y, snapped: false };
	const q = { x: p.x, y: p.y, snapped: false };
	if (from) {
		const dx = q.x - from.x;
		const dy = q.y - from.y;
		const lock = Math.tan((8 * Math.PI) / 180);
		if (Math.abs(dy) <= Math.abs(dx) * lock) q.y = from.y;
		else if (Math.abs(dx) <= Math.abs(dy) * lock) q.x = from.x;
	}
	let onWall = null;
	for (const w of state.plan.walls) {
		if (skipWalls.has(w.id)) continue;
		const hit = pointToSegment(q.x, q.y, w.x1, w.y1, w.x2, w.y2);
		if (hit.d <= tol && (!onWall || hit.d < onWall.d)) onWall = hit;
	}
	if (onWall) return { x: onWall.x, y: onWall.y, snapped: true };
	return q;
}

// ---------------------------------------------------------------------------
// 2D editor: tools

function setTool(tool) {
	if (state.tool === 'wall' && tool !== 'wall') finishDraft();
	if (tool !== 'calibrate') cancelCalib();
	state.tool = tool;
	el.plan.dataset.tool = tool;
	for (const b of el.tools.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
	el.toolHint.textContent = TOOL_HINTS[tool] || '';
	state.hover = null;
	state.snap = null;
	drawPlan();
}

function finishDraft() {
	if (!state.draft) return;
	state.draft = null;
	state.snap = null;
	drawPlan();
}

function addDraftPoint(p) {
	const d = state.draft;
	if (!d) {
		state.draft = { points: [p], hover: null, added: 0 };
		drawPlan();
		return;
	}
	const last = d.points[d.points.length - 1];
	if (Math.hypot(p.x - last.x, p.y - last.y) < 4 / state.view.s) {
		finishDraft();
		return;
	}
	remember();
	state.plan.walls.push({ id: newId('w'), x1: last.x, y1: last.y, x2: p.x, y2: p.y, t: typicalThickness(state.plan) });
	d.points.push(p);
	d.added++;
	const first = d.points[0];
	const closed = d.points.length > 2 && Math.hypot(p.x - first.x, p.y - first.y) < 1e-6;
	if (closed) state.draft = null;
	commit();
}

function placeOpening(p, type) {
	const reach = Math.max(14 / state.view.s, typicalThickness(state.plan));
	const near = nearestWall(state.plan, p.x, p.y, reach);
	if (!near) {
		setStatus(`Click on a wall to place a ${type}.`, 'info');
		return;
	}
	const ppm = effectiveScale(state.plan);
	const o = openingOnWall(near.wall, near.hit.u, type, (type === 'door' ? DOOR_M : WINDOW_M) * ppm);
	if (!o) {
		setStatus(`That wall is too short for a ${type === 'door' ? '0.9 m door' : '1.2 m window'}.`, 'info');
		return;
	}
	remember();
	state.plan.openings.push(o);
	state.selection = { kind: 'opening', id: o.id };
	setStatus('');
	commit();
}

function ghostOpening(p, type) {
	const reach = Math.max(14 / state.view.s, typicalThickness(state.plan));
	const near = nearestWall(state.plan, p.x, p.y, reach);
	if (!near) return null;
	const o = openingOnWall(near.wall, near.hit.u, type, (type === 'door' ? DOOR_M : WINDOW_M) * effectiveScale(state.plan));
	return o ? { kind: 'ghost', opening: o } : null;
}

function deleteSelection() {
	const sel = state.selection;
	if (!sel) return;
	const p = state.plan;
	if (sel.kind === 'wall') {
		const w = p.walls.find((x) => x.id === sel.id);
		if (!w) return;
		remember();
		const on = new Set(openingsOnWall(p, w).map((c) => c.opening));
		p.openings = p.openings.filter((o) => !on.has(o));
		p.walls = p.walls.filter((x) => x !== w);
	} else if (sel.kind === 'opening') {
		remember();
		p.openings = p.openings.filter((o) => o.id !== sel.id);
	} else {
		const room = selectedRoom();
		if (!room || !room.named) return;
		remember();
		renameRoom(p, room, '');
	}
	state.selection = null;
	commit();
}

// Inline room naming on the plan canvas.
let nameEditor = null;
function editRoomName(room) {
	closeNameEditor(false);
	const input = document.createElement('input');
	input.type = 'text';
	input.className = 'fp-inline-name';
	input.maxLength = LIMITS.label;
	input.value = room.named ? room.name : '';
	input.placeholder = 'Room name';
	input.setAttribute('aria-label', `Name for ${room.name}`);
	input.style.left = `${el.plan.offsetLeft + room.cx * state.view.s + state.view.ox}px`;
	input.style.top = `${el.plan.offsetTop + room.cy * state.view.s + state.view.oy}px`;
	el.plan.parentElement.append(input);
	nameEditor = { input, room };
	input.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') closeNameEditor(true);
		else if (e.key === 'Escape') closeNameEditor(false);
		e.stopPropagation();
	});
	input.addEventListener('blur', () => closeNameEditor(true));
	requestAnimationFrame(() => {
		input.focus();
		input.select();
	});
}

function closeNameEditor(apply) {
	if (!nameEditor) return;
	const { input, room } = nameEditor;
	nameEditor = null;
	const next = input.value.trim();
	input.remove();
	if (apply && next !== (room.named ? room.name : '')) {
		remember();
		renameRoom(state.plan, room, next);
		commit();
	}
	el.plan.focus({ preventScroll: true });
}

// Calibration
function cancelCalib() {
	state.calib = null;
	el.calibrate.hidden = true;
	drawPlan();
}

function openCalibForm() {
	const c = state.calib;
	const len = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
	el.calibrate.hidden = false;
	el.calLen.value = state.plan.pxPerM ? round(len / state.plan.pxPerM, 2) : '';
	requestAnimationFrame(() => {
		el.calLen.focus();
		el.calLen.select();
	});
}

function applyCalib() {
	const c = state.calib;
	const v = Number(el.calLen.value);
	if (!c?.b || !(v > 0)) {
		el.calLen.focus();
		return;
	}
	const metres = el.calUnit.value === 'ft' ? v * 0.3048 : v;
	const len = Math.hypot(c.b.x - c.a.x, c.b.y - c.a.y);
	const ppm = len / metres;
	if (!(ppm > 0.5 && ppm < 10000)) {
		setStatus('That length gives an impossible scale. Check the number and the unit.', 'error');
		return;
	}
	remember();
	state.plan.pxPerM = ppm;
	state.plan.scaleSource = 'calibrated';
	cancelCalib();
	setTool('select');
	setStatus(`Scale set: ${round(ppm)} px per metre. Areas and the 3D model now use real measurements.`, 'success');
	commit({ refit: true });
}

// ---------------------------------------------------------------------------
// 2D editor: pointer input

function startDrag(hit, p) {
	const plan = state.plan;
	const moves = [];
	const tolFor = (w) => Math.max(2, w.t / 2);
	if (hit.kind === 'end') {
		const w = hit.wall;
		const x = hit.end === 1 ? w.x1 : w.x2;
		const y = hit.end === 1 ? w.y1 : w.y2;
		const tol = tolFor(w);
		for (const o of plan.walls) {
			if (Math.hypot(o.x1 - x, o.y1 - y) <= tol) moves.push({ wall: o, end: 1 });
			if (Math.hypot(o.x2 - x, o.y2 - y) <= tol) moves.push({ wall: o, end: 2 });
		}
	} else if (hit.kind === 'wall') {
		const w = hit.wall;
		const tol = tolFor(w);
		moves.push({ wall: w, end: 1 }, { wall: w, end: 2 });
		for (const o of plan.walls) {
			if (o === w) continue;
			// Corners that share an end, and T-junction stems that end on this wall, stay attached.
			for (const end of [1, 2]) {
				const ex = end === 1 ? o.x1 : o.x2;
				const ey = end === 1 ? o.y1 : o.y2;
				if (pointToSegment(ex, ey, w.x1, w.y1, w.x2, w.y2).d <= tol) moves.push({ wall: o, end });
			}
		}
	}
	// Remember each affected wall's openings as distances along it.
	const walls = new Map();
	for (const m of moves) {
		if (!walls.has(m.wall)) {
			walls.set(m.wall, {
				wall: m.wall,
				ends: new Set(),
				x1: m.wall.x1,
				y1: m.wall.y1,
				x2: m.wall.x2,
				y2: m.wall.y2,
				len: wallLength(m.wall),
				cuts: openingsOnWall(plan, m.wall).map((c) => ({ ...c, o0: { ...c.opening } })),
			});
		}
		walls.get(m.wall).ends.add(m.end);
	}
	state.drag = {
		kind: hit.kind,
		hit,
		start: p,
		moved: false,
		moves: moves.map((m) => ({ ...m, x0: m.end === 1 ? m.wall.x1 : m.wall.x2, y0: m.end === 1 ? m.wall.y1 : m.wall.y2 })),
		walls: [...walls.values()],
		opening: hit.kind === 'opening' ? { o: hit.opening, o0: { ...hit.opening }, host: hostWall(hit.opening) } : null,
	};
}

function dragTo(p) {
	const d = state.drag;
	if (!d.moved) {
		if (Math.hypot(p.sx - d.start.sx, p.sy - d.start.sy) < 3) return;
		d.moved = true;
		remember();
	}
	if (d.kind === 'end') {
		const skipEnds = new Set(d.moves.map((m) => `${m.wall.id}:${m.end}`));
		const anchorWall = d.hit.wall;
		const fixed = d.hit.end === 1 ? { x: anchorWall.x2, y: anchorWall.y2 } : { x: anchorWall.x1, y: anchorWall.y1 };
		const q = snapPoint(p, { from: fixed, skipEnds, skipWalls: new Set(d.moves.map((m) => m.wall.id)) });
		state.snap = q.snapped ? q : null;
		for (const m of d.moves) setEnd(m.wall, m.end, q.x, q.y);
	} else if (d.kind === 'wall') {
		let dx = p.x - d.start.x;
		let dy = p.y - d.start.y;
		// Move a wall across its own direction only, so it slides like a real wall.
		const w = d.hit.wall;
		const len = wallLength(w) || 1;
		const nx = -(w.y2 - w.y1) / len;
		const ny = (w.x2 - w.x1) / len;
		if (!state.shift) {
			const k = dx * nx + dy * ny;
			dx = nx * k;
			dy = ny * k;
		}
		for (const m of d.moves) {
			if (m.wall === w) setEnd(m.wall, m.end, m.x0 + dx, m.y0 + dy);
			else {
				// An attached end follows the wall's move, sliding along its own wall.
				setEnd(m.wall, m.end, m.x0 + dx, m.y0 + dy);
			}
		}
	} else if (d.kind === 'opening') {
		const { o, o0, host } = d.opening;
		if (!host) return;
		const len = wallLength(host);
		const ux = (host.x2 - host.x1) / len;
		const uy = (host.y2 - host.y1) / len;
		const width = Math.hypot(o0.x2 - o0.x1, o0.y2 - o0.y1);
		const startU = (d.start.x - host.x1) * ux + (d.start.y - host.y1) * uy;
		const nowU = (p.x - host.x1) * ux + (p.y - host.y1) * uy;
		const s0 = (o0.x1 - host.x1) * ux + (o0.y1 - host.y1) * uy;
		const s = clamp(s0 + nowU - startU, host.t / 2, len - host.t / 2 - width);
		o.x1 = host.x1 + ux * s;
		o.y1 = host.y1 + uy * s;
		o.x2 = host.x1 + ux * (s + width);
		o.y2 = host.y1 + uy * (s + width);
	}
	if (d.walls.length) reseatOpenings(d);
	drawPlan();
}

function setEnd(w, end, x, y) {
	if (end === 1) {
		w.x1 = x;
		w.y1 = y;
	} else {
		w.x2 = x;
		w.y2 = y;
	}
}

/** Keep doors and windows on walls whose ends moved, at the same distance from the end that stayed put. */
function reseatOpenings(d) {
	for (const rec of d.walls) {
		if (!rec.cuts.length) continue;
		const w = rec.wall;
		const len = wallLength(w);
		if (len < 1) continue;
		const ux = (w.x2 - w.x1) / len;
		const uy = (w.y2 - w.y1) / len;
		const both = rec.ends.has(1) && rec.ends.has(2);
		for (const c of rec.cuts) {
			const width = c.e - c.s;
			let s;
			if (both) s = c.s * (len / rec.len);
			else if (rec.ends.has(1)) s = len - (rec.len - c.s);
			else s = c.s;
			s = clamp(s, Math.min(w.t / 2, len / 2), Math.max(w.t / 2, len - w.t / 2 - width));
			// Keep the opening's original direction along the wall.
			const forward = (c.o0.x2 - c.o0.x1) * (rec.x2 - rec.x1) + (c.o0.y2 - c.o0.y1) * (rec.y2 - rec.y1) >= 0;
			const a = { x: w.x1 + ux * s, y: w.y1 + uy * s };
			const b = { x: w.x1 + ux * (s + width), y: w.y1 + uy * (s + width) };
			const [p1, p2] = forward ? [a, b] : [b, a];
			Object.assign(c.opening, { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
		}
	}
}

function onPointerDown(e) {
	if (!state.plan) return;
	el.plan.focus({ preventScroll: true });
	el.plan.setPointerCapture(e.pointerId);
	const p = toPlan(e);
	state.pointers.set(e.pointerId, p);
	if (state.pointers.size === 2) {
		const [a, b] = [...state.pointers.values()];
		state.pinch = { d: Math.hypot(a.sx - b.sx, a.sy - b.sy), mx: (a.sx + b.sx) / 2, my: (a.sy + b.sy) / 2 };
		if (state.drag?.moved) commit();
		state.drag = null;
		return;
	}
	if (e.button === 1 || e.button === 2 || state.space) {
		state.drag = { kind: 'pan', start: p, last: p, moved: false };
		el.plan.classList.add('is-panning');
		return;
	}
	if (e.button !== 0) return;
	const tool = state.tool;
	if (tool === 'select') {
		const hit = hitTest(p);
		if (hit && hit.kind !== 'room') {
			state.selection = hit.kind === 'end' ? { kind: 'wall', id: hit.wall.id } : hit.kind === 'wall' ? { kind: 'wall', id: hit.wall.id } : { kind: 'opening', id: hit.opening.id };
			el.del.disabled = false;
			startDrag(hit, p);
			renderRooms();
			drawPlan();
			return;
		}
		state.drag = { kind: 'pan', start: p, last: p, moved: false, room: hit?.room || null };
		el.plan.classList.add('is-panning');
		return;
	}
	if (tool === 'wall') {
		const last = state.draft?.points[state.draft.points.length - 1] || null;
		const q = snapPoint(p, { from: last, extra: state.draft ? [state.draft.points[0]] : [] });
		addDraftPoint({ x: q.x, y: q.y });
		return;
	}
	if (tool === 'door' || tool === 'window') {
		placeOpening(p, tool);
		state.hover = null;
		return;
	}
	if (tool === 'label') {
		const room = state.rooms.find((r) => pointInPolygon(p.x, p.y, r.polygon));
		if (room) editRoomName(room);
		else setStatus('Click inside a closed room to name it. Rooms close when walls, doors and windows surround a space.', 'info');
		return;
	}
	if (tool === 'calibrate') {
		const q = snapPoint(p, { from: state.calib?.a || null });
		if (!state.calib || state.calib.b) {
			state.calib = { a: { x: q.x, y: q.y }, b: null, hover: null };
			el.calibrate.hidden = true;
			state.drag = { kind: 'calib', start: p, moved: false };
		} else {
			state.calib.b = { x: q.x, y: q.y };
			openCalibForm();
		}
		drawPlan();
	}
}

function onPointerMove(e) {
	if (!state.plan) return;
	const p = toPlan(e);
	state.cursor = p;
	if (state.pointers.has(e.pointerId)) state.pointers.set(e.pointerId, p);
	if (state.pinch && state.pointers.size === 2) {
		const [a, b] = [...state.pointers.values()];
		const d = Math.hypot(a.sx - b.sx, a.sy - b.sy);
		const mx = (a.sx + b.sx) / 2;
		const my = (a.sy + b.sy) / 2;
		state.view.ox += mx - state.pinch.mx;
		state.view.oy += my - state.pinch.my;
		zoomAt(mx, my, d / Math.max(1, state.pinch.d));
		state.pinch = { d, mx, my };
		return;
	}
	const d = state.drag;
	if (d) {
		if (d.kind === 'pan') {
			if (!d.moved && Math.hypot(p.sx - d.start.sx, p.sy - d.start.sy) >= 3) d.moved = true;
			state.view.ox += p.sx - d.last.sx;
			state.view.oy += p.sy - d.last.sy;
			d.last = { ...p, x: (p.sx - state.view.ox) / state.view.s, y: (p.sy - state.view.oy) / state.view.s };
			drawPlan();
			return;
		}
		if (d.kind === 'calib') {
			if (!d.moved && Math.hypot(p.sx - d.start.sx, p.sy - d.start.sy) >= 6) d.moved = true;
			const q = snapPoint(p, { from: state.calib.a });
			state.calib.hover = q;
			state.snap = q.snapped ? q : null;
			drawPlan();
			return;
		}
		dragTo(p);
		return;
	}
	// Hover previews.
	const tool = state.tool;
	if (tool === 'select') {
		const hit = hitTest(p);
		const same = hit?.kind === state.hover?.kind && (hit?.wall || hit?.opening || hit?.room)?.id === (state.hover?.wall || state.hover?.opening || state.hover?.room)?.id;
		if (!same) {
			state.hover = hit;
			drawPlan();
		}
	} else if (tool === 'wall') {
		if (state.draft) {
			const last = state.draft.points[state.draft.points.length - 1];
			const q = snapPoint(p, { from: last, extra: [state.draft.points[0]] });
			state.draft.hover = q;
			state.snap = q.snapped ? q : null;
		} else {
			const q = snapPoint(p);
			state.snap = q.snapped ? q : null;
		}
		drawPlan();
	} else if (tool === 'door' || tool === 'window') {
		state.hover = ghostOpening(p, tool);
		drawPlan();
	} else if (tool === 'calibrate' && state.calib && !state.calib.b) {
		const q = snapPoint(p, { from: state.calib.a });
		state.calib.hover = q;
		state.snap = q.snapped ? q : null;
		drawPlan();
	} else if (tool === 'calibrate') {
		const q = snapPoint(p);
		state.snap = q.snapped ? q : null;
		drawPlan();
	}
}

function onPointerUp(e) {
	if (!state.plan) return;
	state.pointers.delete(e.pointerId);
	if (state.pointers.size < 2) state.pinch = null;
	const d = state.drag;
	state.drag = null;
	el.plan.classList.remove('is-panning');
	state.snap = null;
	if (!d) return;
	if (d.kind === 'pan') {
		if (!d.moved && state.tool === 'select') {
			state.selection = d.room ? { kind: 'room', x: d.room.cx, y: d.room.cy } : null;
			el.del.disabled = !state.selection;
			renderRooms();
		}
		drawPlan();
		return;
	}
	if (d.kind === 'calib') {
		// Press, drag, release sets both ends at once; a plain click waits for the second click.
		if (d.moved && state.calib?.hover) {
			state.calib.b = { x: state.calib.hover.x, y: state.calib.hover.y };
			openCalibForm();
		}
		drawPlan();
		return;
	}
	if (d.moved) commit();
	else drawPlan();
}

function onWheel(e) {
	if (!state.plan) return;
	e.preventDefault();
	const r = el.plan.getBoundingClientRect();
	const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
	zoomAt(e.clientX - r.left, e.clientY - r.top, factor);
}

function onDoubleClick(e) {
	if (!state.plan) return;
	if (state.tool === 'wall') {
		finishDraft();
		return;
	}
	if (state.tool === 'select') {
		const p = toPlan(e);
		const room = state.rooms.find((r) => pointInPolygon(p.x, p.y, r.polygon));
		const hit = hitTest(p);
		if (room && (!hit || hit.kind === 'room')) editRoomName(room);
	}
}

// ---------------------------------------------------------------------------
// 3D

const three = {
	ok: false,
	tried: false,
	renderer: null,
	labelRenderer: null,
	scene: null,
	camera: null,
	controls: null,
	sun: null,
	root: null,
	built: null,
	labels: [],
	showLabels: true,
	cutaway: false,
	furnish: true,
	furniture: null,
	obstacles: [],
	furnishGen: 0,
	walking: false,
	locked: false,
	yaw: 0,
	pitch: 0,
	keys: new Set(),
	saved: null,
	dirty: true,
	timer: 0,
	lastTick: 0,
	look: null,
};

function ensure3D() {
	if (three.tried) return three.ok;
	three.tried = true;
	try {
		const renderer = createRenderer({ antialias: true, alpha: true });
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = THREE.PCFShadowMap;
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		renderer.toneMappingExposure = EXPOSURE.stage;
		renderer.outputColorSpace = THREE.SRGBColorSpace;
		el.view3d.append(renderer.domElement);
		renderer.domElement.setAttribute('aria-label', '3D model of the floor plan');
		renderer.domElement.tabIndex = 0;

		const labelRenderer = new CSS2DRenderer();
		Object.assign(labelRenderer.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
		el.view3d.append(labelRenderer.domElement);

		const scene = new THREE.Scene();
		const pmrem = new THREE.PMREMGenerator(renderer);
		scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
		pmrem.dispose();
		scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3530, 0.55));
		const sun = new THREE.DirectionalLight(0xffffff, 1.6);
		sun.position.set(8, 14, 6);
		sun.castShadow = true;
		sun.shadow.mapSize.set(2048, 2048);
		sun.shadow.bias = -0.0004;
		sun.shadow.normalBias = 0.02;
		scene.add(sun, sun.target);

		const camera = new THREE.PerspectiveCamera(LENS.standard, 1, 0.05, 500);
		camera.rotation.order = 'YXZ';
		const controls = new OrbitControls(camera, renderer.domElement);
		controls.enableDamping = true;
		controls.dampingFactor = ORBIT.dampingFactor;
		controls.maxPolarAngle = Math.PI / 2 - 0.04;
		controls.addEventListener('change', () => (three.dirty = true));

		Object.assign(three, { ok: true, renderer, labelRenderer, scene, camera, controls, sun });
		new ResizeObserver(size3D).observe(el.view3d);
		size3D();
		bindWalkInput();
		renderer.setAnimationLoop(tick);
	} catch (err) {
		console.warn('[floor-plan-to-3d] 3D preview unavailable:', err?.message || err);
		const p = document.createElement('p');
		p.className = 'fp-note';
		p.style.padding = '48px 20px';
		p.style.textAlign = 'center';
		p.textContent = 'The 3D preview needs WebGL, which this browser has turned off. You can still edit the plan and download the GLB.';
		el.view3d.append(p);
	}
	return three.ok;
}

function size3D() {
	if (!three.ok) return;
	const r = el.view3d.getBoundingClientRect();
	const w = Math.max(1, r.width);
	const h = Math.max(1, r.height);
	three.renderer.setSize(w, h, false);
	three.labelRenderer.setSize(w, h);
	three.camera.aspect = w / h;
	three.camera.updateProjectionMatrix();
	three.dirty = true;
}

function schedule3D(refit) {
	clearTimeout(three.timer);
	if (refit) {
		rebuild3D(true);
		return;
	}
	three.timer = setTimeout(() => rebuild3D(false), 150);
}

function disposeTree(root) {
	root.traverse((o) => {
		if (o.geometry) o.geometry.dispose();
		if (o.material) for (const m of [].concat(o.material)) m.dispose();
	});
}

function rebuild3D(refit) {
	if (!three.ok || !state.plan) return;
	if (three.root) {
		three.scene.remove(three.root);
		disposeTree(three.root);
	}
	for (const l of three.labels) three.scene.remove(l);
	three.labels = [];
	const H = three.cutaway && !three.walking ? Math.min(CUTAWAY_M, state.plan.wallHeight) : state.plan.wallHeight;
	const built = buildPlan3D(state.plan, state.rooms, { wallHeight: H });
	three.built = built;
	three.root = built.group;
	three.scene.add(built.group);
	for (const r of state.rooms) {
		const div = document.createElement('div');
		div.className = 'fp-room-label';
		div.textContent = r.name;
		const small = document.createElement('small');
		small.textContent = `${round(r.areaM2)} m²`;
		div.append(small);
		const label = new CSS2DObject(div);
		label.position.set((r.cx - built.center.x) / built.ppm, 0.05, (r.cy - built.center.y) / built.ppm);
		label.visible = three.showLabels && !three.walking;
		three.scene.add(label);
		three.labels.push(label);
	}
	const span = Math.max(built.size.x, built.size.z, 4);
	const sh = three.sun.shadow.camera;
	sh.left = sh.bottom = -span * 0.75;
	sh.right = sh.top = span * 0.75;
	sh.near = 0.5;
	sh.far = span * 4;
	sh.updateProjectionMatrix();
	three.sun.position.set(span * 0.5, span * 1.1, span * 0.35);
	if (refit) frameCamera(built);
	three.dirty = true;
	refurnish();
}

// Furniture ------------------------------------------------------------------

// The furniture set is the published sample home's (data/homes/two-bed-apartment): one real
// model per role, resolved from the asset catalog by the builder CLI. The layout itself is
// computed for this plan, room by room, from each room's kind and doors.
const FURNITURE_HOME = 'two-bed-apartment';
let furnitureSet = null;

function loadFurnitureSet() {
	if (!furnitureSet) {
		furnitureSet = fetch(`/api/homes?plan=${FURNITURE_HOME}`)
			.then((r) => {
				if (!r.ok) throw new Error(`the furniture list answered ${r.status}`);
				return r.json();
			})
			.then((home) => {
				if (!Array.isArray(home.furniture) || !home.furniture.length) throw new Error('the furniture list is empty');
				return home.furniture;
			})
			.catch((err) => {
				furnitureSet = null;
				throw err;
			});
	}
	return furnitureSet;
}

// Placed models are clones that share geometry and materials with the loader cache, so only the
// procedural pieces (cabinet runs, taps) are disposed here.
function disposeFurniture(group) {
	group.traverse((o) => {
		if (o.userData.procedural) disposeTree(o);
	});
}

function clearFurniture() {
	if (three.furniture) {
		three.scene.remove(three.furniture);
		disposeFurniture(three.furniture);
	}
	three.furniture = null;
	three.obstacles = [];
	three.dirty = true;
}

function setFurnishNote(text, kind = 'info') {
	el.furnishNote.textContent = text;
	el.furnishNote.dataset.kind = kind;
}

async function refurnish() {
	const gen = ++three.furnishGen;
	if (!three.furnish || !three.built || !state.plan) {
		clearFurniture();
		setFurnishNote('');
		return;
	}
	el.furnish.setAttribute('aria-busy', 'true');
	if (!three.furniture) setFurnishNote('Placing furniture…');
	try {
		const furniture = await loadFurnitureSet();
		if (gen !== three.furnishGen) return;
		const f = await furnishHouse({ plan: state.plan, rooms: state.rooms, built: three.built, furniture });
		if (gen !== three.furnishGen) {
			disposeFurniture(f.group);
			return;
		}
		clearFurniture();
		three.furniture = f.group;
		three.obstacles = f.obstacles;
		three.scene.add(f.group);
		three.dirty = true;
		if (f.skipped.length) console.info('[floor-plan] furniture not placed:', f.skipped);
		const named = state.rooms.filter((r) => r.kind && r.kind !== 'other').length;
		const failed = f.skipped.filter((why) => why.includes('failed to load')).length;
		const unfit = f.skipped.length - failed;
		const extra = [unfit && `${unfit} left out where they did not fit`, failed && `${failed} model${failed === 1 ? '' : 's'} could not load`].filter(Boolean);
		if (f.placed) setFurnishNote(`${f.placed} piece${f.placed === 1 ? '' : 's'} placed${extra.length ? `, ${extra.join(', ')}` : ''}.`);
		else if (!named) setFurnishNote('Name the rooms (Bedroom, Kitchen, Bath, Living) and each gets its furniture.');
		else setFurnishNote('No furniture fits these rooms yet. Larger rooms or more wall space make room for it.');
	} catch (err) {
		if (gen !== three.furnishGen) return;
		setFurnishNote(`Furniture could not load (${err?.message || err}). The house is complete; press Furniture twice to retry.`, 'error');
	} finally {
		if (gen === three.furnishGen) el.furnish.removeAttribute('aria-busy');
	}
}

function setFurnish(on) {
	three.furnish = on;
	el.furnish.setAttribute('aria-pressed', String(on));
	refurnish();
}

function walkColliders() {
	return three.obstacles.length ? [...three.built.colliders, ...three.obstacles] : three.built.colliders;
}

function frameCamera(built) {
	const span = Math.max(built.size.x, built.size.z, 4);
	const c = three.camera;
	c.far = span * 30;
	c.updateProjectionMatrix();
	if (three.walking) return;
	c.position.set(span * 0.42, span * 0.95, span * 0.82);
	three.controls.target.set(0, 0, 0);
	three.controls.minDistance = 1;
	three.controls.maxDistance = span * 4;
	three.controls.update();
}

function tick(time) {
	const dt = three.lastTick ? Math.min((time - three.lastTick) / 1000, 0.05) : 0;
	three.lastTick = time;
	let changed = false;
	if (three.walking) changed = walkStep(dt);
	else if (three.controls.update()) changed = true;
	if (changed || three.dirty) {
		three.renderer.render(three.scene, three.camera);
		three.labelRenderer.render(three.scene, three.camera);
		three.dirty = false;
	}
}

function setCutaway(on) {
	three.cutaway = on;
	el.cutaway.setAttribute('aria-pressed', String(on));
	rebuild3D(false);
}

function setLabels(on) {
	three.showLabels = on;
	el.labels.setAttribute('aria-pressed', String(on));
	for (const l of three.labels) l.visible = on && !three.walking;
	three.dirty = true;
}

// Walk-through ---------------------------------------------------------------

function walkStart() {
	const b = three.built;
	const toWorld = (r) => ({ x: (r.cx - b.center.x) / b.ppm, z: (r.cy - b.center.y) / b.ppm });
	const rooms = state.rooms;
	const pick = rooms.find((r) => pointInPolygon(r.cx, r.cy, r.polygon)) || rooms[0];
	const start = pick ? toWorld(pick) : { x: 0, z: 0 };
	const fixed = collide(start.x, start.z, WALKER_R, walkColliders());
	// Face the longest view across the room: towards the farthest polygon corner.
	let yaw = 0;
	if (pick) {
		let far = null;
		for (const [px, py] of pick.polygon) {
			const q = { x: (px - b.center.x) / b.ppm, z: (py - b.center.y) / b.ppm };
			const d = Math.hypot(q.x - fixed.x, q.z - fixed.z);
			if (!far || d > far.d) far = { ...q, d };
		}
		if (far) yaw = Math.atan2(-(far.x - fixed.x), -(far.z - fixed.z));
	}
	return { x: fixed.x, z: fixed.z, yaw };
}

function startWalk() {
	if (!three.ok || three.walking || !state.plan?.walls.length) return;
	three.walking = true;
	three.saved = { pos: three.camera.position.clone(), target: three.controls.target.clone() };
	three.controls.enabled = false;
	rebuild3D(false);
	const s = walkStart();
	three.yaw = s.yaw;
	three.pitch = -0.05;
	three.camera.position.set(s.x, EYE_M, s.z);
	applyLook();
	el.walk.textContent = 'Stop walking';
	el.walkHint.hidden = false;
	el.viewHint.textContent = 'Walking. Esc to stop.';
	for (const l of three.labels) l.visible = false;
	if (window.matchMedia('(pointer: fine)').matches) {
		try {
			const req = three.renderer.domElement.requestPointerLock();
			if (req?.catch) req.catch(() => {});
		} catch {
			// Pointer lock is refused in some embeds: drag to look instead.
		}
	}
	three.renderer.domElement.focus({ preventScroll: true });
	three.dirty = true;
}

function stopWalk() {
	if (!three.walking) return;
	three.walking = false;
	three.keys.clear();
	if (document.pointerLockElement === three.renderer.domElement) document.exitPointerLock();
	three.locked = false;
	three.camera.position.copy(three.saved.pos);
	three.controls.target.copy(three.saved.target);
	three.controls.enabled = true;
	three.camera.lookAt(three.saved.target);
	three.controls.update();
	el.walk.textContent = 'Walk through';
	el.walkHint.hidden = true;
	el.viewHint.textContent = 'Drag to orbit, scroll to zoom.';
	rebuild3D(false);
}

function applyLook() {
	three.camera.rotation.set(three.pitch, three.yaw, 0, 'YXZ');
	three.dirty = true;
}

function walkStep(dt) {
	const k = three.keys;
	const fwd = (k.has('f') ? 1 : 0) - (k.has('b') ? 1 : 0);
	const side = (k.has('r') ? 1 : 0) - (k.has('l') ? 1 : 0);
	if (!fwd && !side) return false;
	const speed = (k.has('fast') ? 2.8 : 1.4) * dt;
	const sin = Math.sin(three.yaw);
	const cos = Math.cos(three.yaw);
	let dx = (-sin * fwd + cos * side) * speed;
	let dz = (-cos * fwd - sin * side) * speed;
	const n = Math.hypot(dx, dz);
	if (fwd && side) {
		dx *= speed / n;
		dz *= speed / n;
	}
	// Sub-steps so a fast walker never tunnels through a thin wall.
	const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
	let { x, z } = three.camera.position;
	for (let i = 0; i < steps; i++) {
		const q = collide(x + dx / steps, z + dz / steps, WALKER_R, walkColliders());
		x = q.x;
		z = q.z;
	}
	three.camera.position.x = x;
	three.camera.position.z = z;
	return true;
}

const WALK_KEYS = {
	KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', ShiftLeft: 'fast', ShiftRight: 'fast',
};

function bindWalkInput() {
	const canvas = three.renderer.domElement;
	document.addEventListener('pointerlockchange', () => {
		if (document.pointerLockElement === canvas) three.locked = true;
		else if (three.locked) {
			three.locked = false;
			stopWalk();
		}
	});
	document.addEventListener('mousemove', (e) => {
		if (!three.walking || !three.locked) return;
		three.yaw -= e.movementX * 0.0022;
		three.pitch = clamp(three.pitch - e.movementY * 0.0022, -1.35, 1.35);
		applyLook();
	});
	// Drag to look when the pointer is not locked (touch, embeds).
	canvas.addEventListener('pointerdown', (e) => {
		if (!three.walking || three.locked) return;
		three.look = { x: e.clientX, y: e.clientY, id: e.pointerId };
		canvas.setPointerCapture(e.pointerId);
	});
	canvas.addEventListener('pointermove', (e) => {
		const l = three.look;
		if (!l || l.id !== e.pointerId) return;
		three.yaw += (e.clientX - l.x) * 0.005;
		three.pitch = clamp(three.pitch + (e.clientY - l.y) * 0.005, -1.35, 1.35);
		l.x = e.clientX;
		l.y = e.clientY;
		applyLook();
	});
	const endLook = () => (three.look = null);
	canvas.addEventListener('pointerup', endLook);
	canvas.addEventListener('pointercancel', endLook);
	for (const b of el.walkPad.querySelectorAll('[data-move]')) {
		const key = b.dataset.move;
		b.addEventListener('pointerdown', (e) => {
			e.preventDefault();
			three.keys.add(key);
		});
		for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => three.keys.delete(key));
	}
}

// ---------------------------------------------------------------------------
// Exports

async function exportGlb() {
	const built = buildPlan3D(state.plan, state.rooms);
	try {
		return await new GLTFExporter().parseAsync(built.group, { binary: true });
	} finally {
		disposeTree(built.group);
	}
}

async function withBusy(button, label, fn) {
	const before = button.textContent;
	button.disabled = true;
	button.textContent = label;
	try {
		return await fn();
	} finally {
		button.textContent = before;
		button.disabled = false;
		updateButtons();
		renderShare();
	}
}

async function downloadGlb() {
	await withBusy(el.glb, 'Exporting…', async () => {
		try {
			const buf = await exportGlb();
			const url = URL.createObjectURL(new Blob([buf], { type: 'model/gltf-binary' }));
			const a = document.createElement('a');
			a.href = url;
			a.download = `${slugify(state.plan.name)}.glb`;
			document.body.append(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(url), 10_000);
			setStatus(`Downloaded ${a.download} (${(buf.byteLength / 1024 / 1024).toFixed(2)} MB).`, 'success');
		} catch (err) {
			setStatus(`The GLB could not be exported: ${err?.message || err}`, 'error');
		}
	});
}

async function openInScene() {
	await withBusy(el.scene, 'Opening…', async () => {
		try {
			const glb = await exportGlb();
			await putSceneHandoff({ glb, name: state.plan.name, source: { label: 'Floor Plan to 3D', path: '/floor-plan-to-3d' } });
			window.location.assign('/scene?handoff=1');
		} catch (err) {
			setStatus(`Could not hand the model to Scene Studio: ${err?.message || err}. Download the GLB and drop it into /scene instead.`, 'error');
		}
	});
}

function blobToBase64(blob) {
	return new Promise((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(String(r.result).split(',')[1] || '');
		r.onerror = () => reject(r.error || new Error('Could not read the model.'));
		r.readAsDataURL(blob);
	});
}

class SignInRequired extends UserError {}

function save() {
	if (state.saving) return state.saving;
	const version = state.version;
	state.saving = (async () => {
		let plan;
		try {
			plan = validatePlan(state.plan);
		} catch (err) {
			throw new UserError(err.message);
		}
		const glb = await exportGlb();
		const body = JSON.stringify({ plan, glb: await blobToBase64(new Blob([glb])) });
		let res;
		try {
			res = await fetch('/api/floorplan?action=save', {
				method: 'POST',
				credentials: 'include',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body,
			});
		} catch {
			throw new UserError('Could not reach three.ws. Check your connection and try again.');
		}
		const data = await res.json().catch(() => ({}));
		if (res.status === 401) throw new SignInRequired(data.message || 'Sign in to save and share a floor plan. A three.ws account is free.');
		if (!res.ok) throw new UserError(data.error_description || data.message || `Saving failed (${res.status}). Try again.`);
		state.saved = { ...data, version };
		if (version === state.version) history.replaceState(null, '', data.url);
		return state.saved;
	})().finally(() => {
		state.saving = null;
	});
	return state.saving;
}

function signInMessage(err) {
	const next = encodeURIComponent(location.pathname);
	return `${escapeHtml(err.message)} <a href="/login?next=${next}" data-fp-signin>Sign in</a>; your plan is kept while you do.`;
}

function escapeHtml(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function saveAndShare() {
	if (state.saved && state.saved.version === state.version) {
		copyShare();
		return;
	}
	await withBusy(el.save, 'Saving…', async () => {
		try {
			await save();
			renderShare();
			setStatus('Saved. Anyone with the link can open this plan, walk through it and download it.', 'success');
			el.shareUrl.select();
		} catch (err) {
			if (err instanceof SignInRequired) setStatus(signInMessage(err), 'error', true);
			else setStatus(err instanceof UserError ? err.message : `Saving failed: ${err?.message || err}`, 'error');
		}
	});
}

async function copyShare() {
	try {
		await navigator.clipboard.writeText(el.shareUrl.value);
		el.shareCopy.textContent = 'Copied';
		setTimeout(() => (el.shareCopy.textContent = 'Copy'), 1600);
	} catch {
		el.shareUrl.select();
		setStatus('Press Ctrl+C (or Cmd+C) to copy the link.', 'info');
	}
}

function resetUsd() {
	el.usdBox.hidden = true;
	el.usdFiles.replaceChildren();
	el.usdStatus.textContent = '';
	el.usdProgress.firstElementChild.style.width = '0%';
}

const USD_FILES = [
	['usdz', 'USDZ'],
	['zip', 'USD package (.zip)'],
	['usda', 'USDA text'],
	['report', 'Validation report'],
];

async function exportOpenUsd() {
	if (state.exportingUsd) return;
	state.exportingUsd = true;
	const token = state.token;
	const version = state.version;
	el.usd.disabled = true;
	el.usdBox.hidden = false;
	el.usdFiles.replaceChildren();
	const bar = el.usdProgress.firstElementChild;
	bar.style.width = '0%';
	try {
		let saved = state.saved && state.saved.version === version ? state.saved : null;
		if (!saved) {
			el.usdStatus.textContent = 'Saving the model so the exporter can read it…';
			saved = await save();
			renderShare();
		}
		el.usdStatus.textContent = 'Starting the OpenUSD export…';
		const s = planStats(state.plan, state.rooms);
		const size = round(Math.max(s.widthM, s.depthM, state.plan.wallHeight), 2);
		const job = await exportUsd(
			{ src: new URL(saved.glb_url, location.origin).href, label: 'building', size_m: clamp(size, 0.01, 500) },
			{
				onProgress: (j) => {
					const pct = Math.round((j.progress || 0) * 100);
					bar.style.width = `${pct}%`;
					el.usdProgress.setAttribute('aria-valuenow', String(pct));
					el.usdStatus.textContent = `${j.stage_label || 'Working'}…`;
				},
				isCancelled: () => token !== state.token,
			},
		);
		if (!job) return;
		bar.style.width = '100%';
		const hinged = hingedText(job.summary);
		el.usdStatus.textContent = `Ready. A static collider on the exact walls, so doorways stay open${
			hinged ? `, ${hinged} on revolute joints` : ''
		}, plus semantic labels for Isaac Sim and Omniverse.`;
		for (const [key, label] of USD_FILES) {
			const url = job.files?.[key];
			if (!url) continue;
			const a = document.createElement('a');
			a.href = url;
			a.textContent = label;
			a.rel = 'noopener';
			if (key !== 'report') a.download = '';
			else a.target = '_blank';
			el.usdFiles.append(a);
		}
	} catch (err) {
		bar.style.width = '0%';
		if (err instanceof SignInRequired) {
			el.usdStatus.textContent = '';
			setStatus(signInMessage(err), 'error', true);
			el.usdBox.hidden = true;
		} else el.usdStatus.textContent = err?.message || 'The export failed. Try again.';
	} finally {
		state.exportingUsd = false;
		updateButtons();
	}
}

// ---------------------------------------------------------------------------
// Shared plans and the sign-in round trip

async function loadShared(id) {
	showOverlay('loading');
	let res;
	try {
		res = await fetch(`/api/floorplan?id=${encodeURIComponent(id)}`, { headers: { accept: 'application/json' } });
	} catch {
		failWith('Could not reach three.ws to open this plan. Check your connection and reload.');
		return;
	}
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		failWith(res.status === 404 ? 'This shared plan was not found. It may have been removed.' : data.error_description || `This plan could not be opened (${res.status}).`);
		return;
	}
	let plan;
	try {
		plan = validatePlan(data.plan);
	} catch (err) {
		failWith(`This saved plan is damaged: ${err.message}`);
		return;
	}
	openPlan(plan, null, { saved: { id: data.id, url: `/floor-plan-to-3d?p=${data.id}`, glb_url: data.glb_url } });
	setStatus('A shared plan. Edit anything, then save your own copy or download it.', 'info');
}

function stashDraft() {
	if (!state.plan) return;
	const draft = { at: Date.now(), plan: state.plan, image: null };
	try {
		if (state.image) draft.image = state.image.toDataURL('image/jpeg', 0.8);
		sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
	} catch {
		try {
			draft.image = null;
			sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
		} catch {
			// Storage full or blocked: the sign-in still works, the draft is just not kept.
		}
	}
}

async function restoreDraft() {
	let draft;
	try {
		draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
		sessionStorage.removeItem(DRAFT_KEY);
	} catch {
		return false;
	}
	if (!draft || Date.now() - draft.at > DRAFT_MAX_AGE) return false;
	let plan;
	try {
		plan = validatePlan(draft.plan);
	} catch {
		return false;
	}
	let image = null;
	if (draft.image) {
		try {
			const img = new Image();
			img.src = draft.image;
			await img.decode();
			image = document.createElement('canvas');
			image.width = plan.width;
			image.height = plan.height;
			image.getContext('2d').drawImage(img, 0, 0, plan.width, plan.height);
		} catch {
			image = null;
		}
	}
	openPlan(plan, image);
	setStatus('Your plan is back. Press Save and share to finish.', 'success');
	return true;
}

// ---------------------------------------------------------------------------
// Wiring

function bindUi() {
	el.drop.addEventListener('click', () => el.file.click());
	el.drop.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			el.file.click();
		}
	});
	el.file.addEventListener('change', () => {
		const f = el.file.files?.[0];
		el.file.value = '';
		if (f) processPlanFile(f);
	});
	el.sample.addEventListener('click', async () => {
		try {
			const res = await fetch('/floorplan/sample-apartment.svg');
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			processImage(await res.blob(), 'Sample apartment');
		} catch (err) {
			failWith(`The sample plan could not be loaded (${err.message}). Drop your own plan instead.`);
		}
	});
	let dragDepth = 0;
	const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
	el.stage.addEventListener('dragenter', (e) => {
		if (!hasFiles(e)) return;
		e.preventDefault();
		dragDepth++;
		(state.plan ? el.stage : el.drop).classList.add('is-drag');
	});
	el.stage.addEventListener('dragover', (e) => {
		if (hasFiles(e)) e.preventDefault();
	});
	el.stage.addEventListener('dragleave', () => {
		if (--dragDepth <= 0) {
			dragDepth = 0;
			el.stage.classList.remove('is-drag');
			el.drop.classList.remove('is-drag');
		}
	});
	el.stage.addEventListener('drop', (e) => {
		e.preventDefault();
		dragDepth = 0;
		el.stage.classList.remove('is-drag');
		el.drop.classList.remove('is-drag');
		const f = e.dataTransfer?.files?.[0];
		if (f) processPlanFile(f);
	});
	document.addEventListener('paste', (e) => {
		if (e.target.closest?.('input, textarea, [contenteditable]')) return;
		const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
		if (f) processImage(f, 'Pasted plan');
	});

	el.retry.addEventListener('click', backToStart);
	el.notplanOther.addEventListener('click', () => {
		state.plan = null;
		backToStart();
		el.file.click();
	});
	el.notplanAnyway.addEventListener('click', () => {
		const pending = state.pending;
		state.pending = null;
		if (!pending) return backToStart();
		const empty = pending.plan.walls.length < 3;
		openPlan(pending.plan, pending.image, { tool: empty ? 'wall' : 'select' });
		if (empty) setStatus('Trace the walls over the drawing: click corner to corner with the Wall tool, then add doors (D) and windows (N).', 'info');
	});

	for (const b of el.tools.querySelectorAll('[data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool));
	el.undo.addEventListener('click', undo);
	el.redo.addEventListener('click', redo);
	el.del.addEventListener('click', deleteSelection);
	el.fit.addEventListener('click', fitView);
	el.drawing.addEventListener('click', toggleDrawing);
	el.calApply.addEventListener('click', applyCalib);
	el.calCancel.addEventListener('click', () => {
		cancelCalib();
		setTool('select');
	});
	el.calLen.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') applyCalib();
		if (e.key === 'Escape') el.calCancel.click();
	});
	el.scaleCal.addEventListener('click', () => {
		setTool('calibrate');
		el.plan.scrollIntoView({ behavior: 'smooth', block: 'center' });
		el.plan.focus({ preventScroll: true });
	});

	el.plan.addEventListener('pointerdown', onPointerDown);
	el.plan.addEventListener('pointermove', onPointerMove);
	el.plan.addEventListener('pointerup', onPointerUp);
	el.plan.addEventListener('pointercancel', onPointerUp);
	el.plan.addEventListener('pointerleave', () => {
		if (state.tool === 'door' || state.tool === 'window' || state.tool === 'select') {
			state.hover = null;
			drawPlan();
		}
	});
	el.plan.addEventListener('wheel', onWheel, { passive: false });
	el.plan.addEventListener('dblclick', onDoubleClick);
	el.plan.addEventListener('contextmenu', (e) => e.preventDefault());
	new ResizeObserver(() => {
		const had = planCss.w;
		sizePlanCanvas();
		if (!had) fitView();
		else drawPlan();
	}).observe(el.plan);

	el.walk.addEventListener('click', () => (three.walking ? stopWalk() : startWalk()));
	el.cutaway.addEventListener('click', () => setCutaway(!three.cutaway));
	el.labels.addEventListener('click', () => setLabels(!three.showLabels));
	el.furnish.addEventListener('click', () => setFurnish(!three.furnish));
	el.height.addEventListener('input', () => {
		const v = Number(el.height.value);
		state.plan.wallHeight = v;
		el.heightOut.textContent = `${v.toFixed(2)} m`;
		state.version++;
		renderShare();
		schedule3D(false);
	});

	el.name.addEventListener('input', () => {
		state.plan.name = el.name.value.replace(/[\u0000-\u001f<>]/g, '').slice(0, LIMITS.name) || 'Floor plan';
		state.version++;
		renderShare();
	});
	el.glb.addEventListener('click', downloadGlb);
	el.scene.addEventListener('click', openInScene);
	el.save.addEventListener('click', saveAndShare);
	el.usd.addEventListener('click', exportOpenUsd);
	el.shareCopy.addEventListener('click', copyShare);
	el.status.addEventListener('click', (e) => {
		if (e.target.closest('[data-fp-signin]')) stashDraft();
	});

	document.addEventListener('keydown', onKeyDown);
	document.addEventListener('keyup', (e) => {
		if (e.key === 'Shift') state.shift = false;
		if (e.code === 'Space') state.space = false;
		const k = WALK_KEYS[e.code];
		if (k) three.keys.delete(k);
	});
	window.addEventListener('blur', () => {
		state.shift = false;
		state.space = false;
		three.keys.clear();
	});
	new MutationObserver(() => {
		readPalette();
		drawPlan();
	}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

function toggleDrawing() {
	if (!state.image) return;
	state.showDrawing = !state.showDrawing;
	el.drawing.setAttribute('aria-pressed', String(state.showDrawing));
	drawPlan();
}

function onKeyDown(e) {
	if (e.key === 'Shift') state.shift = true;
	if (!state.plan) return;
	if (three.walking) {
		const k = WALK_KEYS[e.code];
		if (k) {
			three.keys.add(k);
			e.preventDefault();
			return;
		}
		if (e.key === 'Escape') stopWalk();
		return;
	}
	if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
	const mod = e.ctrlKey || e.metaKey;
	if (mod && e.key.toLowerCase() === 'z') {
		e.preventDefault();
		if (e.shiftKey) redo();
		else undo();
		return;
	}
	if (mod && e.key.toLowerCase() === 'y') {
		e.preventDefault();
		redo();
		return;
	}
	if (mod || e.altKey) return;
	if (e.code === 'Space' && document.activeElement === el.plan) {
		state.space = true;
		e.preventDefault();
		return;
	}
	const tools = { v: 'select', w: 'wall', d: 'door', n: 'window', l: 'label', c: 'calibrate' };
	const key = e.key.toLowerCase();
	if (tools[key]) {
		setTool(tools[key]);
		return;
	}
	if (key === 'h') toggleDrawing();
	else if (key === 'f') fitView();
	else if (e.key === 'Delete' || e.key === 'Backspace') {
		if (state.selection) {
			e.preventDefault();
			deleteSelection();
		}
	} else if (e.key === 'Escape') {
		if (state.draft) finishDraft();
		else if (state.calib) cancelCalib();
		else if (state.tool !== 'select') setTool('select');
		else {
			state.selection = null;
			updateButtons();
			renderRooms();
			drawPlan();
		}
	}
}

async function boot() {
	bindUi();
	const id = new URLSearchParams(location.search).get('p');
	if (id) {
		await loadShared(id);
		return;
	}
	if (await restoreDraft()) return;
	showOverlay('empty');
}

boot();
