// Foliage Studio (/foliage): grow plants, turn a photo or a prompt into a
// custom leaf, paint plants across a sculpted terrain, export to engines.
//
// Two views share one renderer: Design (one plant on a turntable, every
// parameter live) and World (terrain + painted instances with LODs). The
// library, the palette and the world autosave to IndexedDB in the browser.

import * as THREE from 'three';
import { Viewport } from './viewport.js';
import { SPECIES, CATEGORIES, SCHEMAS, speciesById, getParam, setParam, cloneParams } from './species.js';
import { buildParts, buildTransientParts, disposeTransient, trimCache, measureParts, countTriangles, partsToGroup, disposeParts, loadCustomImage, customImageUrl, isGroundCover } from './plant.js';
import { bakeImpostor, impostorMaterial, impostorQuad, renderThumbnail } from './impostor.js';
import { Heightfield, TerrainMesh, TERRAIN_DEFAULTS, TERRAIN_COLORS } from './terrain.js';
import { Scatter, DEFAULT_RANGES } from './scatter.js';
import { ENV } from './materials.js';
import { createNoise3 } from './noise.js';
import { library, worlds, encodeProject, decodeProject, newId } from './store.js';
import { exportPlantGlb, exportWorldGlb, exportEngineKit, downloadBytes, safeName } from './export.js';
import { generateLeafImage, loadBitmap, makeLeafCard } from './ai.js';
import { loadModelParts } from './model.js';
import { el, rangeRow, selectRow, colorRow, boolRow, section, group, button, toast, progress } from './ui.js';

const $ = (sel) => document.querySelector(sel);
const app = $('#fs-app');
/** replaceChildren that skips the null/false slots conditional sections leave. */
const fill = (host, ...nodes) => host.replaceChildren(...nodes.flat().filter((n) => n != null && n !== false));

// The studio is a full-screen editor: keep the site's corner widgets (getting
// started, companions) from floating over the inspector, as Scene Studio does.
document.body.classList.add('tws-modal-open');
const canvas = $('#fs-canvas');

// ── State ────────────────────────────────────────────────────────────────────

const state = {
	mode: 'design',
	panel: 'plant',
	season: 'summer',
	cat: 'all',
	search: '',
	library: [],
	current: null, // { entry, saved: boolean }
	previewLod: 'lod0',
	brushSel: new Set(),
	brush: { on: true, mode: 'paint', radius: 5, density: 0.55, flow: 0.5, spacing: 0.75, scaleMin: 0.8, scaleMax: 1.2, slopeMax: 38, heightMin: -500, heightMax: 500, eraseAll: false },
	sculpt: { mode: 'raise', radius: 9, strength: 0.18 },
	terrainGen: { seed: 'hills', amplitude: 9, scale: 70, ridges: 0.2 },
	grid: 0,
	windDeg: 20,
	hover: null,
	stroke: null,
	shift: false,
	ai: { subject: '', part: 'leaf', bitmap: null, sourceUrl: null, card: null, tolerance: 14, rotate: 0, busy: false, error: null, remaining: null },
};

const assets = new Map(); // entry id → { image, model }
const history = { undo: [], redo: [] };

let vp;
try {
	vp = new Viewport(canvas, { onFrame });
} catch (err) {
	fatal('Your browser could not start WebGL 2', 'Foliage Studio draws with your graphics card. Turn on hardware acceleration in your browser settings, or try a recent Chrome, Edge, Firefox or Safari.');
	throw err;
}

const field = new Heightfield(TERRAIN_DEFAULTS.size, TERRAIN_DEFAULTS.resolution);
const terrain = new TerrainMesh(field);
vp.worldRoot.add(terrain.mesh);
const scatter = new Scatter({ renderer: vp.renderer, field });
vp.worldRoot.add(scatter.group);
const sculptNoise = createNoise3('sculpt');

function fatal(title, body) {
	const stage = canvas.parentElement;
	stage.querySelector('#fs-boot')?.remove();
	stage.append(el('div', { class: 'fs-fatal', role: 'alert' }, el('strong', { text: title }), el('p', { text: body })));
	app.dataset.state = 'error';
	app.removeAttribute('aria-busy');
}

// ── Assets (custom leaves, imported models) ──────────────────────────────────

async function loadAssets(entry) {
	const url = customImageUrl(entry.params);
	let image = null;
	if (url) {
		try {
			image = await loadCustomImage(url);
		} catch (err) {
			toast(`${entry.name}: ${err.message} The plant uses painted leaves until the image loads.`, 'error');
		}
	}
	let model = null;
	if (entry.params.kind === 'model') {
		if (!entry.model) throw new Error(`${entry.name} has no model data. Import the GLB again.`);
		model = await loadModelParts(vp.renderer, entry.id, entry.model);
	}
	const a = { image, model };
	assets.set(entry.id, a);
	return a;
}

const assetsFor = (id) => assets.get(id) || {};

// ── Design view ──────────────────────────────────────────────────────────────

let designParts = null;
let designImpostor = null;
let growTimer = 0;
let designStats = '';
let framedFor = null;

function clearDesign() {
	vp.plantHolder.clear();
	if (designParts) disposeParts(designParts);
	designParts = null;
	if (designImpostor) {
		designImpostor.material.dispose();
		designImpostor.geometry.dispose();
		designImpostor.userData.bake.texture.dispose();
		designImpostor = null;
	}
}

function scheduleGrow(delay = 70) {
	clearTimeout(growTimer);
	growTimer = setTimeout(grow, delay);
}

async function grow() {
	const cur = state.current;
	if (!cur) return;
	const entry = cur.entry;
	const t0 = performance.now();
	let a;
	try {
		a = await loadAssets(entry);
	} catch (err) {
		toast(err.message, 'error');
		return;
	}
	if (state.current !== cur) return;
	clearDesign();
	const detail = state.previewLod === 'lod0' ? 1 : 0.5;
	designParts = buildParts(entry, { detail, season: state.season, image: a.image, model: a.model });
	if (!designParts.length) {
		designStats = 'Nothing to draw: this plant has no parts';
		return;
	}
	const m = measureParts(designParts);
	if (state.previewLod === 'impostor') {
		const bake = bakeImpostor(vp.renderer, designParts, m);
		const mesh = new THREE.InstancedMesh(impostorQuad(), impostorMaterial(bake), 1);
		mesh.setMatrixAt(0, new THREE.Matrix4());
		mesh.frustumCulled = false;
		mesh.userData.bake = bake;
		designImpostor = mesh;
		vp.plantHolder.add(mesh);
	} else {
		vp.plantHolder.add(partsToGroup(designParts, entry.name));
	}
	const ms = Math.round(performance.now() - t0);
	const tris = state.previewLod === 'impostor' ? 2 : countTriangles(designParts);
	designStats = `${state.previewLod === 'impostor' ? 'Impostor' : state.previewLod.toUpperCase()}  ${tris.toLocaleString()} tris\n${m.height.toFixed(2)} m tall, ${(m.radius * 2).toFixed(2)} m wide\ngrown in ${ms} ms`;
	const key = `${entry.id || entry.speciesId}`;
	if (framedFor !== key) {
		frameDesign(m);
		framedFor = key;
	}
	sizeDesignGround(m);
	trimMaterials();
	vp.fitShadow(new THREE.Vector3(0, m.height / 2, 0), Math.max(m.height, m.radius * 2) * 0.8);
}

function sizeDesignGround(m) {
	const span = Math.max(4, m.radius * 4, m.height * 1.4);
	vp.designGround.mesh.scale.setScalar(span / vp.designField.size);
	vp.setGrid(state.mode === 'design' ? (m.height > 3 ? 1 : 0.1) : state.grid);
}

function frameDesign(m) {
	const h = Math.max(0.1, m.height);
	const span = Math.max(h, m.radius * 2);
	const dist = (span / (2 * Math.tan(THREE.MathUtils.degToRad(vp.camera.fov / 2)))) * 1.35;
	vp.controls.target.set(0, h * 0.45, 0);
	vp.camera.position.set(dist * 0.62, h * 0.45 + dist * 0.25, dist * 0.78);
	vp.camera.near = Math.max(0.01, dist / 500);
	vp.camera.far = Math.max(400, dist * 40);
	vp.camera.updateProjectionMatrix();
	vp.controls.update();
}

function designSpecies(sp) {
	state.current = {
		entry: { id: null, name: sp.name, speciesId: sp.id, params: cloneParams(sp.params), seed: Math.floor(Math.random() * 1e6) },
		saved: false,
	};
	setPanel('plant');
	setMode('design');
	renderPlantPanel();
	markCurrent();
	scheduleGrow(0);
}

function designEntry(entry) {
	state.current = { entry: { ...entry, params: cloneParams(entry.params) }, saved: true };
	setPanel('plant');
	setMode('design');
	renderPlantPanel();
	markCurrent();
	scheduleGrow(0);
}

function updateParam(key, value) {
	const cur = state.current;
	cur.entry = { ...cur.entry, params: setParam(cur.entry.params, key, value) };
	cur.dirty = true;
	scheduleGrow();
}

// ── Library and palette ──────────────────────────────────────────────────────

function thumbFor(entry, a) {
	const parts = buildTransientParts(entry, { detail: 0.5, season: 'summer', image: a.image, model: a.model });
	if (!parts.length) return '';
	const url = renderThumbnail(vp.renderer, parts, measureParts(parts), 160);
	disposeTransient(parts);
	return url;
}

/** Materials drawn right now: the design plant and every plant in the world. */
function trimMaterials() {
	const inUse = new Set();
	for (const p of designParts || []) inUse.add(p.material);
	for (const rt of scatter.plants.values()) for (const p of [...rt.lod0, ...rt.lod1]) inUse.add(p.material);
	trimCache(inUse);
}

async function saveCurrent({ toPalette = true } = {}) {
	const cur = state.current;
	if (!cur) return null;
	const e = cur.entry;
	const isNew = !e.id;
	const entry = { ...e, id: e.id || newId(), name: (e.name || 'Plant').trim().slice(0, 60) || 'Plant', updatedAt: Date.now(), createdAt: e.createdAt || Date.now() };
	let a;
	try {
		a = await loadAssets(entry);
	} catch (err) {
		toast(err.message, 'error');
		return null;
	}
	entry.thumb = thumbFor(entry, a);
	try {
		await library.put(entry);
	} catch (err) {
		toast(`Could not save ${entry.name} in this browser: ${err.message || err}. Export a project file to keep it.`, 'error');
		return null;
	}
	const i = state.library.findIndex((x) => x.id === entry.id);
	if (i >= 0) state.library[i] = entry;
	else state.library.unshift(entry);
	cur.entry = { ...entry, params: cloneParams(entry.params) };
	cur.saved = true;
	cur.dirty = false;
	if (scatter.plants.has(entry.id)) {
		scatter.rebuildPlant(entry, a);
		scheduleSave();
	} else if (toPalette) {
		scatter.ensurePlant(entry, a);
		state.brushSel.add(entry.id);
		scheduleSave();
	}
	renderMine();
	renderPlantPanel();
	if (state.panel === 'paint') renderPaintPanel();
	toast(isNew ? `${entry.name} is in your palette. Switch to World to paint it.` : `Saved ${entry.name}${scatter.plants.has(entry.id) ? ' and regrew it in the world' : ''}.`, 'ok');
	return entry;
}

async function addToPalette(entry) {
	if (scatter.plants.has(entry.id)) {
		state.brushSel.add(entry.id);
		return;
	}
	const a = await loadAssets(entry);
	scatter.ensurePlant(entry, a);
	state.brushSel.add(entry.id);
	scheduleSave();
}

async function deleteEntry(entry) {
	const painted = scatter.plants.get(entry.id)?.store.count || 0;
	const ok = window.confirm(painted ? `Delete ${entry.name}? It also removes ${painted.toLocaleString()} painted copies from the world. Undo cannot bring them back.` : `Delete ${entry.name} from your plants?`);
	if (!ok) return;
	try {
		await library.remove(entry.id);
	} catch (err) {
		toast(`Could not delete: ${err.message || err}`, 'error');
		return;
	}
	state.library = state.library.filter((x) => x.id !== entry.id);
	scatter.removePlant(entry.id);
	state.brushSel.delete(entry.id);
	history.undo.length = 0;
	history.redo.length = 0;
	updateHistoryButtons();
	if (state.current?.entry.id === entry.id) state.current.saved = false;
	renderMine();
	renderPaintPanel();
	scheduleSave();
}

// ── Catalog (left) ───────────────────────────────────────────────────────────

const thumbQueue = [];
let thumbBusy = false;
const THUMB_KEY = (id) => `fs-thumb:v1:${id}`;

function queueThumb(img, sp) {
	const cachedUrl = localStorage.getItem(THUMB_KEY(sp.id));
	if (cachedUrl) {
		img.src = cachedUrl;
		img.classList.remove('is-loading');
		return;
	}
	thumbQueue.push({ img, sp });
	pumpThumbs();
}

async function pumpThumbs() {
	if (thumbBusy) return;
	thumbBusy = true;
	while (thumbQueue.length) {
		const { img, sp } = thumbQueue.shift();
		if (!img.isConnected) continue;
		// Yield a frame between thumbnails so the editor stays responsive.
		await new Promise((r) => requestAnimationFrame(r));
		const url = thumbFor({ id: null, name: sp.name, speciesId: sp.id, params: sp.params, seed: 7 }, {});
		img.src = url;
		img.classList.remove('is-loading');
		try {
			localStorage.setItem(THUMB_KEY(sp.id), url);
		} catch {
			// Storage full: thumbnails regenerate next visit, nothing else depends on them.
		}
	}
	thumbBusy = false;
}

const thumbObserver = new IntersectionObserver(
	(entries) => {
		for (const e of entries) {
			if (!e.isIntersecting) continue;
			thumbObserver.unobserve(e.target);
			queueThumb(e.target, speciesById(e.target.dataset.species));
		}
	},
	{ root: $('#fs-pane-catalog'), rootMargin: '200px' },
);

function renderCats() {
	const host = $('#fs-cats');
	fill(host, 
		...[{ id: 'all', label: 'All' }, ...CATEGORIES].map((c) =>
			el('button', {
				type: 'button',
				class: 'fs-chip',
				'aria-pressed': String(state.cat === c.id),
				text: c.label,
				onClick: () => {
					state.cat = c.id;
					renderCats();
					renderCatalog();
				},
			}),
		),
	);
}

function renderCatalog() {
	const q = state.search.trim().toLowerCase();
	const list = SPECIES.filter((sp) => (state.cat === 'all' || sp.category === state.cat) && (!q || sp.name.toLowerCase().includes(q) || sp.category.includes(q) || sp.params.kind.includes(q)));
	const host = $('#fs-catalog');
	if (!list.length) {
		fill(host, el('p', { class: 'fs-empty' }, el('strong', { text: 'No plants match' }), 'Try another word, or pick All.'));
		return;
	}
	fill(host, 
		...list.map((sp) => {
			const img = el('img', { class: 'fs-thumb is-loading', alt: '', width: 160, height: 160, dataset: { species: sp.id } });
			thumbObserver.observe(img);
			return el(
				'button',
				{ type: 'button', class: 'fs-card', dataset: { species: sp.id }, title: `Design ${sp.name}`, onClick: () => designSpecies(sp) },
				img,
				el('span', { class: 'fs-card-name', text: sp.name }),
			);
		}),
	);
	markCurrent();
}

function renderMine() {
	$('#fs-mine-count').textContent = String(state.library.length);
	const host = $('#fs-mine');
	if (!state.library.length) {
		fill(host, el('div', { class: 'fs-empty' }, el('strong', { text: 'No plants yet' }), 'Pick a plant in the Catalog, tune it in the Plant panel, then press Add to palette. Or import a GLB model above.'));
		return;
	}
	fill(host, 
		...state.library.map((entry) => {
			const painted = scatter.plants.get(entry.id)?.store.count || 0;
			return el(
				'button',
				{ type: 'button', class: 'fs-card', dataset: { entry: entry.id }, title: `Edit ${entry.name}`, onClick: () => designEntry(entry) },
				el('img', { class: 'fs-thumb', alt: '', src: entry.thumb || '', width: 160, height: 160 }),
				painted ? el('span', { class: 'fs-card-tag', text: `${painted.toLocaleString()} painted` }) : null,
				el('span', { class: 'fs-card-name', text: entry.name }),
			);
		}),
	);
	markCurrent();
}

function markCurrent() {
	const cur = state.current?.entry;
	for (const card of document.querySelectorAll('.fs-card')) {
		const on = cur && ((card.dataset.entry && card.dataset.entry === cur.id) || (!cur.id && card.dataset.species === cur.speciesId));
		card.setAttribute('aria-current', on ? 'true' : 'false');
	}
}

// ── Inspector: Plant ─────────────────────────────────────────────────────────

function renderPlantPanel() {
	const host = $('#fs-panel-plant');
	const cur = state.current;
	if (!cur) {
		fill(host, el('div', { class: 'fs-empty' }, el('strong', { text: 'Pick a plant to start' }), 'Choose any plant in the Catalog on the left. Every slider here regrows it live.'));
		return;
	}
	const e = cur.entry;
	const kind = e.params.kind;
	const name = el('input', { type: 'text', class: 'fs-name-input', value: e.name, 'aria-label': 'Plant name', maxlength: 60 });
	name.addEventListener('input', () => {
		cur.entry = { ...cur.entry, name: name.value };
		cur.dirty = true;
	});
	const sp = speciesById(e.speciesId);
	const seed = rangeRow({ label: 'Seed', min: 0, max: 999999, step: 1, value: e.seed, onInput: (v) => {
		cur.entry = { ...cur.entry, seed: v };
		cur.dirty = true;
		scheduleGrow();
	} });
	const groups = new Map();
	for (const ctrl of SCHEMAS[kind] || []) {
		if (!groups.has(ctrl.group)) groups.set(ctrl.group, []);
		const value = getParam(e.params, ctrl.key);
		let row;
		if (ctrl.type === 'range') row = rangeRow({ label: ctrl.label, min: ctrl.min, max: ctrl.max, step: ctrl.step, value: value ?? ctrl.min, onInput: (v) => updateParam(ctrl.key, v) });
		else if (ctrl.type === 'select') row = selectRow({ label: ctrl.label, options: ctrl.options, value, onChange: (v) => updateParam(ctrl.key, v) });
		else if (ctrl.type === 'color') row = colorRow({ label: ctrl.label, value, onInput: (v) => updateParam(ctrl.key, v) });
		else row = boolRow({ label: ctrl.label, value, onChange: (v) => updateParam(ctrl.key, v) });
		groups.get(ctrl.group).push(row);
	}
	const custom = customImageUrl(e.params);
	const customBox = custom
		? el(
				'div',
				{ class: 'fs-callout' },
				`Uses your photo ${kind === 'flower' ? 'petal' : 'leaf'}. `,
				el('button', {
					type: 'button',
					class: 'fs-mini',
					text: 'Back to painted leaves',
					onClick: () => {
						updateParam(kind === 'flower' ? 'customPetal' : 'customLeaf', null);
						renderPlantPanel();
					},
				}),
			)
		: null;
	const lod = selectRow({
		label: 'Preview',
		options: [
			{ id: 'lod0', label: 'LOD0 (full detail)' },
			{ id: 'lod1', label: 'LOD1 (low detail)' },
			...(isGroundCover(kind) ? [] : [{ id: 'impostor', label: 'LOD2 (impostor)' }]),
		],
		value: state.previewLod,
		onChange: (v) => {
			state.previewLod = v;
			scheduleGrow(0);
		},
	});
	fill(host, 
		name,
		el('p', { class: 'fs-meta', text: `${sp ? sp.name : 'Imported model'} · ${kind}${cur.saved ? ' · in your plants' : ''}` }),
		el(
			'div',
			{ class: 'fs-actions' },
			button(cur.saved ? 'Save changes' : 'Add to palette', () => saveCurrent(), { title: cur.saved ? 'Save and regrow every painted copy' : 'Save to My plants and the paint palette' }),
			button('Reseed', () => reseed(), { variant: 'fs-btn-ghost', title: 'A new variation (R)' }),
		),
		customBox,
		lod,
		seed,
		...[...groups.entries()].map(([g, rows], i) => group(g, i < 2, ...rows)),
		el(
			'div',
			{ class: 'fs-actions' },
			button('Download GLB', () => downloadCurrentGlb(), { variant: 'fs-btn-ghost', title: 'This plant with LOD0, LOD1 and impostor LOD2' }),
			sp ? button('Reset to preset', () => designSpecies(sp), { variant: 'fs-btn-ghost' }) : null,
			cur.saved ? button('Delete', () => deleteEntry(state.library.find((x) => x.id === e.id) || e), { variant: 'fs-btn-danger' }) : null,
		),
	);
}

function reseed() {
	if (!state.current) return;
	state.current.entry = { ...state.current.entry, seed: Math.floor(Math.random() * 1e6) };
	state.current.dirty = true;
	renderPlantPanel();
	scheduleGrow(0);
}

async function downloadCurrentGlb() {
	const cur = state.current;
	if (!cur) return;
	const e = cur.entry;
	toast(`Exporting ${e.name}…`);
	try {
		const a = await loadAssets(e);
		const lod0 = buildParts(e, { detail: 1, season: state.season, image: a.image, model: a.model });
		const lod1 = buildParts(e, { detail: 0.5, season: state.season, image: a.image, model: a.model });
		const m = measureParts(lod0);
		const bake = isGroundCover(e.params.kind) ? null : bakeImpostor(vp.renderer, lod1, m);
		const bytes = await exportPlantGlb({ lod0, lod1, bake }, e.name);
		disposeParts(lod0);
		disposeParts(lod1);
		downloadBytes(bytes, `${safeName(e.name)}.glb`, 'model/gltf-binary');
		toast(`Downloaded ${safeName(e.name)}.glb (${(bytes.byteLength / 1048576).toFixed(1)} MB).`, 'ok');
	} catch (err) {
		toast(`Export failed: ${err.message || err}. Try Preview LOD0 first, then export again.`, 'error');
	}
}

// ── Inspector: Paint ─────────────────────────────────────────────────────────

function renderPaintPanel() {
	const host = $('#fs-panel-paint');
	const b = state.brush;
	const rows = [];
	rows.push(
		el(
			'div',
			{ class: 'fs-actions' },
			button(b.on ? 'Brush on (B)' : 'Brush off (B)', () => setBrush(!b.on), { pressed: b.on, variant: b.on ? '' : 'fs-btn-ghost' }),
			button(b.mode === 'paint' ? 'Painting' : 'Erasing', () => {
				b.mode = b.mode === 'paint' ? 'erase' : 'paint';
				renderPaintPanel();
			}, { variant: 'fs-btn-ghost', title: 'Hold Shift to erase while painting' }),
		),
	);
	const palette = [...scatter.plants.values()];
	const pal = el('div', { class: 'fs-palette' });
	if (!palette.length) {
		pal.append(
			el('div', { class: 'fs-empty' }, el('strong', { text: 'Your palette is empty' }), 'Open a plant from the Catalog and press Add to palette, or start with three classics.'),
			button('Add grass, poppies and oaks', () => quickStart(), { variant: 'fs-btn-block' }),
		);
	} else {
		palette.forEach((rt, i) => {
			const id = rt.id;
			const entry = state.library.find((x) => x.id === id) || rt.entry;
			const check = el('input', { type: 'checkbox', checked: state.brushSel.has(id), 'aria-label': `Paint with ${entry.name}` });
			check.addEventListener('change', () => {
				if (check.checked) state.brushSel.add(id);
				else state.brushSel.delete(id);
				renderPaintPanel();
			});
			pal.append(
				el(
					'div',
					{ class: 'fs-pal-item', dataset: { selected: String(state.brushSel.has(id)) } },
					check,
					el('img', { src: entry.thumb || '', alt: '' }),
					el('span', { class: 'fs-pal-name' }, entry.name, el('small', { text: `${rt.store.count.toLocaleString()} painted · ${rt.kind}` })),
					el(
						'span',
						{},
						i < 9 ? el('span', { class: 'fs-pal-key', text: String(i + 1) }) : null,
						el('button', { type: 'button', class: 'fs-mini', text: 'Edit', onClick: () => designEntry(entry) }),
						el('button', { type: 'button', class: 'fs-mini', text: 'Remove', title: 'Take this plant out of the world (stays in My plants)', onClick: () => removeFromWorld(id) }),
					),
				),
			);
		});
	}
	const layers = el('div', {});
	scatter.layers.forEach((l) => {
		const radio = el('input', { type: 'radio', name: 'fs-layer', checked: scatter.activeLayer === l.id, 'aria-label': `Paint on ${l.name}` });
		radio.addEventListener('change', () => {
			scatter.activeLayer = l.id;
			updateStatus();
		});
		const vis = el('input', { type: 'checkbox', checked: l.visible, 'aria-label': `Show ${l.name}` });
		vis.addEventListener('change', () => {
			l.visible = vis.checked;
			scatter.dirty = true;
			scheduleSave();
		});
		const name = el('input', { type: 'text', value: l.name, 'aria-label': 'Layer name', maxlength: 32 });
		name.addEventListener('change', () => {
			l.name = name.value.trim() || l.name;
			updateStatus();
			scheduleSave();
		});
		layers.append(
			el(
				'div',
				{ class: 'fs-layer' },
				radio,
				vis,
				name,
				el('button', {
					type: 'button',
					class: 'fs-mini',
					text: 'Clear',
					onClick: () => withHistory('Clear layer', 'paint', () => scatter.clearLayer(l.id)),
				}),
			),
		);
	});
	fill(host, 
		section('Brush', ...rows),
		section('Palette', pal),
		group(
			'Brush settings',
			true,
			rangeRow({ label: 'Size (m)', min: 0.5, max: 40, step: 0.1, value: b.radius, onInput: (v) => ((b.radius = v), updateStatus()) }),
			rangeRow({ label: 'Density', min: 0.02, max: 1, step: 0.01, value: b.density, onInput: (v) => (b.density = v), title: '1 packs plants as tight as the spacing allows' }),
			rangeRow({ label: 'Flow', min: 0.05, max: 1, step: 0.01, value: b.flow, onInput: (v) => (b.flow = v) }),
			rangeRow({ label: 'Spacing', min: 0.2, max: 2.5, step: 0.01, value: b.spacing, onInput: (v) => ((b.spacing = v), (scatter.gridDirty = true)) }),
			rangeRow({ label: 'Scale min', min: 0.2, max: 3, step: 0.01, value: b.scaleMin, onInput: (v) => (b.scaleMin = Math.min(v, b.scaleMax)) }),
			rangeRow({ label: 'Scale max', min: 0.2, max: 3, step: 0.01, value: b.scaleMax, onInput: (v) => (b.scaleMax = Math.max(v, b.scaleMin)) }),
			rangeRow({ label: 'Max slope (deg)', min: 0, max: 90, step: 1, value: b.slopeMax, onInput: (v) => (b.slopeMax = v) }),
			rangeRow({ label: 'Min height (m)', min: -60, max: 60, step: 0.5, value: Math.max(-60, b.heightMin), onInput: (v) => (b.heightMin = v <= -60 ? -500 : v) }),
			rangeRow({ label: 'Max height (m)', min: -60, max: 60, step: 0.5, value: Math.min(60, b.heightMax), onInput: (v) => (b.heightMax = v >= 60 ? 500 : v) }),
			boolRow({ label: 'Erase every plant', value: b.eraseAll, onChange: (v) => (b.eraseAll = v) }),
		),
		group(
			'Layers',
			true,
			layers,
			el(
				'div',
				{ class: 'fs-actions' },
				button('Add layer', () => {
					const id = scatter.layers.reduce((m, l) => Math.max(m, l.id), -1) + 1;
					if (id > 250) return toast('That is the most layers one world can hold.', 'error');
					scatter.layers.push({ id, name: `Layer ${id + 1}`, visible: true });
					scatter.activeLayer = id;
					renderPaintPanel();
					scheduleSave();
				}, { variant: 'fs-btn-ghost' }),
			),
		),
		group(
			'Fill',
			false,
			el('p', { class: 'fs-note', text: 'Scatter the selected plants over the whole terrain with the brush settings above (slope and height limits apply).' }),
			el('div', { class: 'fs-actions' }, button('Fill terrain', () => fillTerrain(), { variant: 'fs-btn-ghost' }), button('Clear selected plants', () => clearSelected(), { variant: 'fs-btn-danger' })),
		),
	);
}

async function quickStart() {
	const picks = ['meadow-grass', 'poppy', 'oak'];
	for (const id of picks) {
		const sp = speciesById(id);
		const entry = { id: newId(), name: sp.name, speciesId: sp.id, params: cloneParams(sp.params), seed: Math.floor(Math.random() * 1e6), createdAt: Date.now(), updatedAt: Date.now() };
		const a = await loadAssets(entry);
		entry.thumb = thumbFor(entry, a);
		try {
			await library.put(entry);
		} catch (err) {
			toast(`Could not save in this browser: ${err.message || err}`, 'error');
		}
		state.library.unshift(entry);
		scatter.ensurePlant(entry, a);
	}
	state.brushSel = new Set([state.library[2].id, state.library[1].id]);
	renderMine();
	renderPaintPanel();
	setMode('world');
	scheduleSave();
	toast('Grass and poppies are selected. Drag on the terrain to paint; tick English oak to add trees.', 'ok');
}

function removeFromWorld(id) {
	const rt = scatter.plants.get(id);
	if (!rt) return;
	if (rt.store.count && !window.confirm(`Remove ${rt.entry.name} and its ${rt.store.count.toLocaleString()} painted copies from the world? It stays in My plants.`)) return;
	scatter.removePlant(id);
	state.brushSel.delete(id);
	history.undo.length = 0;
	history.redo.length = 0;
	updateHistoryButtons();
	renderPaintPanel();
	renderMine();
	scheduleSave();
}

function brushIds() {
	return [...state.brushSel].filter((id) => scatter.plants.has(id));
}

function fillTerrain() {
	const ids = brushIds();
	if (!ids.length) return toast('Tick at least one palette plant to fill with.', 'error');
	withHistory('Fill terrain', 'paint', () => {
		const step = 8;
		let added = 0;
		for (let z = -field.half + step / 2; z < field.half; z += step) {
			for (let x = -field.half + step / 2; x < field.half; x += step) {
				added += scatter.paint(x, z, { ...state.brush, radius: step * 0.72, flow: 1, plantIds: ids });
			}
		}
		toast(`Placed ${added.toLocaleString()} plants.`, 'ok');
	});
}

function clearSelected() {
	const ids = brushIds();
	if (!ids.length) return toast('Tick the palette plants to clear.', 'error');
	withHistory('Clear plants', 'paint', () => {
		for (const id of ids) scatter.plants.get(id).store.count = 0;
		scatter.gridDirty = true;
		scatter.dirty = true;
	});
}

function setBrush(on) {
	state.brush.on = on;
	app.dataset.brush = on ? 'on' : 'off';
	const M = THREE.MOUSE;
	vp.controls.mouseButtons = on ? { LEFT: -1, MIDDLE: M.DOLLY, RIGHT: M.ROTATE } : { LEFT: M.ROTATE, MIDDLE: M.DOLLY, RIGHT: M.PAN };
	if (!on) vp.cursor.visible = false;
	if (state.panel === 'paint') renderPaintPanel();
	updateStatus();
}

// ── Inspector: Terrain ───────────────────────────────────────────────────────

function renderTerrainPanel() {
	const host = $('#fs-panel-terrain');
	const s = state.sculpt;
	const g = state.terrainGen;
	const modes = ['raise', 'lower', 'smooth', 'flatten', 'noise'];
	fill(host, 
		section(
			'Sculpt',
			el('p', { class: 'fs-note', text: 'With this panel open the brush sculpts instead of painting. Plants ride the ground as it moves.' }),
			el(
				'div',
				{ class: 'fs-actions' },
				...modes.map((m) =>
					button(m[0].toUpperCase() + m.slice(1), () => {
						s.mode = m;
						renderTerrainPanel();
						updateStatus();
					}, { variant: s.mode === m ? '' : 'fs-btn-ghost', pressed: s.mode === m }),
				),
			),
			rangeRow({ label: 'Size (m)', min: 1, max: 50, step: 0.5, value: s.radius, onInput: (v) => ((s.radius = v), updateStatus()) }),
			rangeRow({ label: 'Strength', min: 0.01, max: 1, step: 0.01, value: s.strength, onInput: (v) => (s.strength = v) }),
		),
		group(
			'Generate',
			true,
			el('div', { class: 'fs-row fs-row-wide' }, el('label', { for: 'fs-tseed', text: 'Seed' }), (() => {
				const i = el('input', { type: 'text', id: 'fs-tseed', value: g.seed, maxlength: 32 });
				i.addEventListener('input', () => (g.seed = i.value || 'hills'));
				return i;
			})()),
			rangeRow({ label: 'Height (m)', min: 0, max: 40, step: 0.5, value: g.amplitude, onInput: (v) => (g.amplitude = v) }),
			rangeRow({ label: 'Feature size (m)', min: 10, max: 200, step: 1, value: g.scale, onInput: (v) => (g.scale = v) }),
			rangeRow({ label: 'Ridges', min: 0, max: 1, step: 0.01, value: g.ridges, onInput: (v) => (g.ridges = v) }),
			el(
				'div',
				{ class: 'fs-actions' },
				button('Generate hills', () => withHistory('Generate terrain', 'terrain', () => field.generate(g))),
				button('Flatten', () => withHistory('Flatten terrain', 'terrain', () => field.flatten()), { variant: 'fs-btn-ghost' }),
			),
		),
		group(
			'Ground colours',
			false,
			colorRow({ label: 'Grass', value: '#' + TERRAIN_COLORS.uGrass.value.getHexString(), onInput: (v) => (TERRAIN_COLORS.uGrass.value.set(v), scheduleSave()) }),
			colorRow({ label: 'Dry grass', value: '#' + TERRAIN_COLORS.uGrassDry.value.getHexString(), onInput: (v) => (TERRAIN_COLORS.uGrassDry.value.set(v), scheduleSave()) }),
			colorRow({ label: 'Soil', value: '#' + TERRAIN_COLORS.uSoil.value.getHexString(), onInput: (v) => (TERRAIN_COLORS.uSoil.value.set(v), scheduleSave()) }),
			colorRow({ label: 'Rock', value: '#' + TERRAIN_COLORS.uRock.value.getHexString(), onInput: (v) => (TERRAIN_COLORS.uRock.value.set(v), scheduleSave()) }),
		),
	);
}

// ── Inspector: Scene ─────────────────────────────────────────────────────────

function renderScenePanel() {
	const host = $('#fs-panel-scene');
	const e = vp.env;
	const R = scatter.ranges;
	const applyEnv = (rebuild) => {
		vp.applyEnvironment(rebuild);
		scheduleSave();
	};
	let iblTimer = 0;
	const sunInput = (key) => (v) => {
		e[key] = v;
		vp.applyEnvironment(false);
		clearTimeout(iblTimer);
		iblTimer = setTimeout(() => applyEnv(true), 250);
	};
	fill(host, 
		group(
			'Wind',
			true,
			rangeRow({ label: 'Strength', min: 0, max: 2.5, step: 0.01, value: ENV.uWindStrength.value, onInput: (v) => ((ENV.uWindStrength.value = v), scheduleSave()) }),
			rangeRow({ label: 'Direction (deg)', min: 0, max: 359, step: 1, value: state.windDeg, onInput: (v) => {
				state.windDeg = v;
				const a = THREE.MathUtils.degToRad(v);
				ENV.uWindDir.value.set(Math.cos(a), Math.sin(a));
				scheduleSave();
			} }),
			rangeRow({ label: 'Gusts', min: 0, max: 1, step: 0.01, value: ENV.uGust.value, onInput: (v) => ((ENV.uGust.value = v), scheduleSave()) }),
		),
		group(
			'Light',
			true,
			rangeRow({ label: 'Sun height (deg)', min: -6, max: 85, step: 0.5, value: e.sunElevation, onInput: sunInput('sunElevation') }),
			rangeRow({ label: 'Sun direction (deg)', min: 0, max: 359, step: 1, value: e.sunAzimuth, onInput: sunInput('sunAzimuth') }),
			rangeRow({ label: 'Exposure', min: 0.2, max: 2, step: 0.01, value: e.exposure, onInput: (v) => ((e.exposure = v), applyEnv(false)) }),
			rangeRow({ label: 'Fog', min: 0, max: 0.03, step: 0.0005, value: e.fog, onInput: (v) => ((e.fog = v), applyEnv(false)) }),
			rangeRow({ label: 'Leaf glow', min: 0, max: 1.5, step: 0.01, value: ENV.uTranslucency.value, onInput: (v) => ((ENV.uTranslucency.value = v), scheduleSave()), title: 'Sunlight through leaves when you look toward the sun' }),
			rangeRow({ label: 'Snow', min: 0, max: 1, step: 0.01, value: ENV.uSnow.value, onInput: (v) => ((ENV.uSnow.value = v), scheduleSave()) }),
			boolRow({ label: 'Shadows', value: e.shadows, onChange: (v) => ((e.shadows = v), applyEnv(false)) }),
			rangeRow({ label: 'Shadows up to (m)', min: 10, max: 200, step: 1, value: e.shadowDistance, onInput: (v) => ((e.shadowDistance = v), scheduleSave()) }),
		),
		group(
			'Distances',
			true,
			el('p', { class: 'fs-note', text: 'Beyond full detail a plant switches to its low-detail mesh, then to an impostor. Lower these on slower machines.' }),
			rangeRow({ label: 'Full detail (m)', min: 5, max: 120, step: 1, value: R.detail, onInput: (v) => ((R.detail = v), (scatter.dirty = true), scheduleSave()) }),
			rangeRow({ label: 'Low detail (m)', min: 10, max: 300, step: 1, value: R.mid, onInput: (v) => ((R.mid = v), (scatter.dirty = true), scheduleSave()) }),
			rangeRow({ label: 'Trees drawn to (m)', min: 50, max: 1500, step: 10, value: R.draw, onInput: (v) => ((R.draw = v), (scatter.dirty = true), scheduleSave()) }),
			rangeRow({ label: 'Grass detail (m)', min: 2, max: 60, step: 1, value: R.groundDetail, onInput: (v) => ((R.groundDetail = v), (scatter.dirty = true), scheduleSave()) }),
			rangeRow({ label: 'Grass drawn to (m)', min: 5, max: 200, step: 1, value: R.ground, onInput: (v) => ((R.ground = v), (scatter.dirty = true), scheduleSave()) }),
			el('div', { class: 'fs-actions' }, button('Reset distances', () => {
				Object.assign(scatter.ranges, DEFAULT_RANGES);
				scatter.dirty = true;
				renderScenePanel();
				scheduleSave();
			}, { variant: 'fs-btn-ghost' })),
		),
		group(
			'Editor',
			false,
			selectRow({
				label: 'Grid',
				options: [
					{ id: '0', label: 'Off' },
					{ id: '1', label: '1 m' },
					{ id: '5', label: '5 m' },
					{ id: '10', label: '10 m' },
				],
				value: String(state.grid),
				onChange: (v) => {
					state.grid = Number(v);
					if (state.mode === 'world') vp.setGrid(state.grid);
					scheduleSave();
				},
			}),
		),
	);
}

// ── Inspector: Photo leaf ────────────────────────────────────────────────────

function renderAiPanel() {
	const host = $('#fs-panel-ai');
	const ai = state.ai;
	const subject = el('input', { type: 'text', id: 'fs-ai-subject', value: ai.subject, placeholder: 'e.g. red maple, monstera, ginkgo', maxlength: 120, autocomplete: 'off' });
	subject.addEventListener('input', () => (ai.subject = subject.value));
	subject.addEventListener('keydown', (ev) => {
		if (ev.key === 'Enter') generateAi();
	});
	const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'fs-sr-only', id: 'fs-ai-file' });
	fileInput.addEventListener('change', () => fileInput.files[0] && useImage(fileInput.files[0], null));
	const drop = el('label', { class: 'fs-drop', for: 'fs-ai-file' }, fileInput, el('strong', { text: 'Drop a photo or click to choose' }), el('span', { text: 'A leaf or petal on a plain surface works best' }));
	drop.addEventListener('dragover', (ev) => {
		ev.preventDefault();
		drop.dataset.over = 'true';
	});
	drop.addEventListener('dragleave', () => (drop.dataset.over = 'false'));
	drop.addEventListener('drop', (ev) => {
		ev.preventDefault();
		drop.dataset.over = 'false';
		const f = ev.dataTransfer.files[0];
		if (f) useImage(f, null);
	});
	const preview = ai.card
		? el(
				'div',
				{ class: 'fs-preview' },
				el('figure', {}, el('img', { src: ai.sourceUrl, alt: 'Original image' }), el('figcaption', { text: 'Original' })),
				el('figure', {}, el('img', { src: ai.card.dataUrl, alt: 'Cut-out leaf', class: 'fs-checker' }), el('figcaption', { text: `Cut out, ${Math.round(ai.card.coverage * 100)}% of frame` })),
			)
		: null;
	const target = state.current ? state.current.entry : null;
	const kindOk = target && ['tree', 'bush', 'flower'].includes(target.params.kind);
	fill(host, 
		section(
			'From a prompt',
			el('div', { class: 'fs-row fs-row-wide' }, el('label', { for: 'fs-ai-subject', text: 'Leaf of' }), subject),
			selectRow({
				label: 'Make a',
				options: [
					{ id: 'leaf', label: 'Leaf' },
					{ id: 'petal', label: 'Petal' },
				],
				value: ai.part,
				onChange: (v) => (ai.part = v),
			}),
			el('div', { class: 'fs-actions' }, button(ai.busy ? 'Generating…' : 'Generate', () => generateAi(), { disabled: ai.busy })),
			ai.busy ? progress('Painting the image on NVIDIA NIM FLUX, usually 5 to 15 seconds') : null,
			ai.remaining != null ? el('p', { class: 'fs-note', text: `${ai.remaining} free AI image${ai.remaining === 1 ? '' : 's'} left today. Photos are always free.` }) : null,
		),
		section('Or from a photo', drop),
		ai.error ? el('div', { class: 'fs-callout', dataset: { tone: 'error' }, role: 'alert' }, el('strong', { text: 'That did not work. ' }), ai.error) : null,
		ai.card
			? section(
					'Cut-out',
					preview,
					rangeRow({ label: 'Tolerance', min: 4, max: 50, step: 1, value: ai.tolerance, onCommit: (v) => ((ai.tolerance = v), recut()) }),
					el(
						'div',
						{ class: 'fs-actions' },
						button('Turn left', () => ((ai.rotate = (ai.rotate + 3) % 4), recut()), { variant: 'fs-btn-ghost' }),
						button('Turn right', () => ((ai.rotate = (ai.rotate + 1) % 4), recut()), { variant: 'fs-btn-ghost' }),
						button('Flip', () => ((ai.rotate = (ai.rotate + 2) % 4), recut()), { variant: 'fs-btn-ghost' }),
					),
					el('p', { class: 'fs-note', text: 'The stem end should point down: that end attaches to the twig.' }),
					el(
						'div',
						{ class: 'fs-actions' },
						button(kindOk ? `Use on ${target.name}` : 'Open a tree, bush or flower first', () => applyAiToCurrent(), { disabled: !kindOk }),
						button('New plant from it', () => newPlantFromAi(), { variant: 'fs-btn-ghost' }),
					),
				)
			: null,
		el('p', { class: 'fs-note' }, 'Need a solid 3D part instead, like a bud, a fruit or a stone? Make it in ', el('a', { href: '/forge' }, 'the Forge'), ', download the GLB, then use Import GLB model under My plants to paint it.'),
	);
}

async function generateAi() {
	const ai = state.ai;
	if (ai.busy) return;
	if (ai.subject.trim().length < 2) {
		ai.error = 'Name the plant first, for example "red maple" or "monstera".';
		renderAiPanel();
		return;
	}
	ai.busy = true;
	ai.error = null;
	renderAiPanel();
	try {
		const { url, remaining } = await generateLeafImage(ai.subject, ai.part);
		ai.remaining = remaining;
		await useImage(url, url);
	} catch (err) {
		ai.error = err.message || String(err);
	} finally {
		ai.busy = false;
		renderAiPanel();
	}
}

async function useImage(src, remoteUrl) {
	const ai = state.ai;
	ai.error = null;
	try {
		const blob = typeof src === 'string' ? await fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`The image could not be downloaded (${r.status}). Try again.`)))) : src;
		if (ai.sourceUrl && ai.sourceUrl.startsWith('blob:')) URL.revokeObjectURL(ai.sourceUrl);
		ai.bitmap = await loadBitmap(blob);
		ai.sourceUrl = URL.createObjectURL(blob);
		ai.remoteUrl = remoteUrl;
		ai.rotate = 0;
		recut();
	} catch (err) {
		ai.error = err.message || String(err);
		ai.card = null;
		renderAiPanel();
	}
}

function recut() {
	const ai = state.ai;
	if (!ai.bitmap) return;
	try {
		ai.card = makeLeafCard(ai.bitmap, { tolerance: ai.tolerance, rotate: ai.rotate });
		ai.error = null;
	} catch (err) {
		ai.card = null;
		ai.error = err.message || String(err);
	}
	renderAiPanel();
}

function applyAiToCurrent() {
	const cur = state.current;
	const card = state.ai.card;
	if (!cur || !card) return;
	const kind = cur.entry.params.kind;
	if (kind === 'flower') updateParam('customPetal', card.dataUrl);
	else {
		let params = setParam(cur.entry.params, 'customLeaf', card.dataUrl);
		if (params.leafLayout === 'none' || params.leafLayout === 'needles') params = setParam(params, 'leafLayout', 'twig');
		cur.entry = { ...cur.entry, params };
		cur.dirty = true;
		scheduleGrow(0);
	}
	setMode('design');
	renderPlantPanel();
	toast(`Your ${state.ai.part} is on ${cur.entry.name}. Press ${cur.saved ? 'Save changes' : 'Add to palette'} to keep it.`, 'ok');
}

function newPlantFromAi() {
	const card = state.ai.card;
	if (!card) return;
	const petal = state.ai.part === 'petal';
	const sp = speciesById(petal ? 'daisy' : 'beech');
	const label = state.ai.subject.trim() || (petal ? 'Photo flower' : 'Photo tree');
	const params = cloneParams(sp.params);
	if (petal) {
		params.customPetal = card.dataUrl;
		params.petalColor = card.color;
	} else {
		params.customLeaf = card.dataUrl;
		params.leafColor = card.color;
		params.leafLayout = 'twig';
	}
	state.current = { entry: { id: null, name: label.charAt(0).toUpperCase() + label.slice(1), speciesId: sp.id, params, seed: Math.floor(Math.random() * 1e6) }, saved: false };
	setMode('design');
	setPanel('plant');
	renderPlantPanel();
	scheduleGrow(0);
}

// ── Inspector: Export ────────────────────────────────────────────────────────

function renderExportPanel(busyText = null) {
	const host = $('#fs-panel-export');
	const total = scatter.totalInstances();
	fill(host, 
		section(
			'This plant',
			el('p', { class: 'fs-note', text: 'A GLB with nodes named _LOD0, _LOD1 and _LOD2. Unity turns them into a LOD Group on import; LOD2 is a crossed billboard any engine can draw.' }),
			button('Download plant GLB', () => downloadCurrentGlb(), { variant: 'fs-btn-block', disabled: !state.current }),
		),
		section(
			'The world',
			el('p', { class: 'fs-note', text: total ? `${total.toLocaleString()} painted plants on a ${field.size} m terrain.` : 'Nothing painted yet. Paint in the World view first.' }),
			busyText ? progress(busyText) : null,
			el(
				'div',
				{ class: 'fs-actions' },
				button('Engine kit (.zip)', () => runExport('kit'), { disabled: !!busyText, title: 'Plant GLBs, scatter.json, 16-bit heightmap and import steps for Unity, Godot and Unreal' }),
				button('World GLB', () => runExport('world'), { variant: 'fs-btn-ghost', disabled: !!busyText || !total, title: 'Terrain and every plant with GPU instancing' }),
			),
		),
		section(
			'Project',
			el('p', { class: 'fs-note', text: 'Your plants and world save in this browser automatically. A project file moves them to another machine.' }),
			el(
				'div',
				{ class: 'fs-actions' },
				button('Save project file', () => saveProjectFile(), { variant: 'fs-btn-ghost' }),
				el('label', { class: 'fs-btn fs-btn-ghost fs-file' }, 'Open project file', (() => {
					const i = el('input', { type: 'file', accept: '.json,application/json' });
					i.addEventListener('change', () => i.files[0] && openProjectFile(i.files[0]));
					return i;
				})()),
			),
		),
	);
}

async function runExport(kind) {
	try {
		if (kind === 'kit') {
			const bytes = await exportEngineKit(scatter, field, terrain, { includeWorld: scatter.totalInstances() > 0, onProgress: (t) => renderExportPanel(t) });
			downloadBytes(bytes, 'foliage-engine-kit.zip', 'application/zip');
			toast(`Downloaded foliage-engine-kit.zip (${(bytes.byteLength / 1048576).toFixed(1)} MB).`, 'ok');
		} else {
			renderExportPanel('Exporting the world');
			const bytes = await exportWorldGlb(scatter, terrain);
			downloadBytes(bytes, 'foliage-world.glb', 'model/gltf-binary');
			toast(`Downloaded foliage-world.glb (${(bytes.byteLength / 1048576).toFixed(1)} MB).`, 'ok');
		}
	} catch (err) {
		toast(`Export failed: ${err.message || err}. Very large worlds can run out of memory; export fewer plants or a smaller layer.`, 'error');
	} finally {
		renderExportPanel();
	}
}

// ── World persistence ────────────────────────────────────────────────────────

let saveTimer = 0;
let booted = false;

function setSaveState(text, tone = '') {
	const n = $('#fs-save-state');
	n.textContent = text;
	n.dataset.tone = tone;
}

function scheduleSave() {
	if (!booted) return;
	clearTimeout(saveTimer);
	setSaveState('Unsaved changes');
	saveTimer = setTimeout(saveWorld, 1200);
}

function worldRecord() {
	const instances = {};
	for (const [id, rt] of scatter.plants) instances[id] = rt.store.snapshot();
	return {
		id: 'current',
		updatedAt: Date.now(),
		terrain: { size: field.size, resolution: field.res, heights: field.heights.slice() },
		terrainColors: Object.fromEntries(['uGrass', 'uGrassDry', 'uSoil', 'uRock'].map((k) => [k, '#' + TERRAIN_COLORS[k].value.getHexString()])),
		env: { ...vp.env, wind: ENV.uWindStrength.value, windDeg: state.windDeg, gust: ENV.uGust.value, snow: ENV.uSnow.value, translucency: ENV.uTranslucency.value, grid: state.grid },
		season: state.season,
		ranges: { ...scatter.ranges },
		layers: scatter.layers.map((l) => ({ ...l })),
		activeLayer: scatter.activeLayer,
		palette: [...scatter.plants.keys()],
		brushSel: [...state.brushSel],
		instances,
	};
}

async function saveWorld() {
	setSaveState('Saving…');
	try {
		await worlds.put(worldRecord());
		setSaveState('Saved in this browser');
	} catch (err) {
		setSaveState('Not saved', 'error');
		toast(`Could not save the world in this browser (${err.message || err}). Use Export > Save project file to keep it.`, 'error');
	}
}

async function applyWorld(w, plants) {
	for (const id of [...scatter.plants.keys()]) scatter.removePlant(id);
	if (w.terrain?.heights?.length === field.heights.length) field.heights.set(w.terrain.heights);
	terrain.update();
	if (w.terrainColors) for (const [k, v] of Object.entries(w.terrainColors)) TERRAIN_COLORS[k]?.value.set(v);
	if (w.env) {
		Object.assign(vp.env, { sunElevation: w.env.sunElevation, sunAzimuth: w.env.sunAzimuth, exposure: w.env.exposure, fog: w.env.fog, shadows: w.env.shadows, shadowDistance: w.env.shadowDistance ?? 60 });
		ENV.uWindStrength.value = w.env.wind ?? ENV.uWindStrength.value;
		state.windDeg = w.env.windDeg ?? state.windDeg;
		ENV.uGust.value = w.env.gust ?? ENV.uGust.value;
		ENV.uSnow.value = w.env.snow ?? 0;
		ENV.uTranslucency.value = w.env.translucency ?? ENV.uTranslucency.value;
		state.grid = w.env.grid ?? 0;
		const a = THREE.MathUtils.degToRad(state.windDeg);
		ENV.uWindDir.value.set(Math.cos(a), Math.sin(a));
		vp.applyEnvironment(true);
	}
	if (w.season) {
		state.season = w.season;
		scatter.season = w.season;
		$('#fs-season').value = w.season;
	}
	if (w.ranges) Object.assign(scatter.ranges, w.ranges);
	if (Array.isArray(w.layers) && w.layers.length) scatter.layers = w.layers.map((l) => ({ ...l }));
	scatter.activeLayer = w.activeLayer ?? scatter.layers[0].id;
	for (const id of w.palette || []) {
		const entry = plants.find((p) => p.id === id);
		if (!entry) continue;
		try {
			const a = await loadAssets(entry);
			const rt = scatter.ensurePlant(entry, a);
			const s = w.instances?.[id];
			if (s && s.count) {
				rt.store.restore(s);
				rt.ensureCapacity();
			}
		} catch (err) {
			toast(`${entry.name} could not be restored: ${err.message || err}`, 'error');
		}
	}
	state.brushSel = new Set((w.brushSel || []).filter((id) => scatter.plants.has(id)));
	scatter.gridDirty = true;
	scatter.dirty = true;
}

function saveProjectFile() {
	const project = encodeProject(worldRecord(), state.library);
	downloadBytes(new TextEncoder().encode(JSON.stringify(project)), 'foliage-project.json', 'application/json');
}

async function openProjectFile(file) {
	try {
		const { world, plants } = decodeProject(JSON.parse(await file.text()));
		for (const p of plants) {
			await library.put(p);
			if (!state.library.some((x) => x.id === p.id)) state.library.push(p);
		}
		await applyWorld(world, state.library);
		history.undo.length = 0;
		history.redo.length = 0;
		updateHistoryButtons();
		renderMine();
		renderPaintPanel();
		renderScenePanel();
		setMode('world');
		scheduleSave();
		toast(`Opened ${file.name}.`, 'ok');
	} catch (err) {
		toast(err instanceof SyntaxError ? 'That file is not valid JSON, so it is not a Foliage Studio project.' : err.message || String(err), 'error');
	}
}

// ── History ──────────────────────────────────────────────────────────────────

function updateHistoryButtons() {
	$('#fs-undo').disabled = !history.undo.length;
	$('#fs-redo').disabled = !history.redo.length;
}

function pushHistory(item) {
	history.undo.push(item);
	if (history.undo.length > 40) history.undo.shift();
	history.redo.length = 0;
	updateHistoryButtons();
}

function captureFor(kind) {
	return kind === 'terrain' ? field.heights.slice() : scatter.snapshot();
}

function restoreFor(kind, snap) {
	if (kind === 'terrain') {
		field.heights.set(snap);
		terrain.update();
		scatter.snapToTerrain();
	} else scatter.restore(snap);
	if (state.panel === 'paint') renderPaintPanel();
	renderMine();
	scheduleSave();
}

function withHistory(label, kind, fn) {
	const before = captureFor(kind);
	fn();
	if (kind === 'terrain') {
		terrain.update();
		scatter.snapToTerrain();
	}
	const after = captureFor(kind);
	pushHistory({ label, undo: () => restoreFor(kind, before), redo: () => restoreFor(kind, after) });
	if (state.panel === 'paint') renderPaintPanel();
	renderMine();
	scheduleSave();
}

function undo() {
	const item = history.undo.pop();
	if (!item) return;
	item.undo();
	history.redo.push(item);
	updateHistoryButtons();
	toast(`Undid ${item.label.toLowerCase()}.`);
}

function redo() {
	const item = history.redo.pop();
	if (!item) return;
	item.redo();
	history.undo.push(item);
	updateHistoryButtons();
	toast(`Redid ${item.label.toLowerCase()}.`);
}

// ── Modes, panels, status ────────────────────────────────────────────────────

function setMode(mode) {
	if (state.mode === mode) return;
	state.mode = mode;
	app.dataset.mode = mode;
	vp.setMode(mode);
	for (const b of document.querySelectorAll('[data-mode-btn]')) b.setAttribute('aria-pressed', String(b.dataset.modeBtn === mode));
	if (mode === 'world') {
		vp.setGrid(state.grid);
		frameWorld();
		if (state.panel === 'plant' || state.panel === 'ai') setPanel('paint');
	} else {
		framedFor = null;
		scheduleGrow(0);
		if (state.panel === 'paint' || state.panel === 'terrain') setPanel('plant');
	}
	updateHint();
	updateStatus();
}

let worldFramed = false;
function frameWorld(force = false) {
	if (worldFramed && !force) return;
	worldFramed = true;
	const y = field.heightAt(0, 0);
	vp.controls.target.set(0, y + 1, 0);
	vp.camera.position.set(22, y + 16, 30);
	vp.camera.near = 0.1;
	vp.camera.far = 4000;
	vp.camera.updateProjectionMatrix();
	vp.controls.update();
}

function setPanel(panel) {
	state.panel = panel;
	for (const t of document.querySelectorAll('.fs-right .fs-tab')) t.setAttribute('aria-selected', String(t.dataset.panel === panel));
	for (const p of document.querySelectorAll('.fs-panel')) p.hidden = p.id !== `fs-panel-${panel}`;
	if (panel === 'paint') renderPaintPanel();
	else if (panel === 'terrain') renderTerrainPanel();
	else if (panel === 'scene') renderScenePanel();
	else if (panel === 'ai') renderAiPanel();
	else if (panel === 'export') renderExportPanel();
	else renderPlantPanel();
	if ((panel === 'paint' || panel === 'terrain') && state.mode !== 'world') setMode('world');
	if (panel === 'plant' && state.mode !== 'design') setMode('design');
	updateStatus();
}

function updateHint() {
	const hint = $('#fs-hint');
	let text = '';
	if (state.mode === 'world' && !scatter.plants.size) text = 'Your palette is empty. Open the Paint panel and add plants, then drag on the terrain.';
	else if (state.mode === 'world' && !brushIds().length && state.panel !== 'terrain') text = 'Tick a palette plant in the Paint panel to paint with it.';
	hint.textContent = text;
	hint.hidden = !text;
}

function updateStatus() {
	const bar = $('#fs-statusbar');
	if (state.mode !== 'world') {
		bar.textContent = state.current ? 'Drag to orbit · scroll to zoom · R reseeds · Add to palette to paint it' : '';
		return;
	}
	const layer = scatter.layers.find((l) => l.id === scatter.activeLayer);
	const sculpting = state.panel === 'terrain';
	const tool = sculpting ? `Sculpt: ${state.sculpt.mode}` : state.shift || state.brush.mode === 'erase' ? 'Erase' : 'Paint';
	const size = sculpting ? state.sculpt.radius : state.brush.radius;
	const sel = brushIds().length;
	bar.textContent = `Brush ${state.brush.on ? 'ON' : 'OFF'} · ${tool} · size ${size.toFixed(1)} m · ${layer ? layer.name : ''} · ${sculpting ? '' : `${sel} plant${sel === 1 ? '' : 's'} · `}${scatter.totalInstances().toLocaleString()} painted`;
	updateHint();
}

// ── Pointer and keyboard ─────────────────────────────────────────────────────

function hoverAt(ev) {
	if (state.mode !== 'world' || !state.brush.on) {
		state.hover = null;
		vp.cursor.visible = false;
		return;
	}
	const hit = field.raycast(vp.pickRay(ev.clientX, ev.clientY));
	state.hover = hit;
	if (!hit) {
		vp.cursor.visible = false;
		return;
	}
	const sculpting = state.panel === 'terrain';
	const erasing = state.shift || state.brush.mode === 'erase';
	vp.placeCursor(field, hit.x, hit.z, sculpting ? state.sculpt.radius : state.brush.radius, sculpting ? '#7fc8ff' : erasing ? '#ff6b5a' : '#a6f28c');
}

canvas.addEventListener('pointermove', hoverAt);
canvas.addEventListener('pointerleave', () => {
	if (!state.stroke) {
		state.hover = null;
		vp.cursor.visible = false;
	}
});
canvas.addEventListener('pointerdown', (ev) => {
	canvas.focus({ preventScroll: true });
	if (ev.button !== 0 || state.mode !== 'world' || !state.brush.on) return;
	hoverAt(ev);
	if (!state.hover) return;
	const sculpting = state.panel === 'terrain';
	if (!sculpting && !brushIds().length && !(state.brush.eraseAll && (ev.shiftKey || state.brush.mode === 'erase'))) {
		toast(scatter.plants.size ? 'Tick a palette plant in the Paint panel first.' : 'Add plants to your palette first (Paint panel).', 'error');
		return;
	}
	const kind = sculpting ? 'terrain' : 'paint';
	state.stroke = { kind, before: captureFor(kind), erase: ev.shiftKey || state.brush.mode === 'erase' };
	canvas.setPointerCapture(ev.pointerId);
	ev.preventDefault();
});

function endStroke(ev) {
	const s = state.stroke;
	if (!s) return;
	state.stroke = null;
	if (ev?.pointerId != null && canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
	if (s.kind === 'terrain') {
		terrain.update();
		scatter.snapToTerrain();
	}
	const after = captureFor(s.kind);
	pushHistory({ label: s.kind === 'terrain' ? 'Sculpt' : s.erase ? 'Erase' : 'Paint', undo: () => restoreFor(s.kind, s.before), redo: () => restoreFor(s.kind, after) });
	if (state.panel === 'paint') renderPaintPanel();
	renderMine();
	updateStatus();
	scheduleSave();
}

canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

function applyStroke(dt) {
	const s = state.stroke;
	const h = state.hover;
	if (!s || !h) return;
	if (s.kind === 'terrain') {
		const sc = state.sculpt;
		const target = s.flattenTo ?? (s.flattenTo = field.heightAt(h.x, h.z));
		field.sculpt(sc.mode, h.x, h.z, sc.radius, sc.strength * Math.min(dt, 0.05) * 30 * (sc.mode === 'smooth' ? 1 : 0.35), { target, noise: sculptNoise });
		terrain.update();
		scatter.snapToTerrain(h.x, h.z, sc.radius);
		vp.placeCursor(field, h.x, h.z, sc.radius, '#7fc8ff');
	} else if (s.erase) {
		scatter.erase(h.x, h.z, state.brush.radius, { plantIds: brushIds(), all: state.brush.eraseAll, flow: Math.min(1, state.brush.flow * 0.6) });
	} else {
		scatter.paint(h.x, h.z, { ...state.brush, flow: state.brush.flow * 0.35, plantIds: brushIds() });
	}
}

window.addEventListener('keydown', (ev) => {
	if (ev.key === 'Shift' && !state.shift) {
		state.shift = true;
		updateStatus();
	}
	const t = ev.target;
	if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
	const mod = ev.ctrlKey || ev.metaKey;
	if (mod && ev.key.toLowerCase() === 'z') {
		ev.preventDefault();
		if (ev.shiftKey) redo();
		else undo();
		return;
	}
	if (mod && ev.key.toLowerCase() === 'y') {
		ev.preventDefault();
		redo();
		return;
	}
	if (mod || ev.altKey) return;
	const k = ev.key;
	if (k === 'd' || k === 'D') setMode('design');
	else if (k === 'w' || k === 'W') setMode('world');
	else if (k === 'b' || k === 'B') setBrush(!state.brush.on);
	else if (k === 'r' || k === 'R') state.mode === 'design' && reseed();
	else if (k === 'f' || k === 'F') {
		if (state.mode === 'design') {
			framedFor = null;
			scheduleGrow(0);
		} else if (state.hover) {
			vp.controls.target.copy(state.hover);
			vp.controls.update();
		} else frameWorld(true);
	} else if (k === '[' || k === ']') {
		const f = k === '[' ? 1 / 1.15 : 1.15;
		if (state.panel === 'terrain') state.sculpt.radius = THREE.MathUtils.clamp(state.sculpt.radius * f, 1, 50);
		else state.brush.radius = THREE.MathUtils.clamp(state.brush.radius * f, 0.5, 40);
		if (state.panel === 'paint') renderPaintPanel();
		if (state.panel === 'terrain') renderTerrainPanel();
		updateStatus();
	} else if (/^[0-9]$/.test(k) && state.mode === 'world') {
		const ids = [...scatter.plants.keys()];
		if (k === '0') state.brushSel = new Set(ids);
		else if (ids[Number(k) - 1]) state.brushSel = new Set([ids[Number(k) - 1]]);
		if (state.panel === 'paint') renderPaintPanel();
		updateStatus();
	} else if (k === '?') $('#fs-help').showModal();
});
window.addEventListener('keyup', (ev) => {
	if (ev.key === 'Shift') {
		state.shift = false;
		updateStatus();
	}
});
window.addEventListener('blur', () => {
	state.shift = false;
	endStroke();
});

// ── Frame loop ───────────────────────────────────────────────────────────────

let lodTimer = 0;
const lastCam = new THREE.Vector3(Infinity, 0, 0);
const lastTarget = new THREE.Vector3();
let fps = 60;
let statsTimer = 0;

function onFrame(dt) {
	fps = fps * 0.92 + (dt > 0 ? 1 / dt : 60) * 0.08;
	if (state.mode === 'world') {
		applyStroke(dt);
		lodTimer += dt;
		const moved = lastCam.distanceToSquared(vp.camera.position) > 0.01 || lastTarget.distanceToSquared(vp.controls.target) > 0.01;
		if (scatter.dirty || moved || lodTimer > 0.5) {
			scatter.update(vp.camera);
			lastCam.copy(vp.camera.position);
			lastTarget.copy(vp.controls.target);
			lodTimer = 0;
		}
		vp.fitShadow(vp.controls.target, vp.env.shadowDistance);
	}
	statsTimer += dt;
	if (statsTimer > 0.4) {
		statsTimer = 0;
		const s = scatter.stats;
		$('#fs-stage-stats').textContent =
			state.mode === 'world'
				? `${Math.round(fps)} fps\n${s.instances.toLocaleString()} plants\n${s.drawn.toLocaleString()} drawn, ${s.impostors.toLocaleString()} impostors\n${(s.triangles / 1e6).toFixed(2)} M tris`
				: `${Math.round(fps)} fps\n${designStats}`;
		if (state.stroke && state.stroke.kind === 'paint') updateStatus();
	}
}

// ── Wiring ───────────────────────────────────────────────────────────────────

for (const b of document.querySelectorAll('[data-mode-btn]')) b.addEventListener('click', () => setMode(b.dataset.modeBtn));
for (const t of document.querySelectorAll('.fs-right .fs-tab')) t.addEventListener('click', () => setPanel(t.dataset.panel));
$('#fs-undo').addEventListener('click', undo);
$('#fs-redo').addEventListener('click', redo);
$('#fs-help-btn').addEventListener('click', () => $('#fs-help').showModal());
$('#fs-search').addEventListener('input', (ev) => {
	state.search = ev.target.value;
	renderCatalog();
});
$('#fs-season').addEventListener('change', (ev) => {
	const prev = state.season;
	state.season = ev.target.value;
	if (state.season === 'winter' && ENV.uSnow.value === 0) ENV.uSnow.value = 0.55;
	if (prev === 'winter' && state.season !== 'winter') ENV.uSnow.value = 0;
	scatter.setSeason(state.season, assetsFor);
	scatter.dirty = true;
	trimMaterials();
	scheduleGrow(0);
	if (state.panel === 'scene') renderScenePanel();
	scheduleSave();
});
for (const [tabId, paneId] of [
	['fs-tab-catalog', 'fs-pane-catalog'],
	['fs-tab-mine', 'fs-pane-mine'],
]) {
	$(`#${tabId}`).addEventListener('click', () => {
		for (const t of document.querySelectorAll('.fs-left .fs-tab')) t.setAttribute('aria-selected', String(t.id === tabId));
		for (const p of document.querySelectorAll('.fs-left .fs-pane')) p.hidden = p.id !== paneId;
	});
}

$('#fs-import-glb').addEventListener('change', async (ev) => {
	const file = ev.target.files[0];
	ev.target.value = '';
	if (!file) return;
	if (file.size > 64 * 1048576) return toast('That GLB is over 64 MB. Simplify it in the Forge (Game-ready) or Blender first.', 'error');
	const id = newId();
	const entry = { id, name: file.name.replace(/\.glb$/i, '').slice(0, 60) || 'Model', speciesId: null, params: { kind: 'model', scale: 1 }, seed: 1, model: await file.arrayBuffer(), createdAt: Date.now(), updatedAt: Date.now() };
	try {
		const a = await loadAssets(entry);
		if (!a.model.parts.length) throw new Error('That GLB has no meshes to paint with.');
		entry.thumb = thumbFor(entry, a);
		await library.put(entry);
	} catch (err) {
		assets.delete(id);
		toast(err.message || String(err), 'error');
		return;
	}
	state.library.unshift(entry);
	renderMine();
	designEntry(entry);
	toast(`Imported ${entry.name}. Press Save changes after scaling it, then paint it from the palette.`, 'ok');
	await addToPalette(entry);
	renderPaintPanel();
});

window.addEventListener('beforeunload', () => {
	if (saveTimer) {
		clearTimeout(saveTimer);
		worlds.put(worldRecord());
	}
});

// ── Boot ─────────────────────────────────────────────────────────────────────

async function boot() {
	renderCats();
	renderCatalog();
	setBrush(true);
	let saved = null;
	try {
		state.library = (await library.all()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
		saved = await worlds.get('current');
	} catch (err) {
		toast(err.message || String(err), 'error');
	}
	if (saved) await applyWorld(saved, state.library);
	else field.generate(state.terrainGen);
	terrain.update();
	renderMine();
	vp.setMode('design');
	designSpecies(speciesById('oak'));
	vp.start();
	$('#fs-boot').remove();
	app.dataset.state = 'ready';
	app.removeAttribute('aria-busy');
	booted = true;
	setSaveState(saved ? 'Saved in this browser' : '');
	updateHistoryButtons();
	updateStatus();
}

boot().catch((err) => {
	fatal('Foliage Studio could not start', `${err.message || err}. Reload the page; if it keeps happening, your browser may be blocking storage for this site.`);
});
