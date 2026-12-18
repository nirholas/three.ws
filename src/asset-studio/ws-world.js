// World workspace: sculpt a terrain and paint or place every asset in the
// library across it, with layers, wind, light, seasons and LODs, then export
// the whole scene to an engine. Owns world autosave.

import * as THREE from 'three';
import { speciesById, cloneParams } from './species.js';
import { isPlaceable } from './plant.js';
import { TERRAIN_COLORS } from './terrain.js';
import { DEFAULT_RANGES } from './scatter.js';
import { ENV } from './materials.js';
import { createNoise3 } from './noise.js';
import { library, worlds, encodeProject, decodeProject, newId } from './store.js';
import { exportWorldGlb, exportEngineKit, downloadBytes } from './export.js';
import { el, fill, rangeRow, selectRow, colorRow, boolRow, section, group, button, toast, progress } from './ui.js';
import { empty } from './designer.js';

const sculptNoise = createNoise3('sculpt');

const W = {
	brushSel: new Set(),
	brush: { on: true, mode: 'paint', radius: 5, density: 0.55, flow: 0.5, spacing: 0.75, scaleMin: 0.8, scaleMax: 1.2, slopeMax: 38, heightMin: -500, heightMax: 500, eraseAll: false },
	sculpt: { mode: 'raise', radius: 9, strength: 0.18 },
	gen: { seed: 'hills', amplitude: 9, scale: 70, ridges: 0.2 },
	grid: 0,
	windDeg: 20,
	hover: null,
	stroke: null,
	framed: false,
	saveTimer: 0,
	exportBusy: null,
	lodTimer: 0,
	lastCam: new THREE.Vector3(Infinity, 0, 0),
	lastTarget: new THREE.Vector3(),
	pointerBound: false,
};

const brushIds = (ctx) => [...W.brushSel].filter((id) => ctx.scatter.plants.has(id));
const sculpting = (ctx) => ctx.state.tab === 'terrain';

// ── Left: palette ────────────────────────────────────────────────────────────

function renderLeft(host, ctx) {
	const placeable = ctx.state.library.filter((e) => isPlaceable(e.params.kind));
	if (!placeable.length) {
		fill(
			host,
			empty(
				'Nothing to place yet',
				'Make something in Plants, Models or Buildings and press Add to library, or start from a ready meadow with oak groves.',
				button('Start a meadow', () => quickStart(ctx), { variant: 'fs-btn-block' }),
			),
		);
		return;
	}
	const inWorld = placeable.filter((e) => ctx.scatter.plants.has(e.id));
	const hasPlants = inWorld.some((e) => PLANT_KINDS.has(e.params.kind));
	const rest = placeable.filter((e) => !ctx.scatter.plants.has(e.id));
	const row = (e, i) => {
		const rt = ctx.scatter.plants.get(e.id);
		const check = el('input', { type: 'checkbox', checked: W.brushSel.has(e.id), 'aria-label': `Paint with ${e.name}` });
		check.addEventListener('change', () => {
			if (check.checked) W.brushSel.add(e.id);
			else W.brushSel.delete(e.id);
			renderLeft(host, ctx);
			ctx.status();
			updateHint(ctx);
		});
		return el(
			'div',
			{ class: 'fs-pal-item', dataset: { selected: String(W.brushSel.has(e.id)) } },
			check,
			el('img', { src: e.thumb || '', alt: '' }),
			el('span', { class: 'fs-pal-name' }, e.name, el('small', { text: `${rt.store.count.toLocaleString()} placed · ${e.params.kind}` })),
			el(
				'span',
				{},
				i < 9 ? el('span', { class: 'fs-pal-key', text: String(i + 1) }) : null,
				el('button', { type: 'button', class: 'fs-mini', text: 'Edit', onClick: () => ctx.edit(e) }),
				el('button', { type: 'button', class: 'fs-mini', text: 'Remove', title: 'Take it out of the world (it stays in your library)', onClick: () => removeFromWorld(e.id, ctx) }),
			),
		);
	};
	fill(
		host,
		el('p', { class: 'fs-left-label', text: 'In this world' }),
		inWorld.length ? el('div', { class: 'fs-palette' }, ...inWorld.map(row)) : el('p', { class: 'fs-note', text: 'Add something from your library below.' }),
		rest.length ? el('p', { class: 'fs-left-label', text: 'Your library' }) : null,
		rest.length
			? el(
					'div',
					{ class: 'fs-palette' },
					...rest.map((e) =>
						el(
							'div',
							{ class: 'fs-pal-item fs-pal-out' },
							el('span'),
							el('img', { src: e.thumb || '', alt: '' }),
							el('span', { class: 'fs-pal-name' }, e.name, el('small', { text: e.params.kind })),
							el('button', { type: 'button', class: 'fs-mini', text: 'Add', onClick: async () => (await ctx.addToWorld(e), ctx.refresh()) }),
						),
					),
				)
			: null,
		hasPlants ? null : el('p', { class: 'fs-left-label', text: 'Need vegetation?' }),
		hasPlants ? null : button('Start a meadow', () => quickStart(ctx), { variant: 'fs-btn-ghost fs-btn-block' }),
	);
}

const PLANT_KINDS = new Set(['tree', 'bush', 'palm', 'grass', 'flower', 'fern', 'mushroom', 'cactus', 'succulent']);

// The starter is a finished scene, not an empty palette: a meadow over the
// whole terrain and a few oak groves, in one undoable step. Grass and poppies
// stay ticked afterwards, so the next drag paints more meadow, not trees.
async function quickStart(ctx) {
	const ids = {};
	for (const id of ['meadow-grass', 'poppy', 'oak']) {
		const sp = speciesById(id);
		const stored = await ctx.saveEntry({ id: newId(), name: sp.name, speciesId: sp.id, params: cloneParams(sp.params), seed: Math.floor(Math.random() * 1e6) });
		ctx.scatter.ensurePlant(stored, await ctx.loadAssets(stored));
		ids[id] = stored.id;
	}
	W.brushSel.add(ids['meadow-grass']);
	W.brushSel.add(ids.poppy);
	let meadow = 0;
	let oaks = 0;
	ctx.withHistory('Start a meadow', 'paint', () => {
		const half = ctx.field.half;
		// Trees go first: painting keeps every asset clear of its neighbours'
		// footprints, so a meadow painted first leaves no room for an oak.
		// Groves keep clear of the edges so the trees frame the view instead of walling it.
		for (let g = 0; g < 6; g++) {
			const a = (g / 6) * Math.PI * 2 + Math.random() * 0.8;
			const r = half * (0.25 + Math.random() * 0.4);
			oaks += ctx.scatter.paint(Math.cos(a) * r, Math.sin(a) * r, { ...W.brush, radius: 20, density: 1, flow: 1, plantIds: [ids.oak] });
		}
		const step = 8;
		for (let z = -half + step / 2; z < half; z += step) {
			for (let x = -half + step / 2; x < half; x += step) meadow += ctx.scatter.paint(x, z, { ...W.brush, radius: step * 0.72, flow: 1, plantIds: [ids['meadow-grass'], ids.poppy] });
		}
	});
	ctx.refresh();
	scheduleSave(ctx);
	toast(`Started a meadow: ${meadow.toLocaleString()} grasses and poppies and ${oaks} oaks. Drag to paint more meadow; Ctrl+Z takes it back.`, 'ok');
}

function removeFromWorld(id, ctx) {
	const rt = ctx.scatter.plants.get(id);
	if (!rt) return;
	if (rt.store.count && !window.confirm(`Remove ${rt.entry.name} and its ${rt.store.count.toLocaleString()} copies from the world? It stays in your library.`)) return;
	ctx.scatter.removePlant(id);
	W.brushSel.delete(id);
	ctx.clearHistory();
	ctx.refresh();
	scheduleSave(ctx);
}

export function selectForBrush(id) {
	W.brushSel.add(id);
}

// ── Paint ────────────────────────────────────────────────────────────────────

function renderPaint(host, ctx) {
	const b = W.brush;
	const layers = el('div', {});
	for (const l of ctx.scatter.layers) {
		const radio = el('input', { type: 'radio', name: 'fs-layer', checked: ctx.scatter.activeLayer === l.id, 'aria-label': `Paint on ${l.name}` });
		radio.addEventListener('change', () => ((ctx.scatter.activeLayer = l.id), ctx.status()));
		const vis = el('input', { type: 'checkbox', checked: l.visible, 'aria-label': `Show ${l.name}` });
		vis.addEventListener('change', () => ((l.visible = vis.checked), (ctx.scatter.dirty = true), scheduleSave(ctx)));
		const name = el('input', { type: 'text', value: l.name, 'aria-label': 'Layer name', maxlength: 32 });
		name.addEventListener('change', () => ((l.name = name.value.trim() || l.name), ctx.status(), scheduleSave(ctx)));
		layers.append(el('div', { class: 'fs-layer' }, radio, vis, name, el('button', { type: 'button', class: 'fs-mini', text: 'Clear', onClick: () => ctx.withHistory('Clear layer', 'paint', () => ctx.scatter.clearLayer(l.id)) })));
	}
	fill(
		host,
		el(
			'div',
			{ class: 'fs-actions' },
			button(b.on ? 'Brush on (B)' : 'Brush off (B)', () => setBrush(!b.on, ctx), { pressed: b.on, variant: b.on ? '' : 'fs-btn-ghost' }),
			button(b.mode === 'paint' ? 'Painting' : 'Erasing', () => ((b.mode = b.mode === 'paint' ? 'erase' : 'paint'), ctx.renderTab(), ctx.status()), { variant: 'fs-btn-ghost', title: 'Hold Shift to erase while painting' }),
		),
		el('p', { class: 'fs-note', text: 'Tick assets in the palette on the left, then drag on the terrain. One click places a single building or prop; dragging fills the brush up to the density.' }),
		group(
			'Brush',
			true,
			rangeRow({ label: 'Size (m)', min: 0.5, max: 40, step: 0.1, value: b.radius, onInput: (v) => ((b.radius = v), ctx.status()) }),
			rangeRow({ label: 'Density', min: 0.02, max: 1, step: 0.01, value: b.density, onInput: (v) => (b.density = v), title: '1 packs assets as tight as the spacing allows' }),
			rangeRow({ label: 'Flow', min: 0.05, max: 1, step: 0.01, value: b.flow, onInput: (v) => (b.flow = v) }),
			rangeRow({ label: 'Spacing', min: 0.2, max: 2.5, step: 0.01, value: b.spacing, onInput: (v) => ((b.spacing = v), (ctx.scatter.gridDirty = true)) }),
			rangeRow({ label: 'Scale min', min: 0.2, max: 3, step: 0.01, value: b.scaleMin, onInput: (v) => (b.scaleMin = Math.min(v, b.scaleMax)) }),
			rangeRow({ label: 'Scale max', min: 0.2, max: 3, step: 0.01, value: b.scaleMax, onInput: (v) => (b.scaleMax = Math.max(v, b.scaleMin)) }),
			rangeRow({ label: 'Max slope (deg)', min: 0, max: 90, step: 1, value: b.slopeMax, onInput: (v) => (b.slopeMax = v) }),
			rangeRow({ label: 'Min height (m)', min: -60, max: 60, step: 0.5, value: Math.max(-60, b.heightMin), onInput: (v) => (b.heightMin = v <= -60 ? -500 : v) }),
			rangeRow({ label: 'Max height (m)', min: -60, max: 60, step: 0.5, value: Math.min(60, b.heightMax), onInput: (v) => (b.heightMax = v >= 60 ? 500 : v) }),
			boolRow({ label: 'Erase everything', value: b.eraseAll, onChange: (v) => (b.eraseAll = v) }),
		),
		group(
			'Layers',
			true,
			layers,
			el(
				'div',
				{ class: 'fs-actions' },
				button('Add layer', () => {
					const id = ctx.scatter.layers.reduce((m, l) => Math.max(m, l.id), -1) + 1;
					if (id > 250) return toast('That is the most layers one world can hold.', 'error');
					ctx.scatter.layers.push({ id, name: `Layer ${id + 1}`, visible: true });
					ctx.scatter.activeLayer = id;
					ctx.renderTab();
					scheduleSave(ctx);
				}, { variant: 'fs-btn-ghost' }),
			),
		),
		group(
			'Fill',
			false,
			el('p', { class: 'fs-note', text: 'Scatter the ticked assets over the whole terrain with the brush settings above (slope and height limits apply).' }),
			el('div', { class: 'fs-actions' }, button('Fill terrain', () => fillTerrain(ctx), { variant: 'fs-btn-ghost' }), button('Clear ticked assets', () => clearSelected(ctx), { variant: 'fs-btn-danger' })),
		),
	);
}

function fillTerrain(ctx) {
	const ids = brushIds(ctx);
	if (!ids.length) return toast('Tick at least one palette asset to fill with.', 'error');
	ctx.withHistory('Fill terrain', 'paint', () => {
		const step = 8;
		let added = 0;
		for (let z = -ctx.field.half + step / 2; z < ctx.field.half; z += step) {
			for (let x = -ctx.field.half + step / 2; x < ctx.field.half; x += step) added += ctx.scatter.paint(x, z, { ...W.brush, radius: step * 0.72, flow: 1, plantIds: ids });
		}
		toast(`Placed ${added.toLocaleString()} assets.`, 'ok');
	});
}

function clearSelected(ctx) {
	const ids = brushIds(ctx);
	if (!ids.length) return toast('Tick the palette assets to clear.', 'error');
	ctx.withHistory('Clear assets', 'paint', () => {
		for (const id of ids) ctx.scatter.plants.get(id).store.count = 0;
		ctx.scatter.gridDirty = true;
		ctx.scatter.dirty = true;
	});
}

function setBrush(on, ctx) {
	W.brush.on = on;
	document.querySelector('#fs-app').dataset.brush = on ? 'on' : 'off';
	const M = THREE.MOUSE;
	ctx.vp.controls.mouseButtons = on && ctx.state.view === 'world' ? { LEFT: -1, MIDDLE: M.DOLLY, RIGHT: M.ROTATE } : { LEFT: M.ROTATE, MIDDLE: M.DOLLY, RIGHT: M.PAN };
	if (!on) ctx.vp.cursor.visible = false;
	if (ctx.state.workspace === 'world') ctx.renderTab();
	ctx.status();
}

// ── Terrain ──────────────────────────────────────────────────────────────────

function renderTerrain(host, ctx) {
	const s = W.sculpt;
	const g = W.gen;
	const seed = el('input', { type: 'text', id: 'fs-tseed', value: g.seed, maxlength: 32 });
	seed.addEventListener('input', () => (g.seed = seed.value || 'hills'));
	fill(
		host,
		section(
			'Sculpt',
			el('p', { class: 'fs-note', text: 'With this tab open the brush sculpts instead of painting. Placed assets ride the ground as it moves.' }),
			el('div', { class: 'fs-actions' }, ...['raise', 'lower', 'smooth', 'flatten', 'noise'].map((m) => button(m[0].toUpperCase() + m.slice(1), () => ((s.mode = m), ctx.renderTab(), ctx.status()), { variant: s.mode === m ? '' : 'fs-btn-ghost', pressed: s.mode === m }))),
			rangeRow({ label: 'Size (m)', min: 1, max: 50, step: 0.5, value: s.radius, onInput: (v) => ((s.radius = v), ctx.status()) }),
			rangeRow({ label: 'Strength', min: 0.01, max: 1, step: 0.01, value: s.strength, onInput: (v) => (s.strength = v) }),
		),
		group(
			'Generate',
			true,
			el('div', { class: 'fs-row fs-row-wide' }, el('label', { for: 'fs-tseed', text: 'Seed' }), seed),
			rangeRow({ label: 'Height (m)', min: 0, max: 40, step: 0.5, value: g.amplitude, onInput: (v) => (g.amplitude = v) }),
			rangeRow({ label: 'Feature size (m)', min: 10, max: 200, step: 1, value: g.scale, onInput: (v) => (g.scale = v) }),
			rangeRow({ label: 'Ridges', min: 0, max: 1, step: 0.01, value: g.ridges, onInput: (v) => (g.ridges = v) }),
			el('div', { class: 'fs-actions' }, button('Generate hills', () => ctx.withHistory('Generate terrain', 'terrain', () => ctx.field.generate(g))), button('Flatten', () => ctx.withHistory('Flatten terrain', 'terrain', () => ctx.field.flatten()), { variant: 'fs-btn-ghost' })),
		),
		group(
			'Ground colours',
			false,
			...[
				['uGrass', 'Grass'],
				['uGrassDry', 'Dry grass'],
				['uSoil', 'Soil'],
				['uRock', 'Rock'],
			].map(([k, label]) => colorRow({ label, value: '#' + TERRAIN_COLORS[k].value.getHexString(), onInput: (v) => (TERRAIN_COLORS[k].value.set(v), scheduleSave(ctx)) })),
		),
	);
}

// ── Scene ────────────────────────────────────────────────────────────────────

function renderScene(host, ctx) {
	const e = ctx.vp.env;
	const R = ctx.scatter.ranges;
	let iblTimer = 0;
	const sun = (key) => (v) => {
		e[key] = v;
		ctx.vp.applyEnvironment(false);
		clearTimeout(iblTimer);
		iblTimer = setTimeout(() => (ctx.vp.applyEnvironment(true), scheduleSave(ctx)), 250);
	};
	const env = (fn) => (v) => (fn(v), ctx.vp.applyEnvironment(false), scheduleSave(ctx));
	const range = (fn) => (v) => (fn(v), (ctx.scatter.dirty = true), scheduleSave(ctx));
	fill(
		host,
		group(
			'Wind',
			true,
			rangeRow({ label: 'Strength', min: 0, max: 2.5, step: 0.01, value: ENV.uWindStrength.value, onInput: env((v) => (ENV.uWindStrength.value = v)) }),
			rangeRow({ label: 'Direction (deg)', min: 0, max: 359, step: 1, value: W.windDeg, onInput: env((v) => setWindDir(v)) }),
			rangeRow({ label: 'Gusts', min: 0, max: 1, step: 0.01, value: ENV.uGust.value, onInput: env((v) => (ENV.uGust.value = v)) }),
		),
		group(
			'Light',
			true,
			rangeRow({ label: 'Sun height (deg)', min: -6, max: 85, step: 0.5, value: e.sunElevation, onInput: sun('sunElevation') }),
			rangeRow({ label: 'Sun direction (deg)', min: 0, max: 359, step: 1, value: e.sunAzimuth, onInput: sun('sunAzimuth') }),
			rangeRow({ label: 'Exposure', min: 0.2, max: 2, step: 0.01, value: e.exposure, onInput: env((v) => (e.exposure = v)) }),
			rangeRow({ label: 'Fog', min: 0, max: 0.03, step: 0.0005, value: e.fog, onInput: env((v) => (e.fog = v)) }),
			rangeRow({ label: 'Leaf glow', min: 0, max: 1.5, step: 0.01, value: ENV.uTranslucency.value, onInput: env((v) => (ENV.uTranslucency.value = v)), title: 'Sunlight through leaves when you look toward the sun' }),
			rangeRow({ label: 'Snow', min: 0, max: 1, step: 0.01, value: ENV.uSnow.value, onInput: env((v) => (ENV.uSnow.value = v)) }),
			boolRow({ label: 'Shadows', value: e.shadows, onChange: env((v) => (e.shadows = v)) }),
			rangeRow({ label: 'Shadows up to (m)', min: 10, max: 200, step: 1, value: e.shadowDistance, onInput: env((v) => (e.shadowDistance = v)) }),
		),
		group(
			'Distances',
			true,
			el('p', { class: 'fs-note', text: 'Beyond full detail an asset switches to its low-detail mesh, then to an impostor. Lower these on slower machines.' }),
			rangeRow({ label: 'Full detail (m)', min: 5, max: 120, step: 1, value: R.detail, onInput: range((v) => (R.detail = v)) }),
			rangeRow({ label: 'Low detail (m)', min: 10, max: 300, step: 1, value: R.mid, onInput: range((v) => (R.mid = v)) }),
			rangeRow({ label: 'Drawn up to (m)', min: 50, max: 1500, step: 10, value: R.draw, onInput: range((v) => (R.draw = v)) }),
			rangeRow({ label: 'Grass detail (m)', min: 2, max: 60, step: 1, value: R.groundDetail, onInput: range((v) => (R.groundDetail = v)) }),
			rangeRow({ label: 'Grass drawn to (m)', min: 5, max: 200, step: 1, value: R.ground, onInput: range((v) => (R.ground = v)) }),
			el('div', { class: 'fs-actions' }, button('Reset distances', () => (Object.assign(R, DEFAULT_RANGES), (ctx.scatter.dirty = true), ctx.renderTab(), scheduleSave(ctx)), { variant: 'fs-btn-ghost' })),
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
				value: String(W.grid),
				onChange: (v) => ((W.grid = Number(v)), ctx.vp.setGrid(W.grid), scheduleSave(ctx)),
			}),
		),
	);
}

function setWindDir(deg) {
	W.windDeg = deg;
	const a = THREE.MathUtils.degToRad(deg);
	ENV.uWindDir.value.set(Math.cos(a), Math.sin(a));
}

// ── Export ───────────────────────────────────────────────────────────────────

function renderExport(host, ctx) {
	const total = ctx.scatter.totalInstances();
	const busy = W.exportBusy;
	const file = el('input', { type: 'file', accept: '.json,application/json' });
	file.addEventListener('change', () => file.files[0] && openProject(file.files[0], ctx));
	fill(
		host,
		section(
			'The world',
			el('p', { class: 'fs-note', text: total ? `${total.toLocaleString()} assets on a ${ctx.field.size} m terrain.` : 'Nothing placed yet. The engine kit still carries the terrain heightmap.' }),
			busy ? progress(busy) : null,
			el(
				'div',
				{ class: 'fs-actions' },
				button('Engine kit (.zip)', () => runExport('kit', ctx), { disabled: !!busy, title: 'Asset GLBs, scatter.json, 16-bit heightmap and import steps for Unity, Godot and Unreal' }),
				button('World GLB', () => runExport('world', ctx), { variant: 'fs-btn-ghost', disabled: !!busy || !total, title: 'Terrain and every asset with GPU instancing' }),
			),
		),
		section(
			'Project',
			el('p', { class: 'fs-note', text: 'Your library and world save in this browser automatically. A project file moves them to another machine.' }),
			el('div', { class: 'fs-actions' }, button('Save project file', () => saveProject(ctx), { variant: 'fs-btn-ghost' }), el('label', { class: 'fs-btn fs-btn-ghost fs-file' }, 'Open project file', file)),
		),
	);
}

async function runExport(kind, ctx) {
	const progressTo = (t) => ((W.exportBusy = t), ctx.renderTab());
	try {
		if (kind === 'kit') {
			const bytes = await exportEngineKit(ctx.scatter, ctx.field, ctx.terrain, { includeWorld: ctx.scatter.totalInstances() > 0, onProgress: progressTo });
			downloadBytes(bytes, 'asset-studio-engine-kit.zip', 'application/zip');
			toast(`Downloaded asset-studio-engine-kit.zip (${(bytes.byteLength / 1048576).toFixed(1)} MB).`, 'ok');
		} else {
			progressTo('Exporting the world');
			const bytes = await exportWorldGlb(ctx.scatter, ctx.terrain);
			downloadBytes(bytes, 'asset-studio-world.glb', 'model/gltf-binary');
			toast(`Downloaded asset-studio-world.glb (${(bytes.byteLength / 1048576).toFixed(1)} MB).`, 'ok');
		}
	} catch (err) {
		toast(`Export failed: ${err.message || err}. Very large worlds can run out of memory; hide or clear a layer and try again.`, 'error');
	} finally {
		W.exportBusy = null;
		if (ctx.state.workspace === 'world') ctx.renderTab();
	}
}

// ── Persistence ──────────────────────────────────────────────────────────────

function worldRecord(ctx) {
	const instances = {};
	for (const [id, rt] of ctx.scatter.plants) instances[id] = rt.store.snapshot();
	return {
		id: 'current',
		updatedAt: Date.now(),
		terrain: { size: ctx.field.size, resolution: ctx.field.res, heights: ctx.field.heights.slice() },
		terrainColors: Object.fromEntries(['uGrass', 'uGrassDry', 'uSoil', 'uRock'].map((k) => [k, '#' + TERRAIN_COLORS[k].value.getHexString()])),
		env: { ...ctx.vp.env, wind: ENV.uWindStrength.value, windDeg: W.windDeg, gust: ENV.uGust.value, snow: ENV.uSnow.value, translucency: ENV.uTranslucency.value, grid: W.grid },
		season: ctx.state.season,
		ranges: { ...ctx.scatter.ranges },
		layers: ctx.scatter.layers.map((l) => ({ ...l })),
		activeLayer: ctx.scatter.activeLayer,
		palette: [...ctx.scatter.plants.keys()],
		brushSel: [...W.brushSel],
		instances,
	};
}

function scheduleSave(ctx) {
	if (!ctx.state.booted) return;
	clearTimeout(W.saveTimer);
	ctx.setSaveState('Unsaved changes');
	W.saveTimer = setTimeout(() => saveNow(ctx), 1200);
}

async function saveNow(ctx) {
	W.saveTimer = 0;
	ctx.setSaveState('Saving…');
	try {
		await worlds.put(worldRecord(ctx));
		ctx.setSaveState('Saved in this browser');
	} catch (err) {
		ctx.setSaveState('Not saved', 'error');
		toast(`Could not save the world in this browser (${err.message || err}). Use World > Export > Save project file to keep it.`, 'error');
	}
}

async function applyWorld(w, ctx) {
	const { scatter, field, terrain, vp } = ctx;
	for (const id of [...scatter.plants.keys()]) scatter.removePlant(id);
	if (w.terrain?.heights?.length === field.heights.length) field.heights.set(w.terrain.heights);
	terrain.update();
	if (w.terrainColors) for (const [k, v] of Object.entries(w.terrainColors)) TERRAIN_COLORS[k]?.value.set(v);
	if (w.env) {
		Object.assign(vp.env, { sunElevation: w.env.sunElevation, sunAzimuth: w.env.sunAzimuth, exposure: w.env.exposure, fog: w.env.fog, shadows: w.env.shadows, shadowDistance: w.env.shadowDistance ?? 60 });
		ENV.uWindStrength.value = w.env.wind ?? ENV.uWindStrength.value;
		ENV.uGust.value = w.env.gust ?? ENV.uGust.value;
		ENV.uSnow.value = w.env.snow ?? 0;
		ENV.uTranslucency.value = w.env.translucency ?? ENV.uTranslucency.value;
		W.grid = w.env.grid ?? 0;
		setWindDir(w.env.windDeg ?? W.windDeg);
		vp.applyEnvironment(true);
	}
	if (w.season) {
		ctx.state.season = w.season;
		scatter.season = w.season;
		document.querySelector('#fs-season').value = w.season;
	}
	if (w.ranges) Object.assign(scatter.ranges, w.ranges);
	if (Array.isArray(w.layers) && w.layers.length) scatter.layers = w.layers.map((l) => ({ ...l }));
	scatter.activeLayer = w.activeLayer ?? scatter.layers[0].id;
	for (const id of w.palette || []) {
		const entry = ctx.findEntry(id);
		if (!entry) continue;
		try {
			const rt = scatter.ensurePlant(entry, await ctx.loadAssets(entry));
			const s = w.instances?.[id];
			if (s && s.count) {
				rt.store.restore(s);
				rt.ensureCapacity();
			}
		} catch (err) {
			toast(`${entry.name} could not be restored: ${err.message || err}`, 'error');
		}
	}
	W.brushSel = new Set((w.brushSel || []).filter((id) => scatter.plants.has(id)));
	scatter.gridDirty = true;
	scatter.dirty = true;
}

function saveProject(ctx) {
	const project = encodeProject(worldRecord(ctx), ctx.state.library);
	downloadBytes(new TextEncoder().encode(JSON.stringify(project)), 'asset-studio-project.json', 'application/json');
}

async function openProject(file, ctx) {
	try {
		const { world: w, plants } = decodeProject(JSON.parse(await file.text()));
		for (const p of plants) {
			await library.put(p);
			const i = ctx.state.library.findIndex((x) => x.id === p.id);
			if (i >= 0) ctx.state.library[i] = p;
			else ctx.state.library.push(p);
		}
		await applyWorld(w, ctx);
		ctx.clearHistory();
		ctx.refresh();
		scheduleSave(ctx);
		toast(`Opened ${file.name}.`, 'ok');
	} catch (err) {
		toast(err instanceof SyntaxError ? 'That file is not valid JSON, so it is not an Asset Studio project.' : err.message || String(err), 'error');
	}
}

// ── Pointer ──────────────────────────────────────────────────────────────────

function hoverAt(ev, ctx) {
	if (ctx.state.view !== 'world' || !W.brush.on) {
		W.hover = null;
		ctx.vp.cursor.visible = false;
		return;
	}
	const hit = ctx.field.raycast(ctx.vp.pickRay(ev.clientX, ev.clientY));
	W.hover = hit;
	if (!hit) {
		ctx.vp.cursor.visible = false;
		return;
	}
	const erasing = ctx.state.shift || W.brush.mode === 'erase';
	ctx.vp.placeCursor(ctx.field, hit.x, hit.z, sculpting(ctx) ? W.sculpt.radius : W.brush.radius, sculpting(ctx) ? '#7fc8ff' : erasing ? '#ff6b5a' : '#a6f28c');
}

function bindPointer(ctx) {
	if (W.pointerBound) return;
	W.pointerBound = true;
	const canvas = ctx.vp.canvas;
	canvas.addEventListener('pointermove', (ev) => hoverAt(ev, ctx));
	canvas.addEventListener('pointerleave', () => {
		if (!W.stroke) {
			W.hover = null;
			ctx.vp.cursor.visible = false;
		}
	});
	canvas.addEventListener('pointerdown', (ev) => {
		canvas.focus({ preventScroll: true });
		if (ev.button !== 0 || ctx.state.view !== 'world' || !W.brush.on) return;
		hoverAt(ev, ctx);
		if (!W.hover) return;
		const erase = ev.shiftKey || W.brush.mode === 'erase';
		if (!sculpting(ctx) && !brushIds(ctx).length && !(W.brush.eraseAll && erase)) {
			toast(ctx.scatter.plants.size ? 'Tick an asset in the palette on the left first.' : 'Add something to this world from the palette on the left first.', 'error');
			return;
		}
		const kind = sculpting(ctx) ? 'terrain' : 'paint';
		W.stroke = { kind, before: ctx.capture(kind), erase, first: true };
		canvas.setPointerCapture(ev.pointerId);
		ev.preventDefault();
		// Apply the first dab now: a quick click can start and end between two
		// frames, and must still place its building or paint its patch.
		applyStroke(1 / 60, ctx);
	});
	const end = (ev) => endStroke(ctx, ev);
	canvas.addEventListener('pointerup', end);
	canvas.addEventListener('pointercancel', end);
	canvas.addEventListener('contextmenu', (ev) => ctx.state.view === 'world' && ev.preventDefault());
}

function endStroke(ctx, ev) {
	const s = W.stroke;
	if (!s) return;
	W.stroke = null;
	const canvas = ctx.vp.canvas;
	if (ev?.pointerId != null && canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
	if (s.kind === 'terrain') {
		ctx.terrain.update();
		ctx.scatter.snapToTerrain();
	}
	const after = ctx.capture(s.kind);
	ctx.pushHistory({ label: s.kind === 'terrain' ? 'Sculpt' : s.erase ? 'Erase' : 'Paint', undo: () => ctx.restore(s.kind, s.before), redo: () => ctx.restore(s.kind, after) });
	ctx.renderLeft();
	ctx.status();
	scheduleSave(ctx);
}

/** Large assets (buildings, props) place one per click instead of flooding the brush. */
function isLarge(rt) {
	return rt.kind === 'building' || (rt.kind === 'model' && rt.m.radius > 1.5);
}

function applyStroke(dt, ctx) {
	const s = W.stroke;
	const h = W.hover;
	if (!s || !h) return;
	const { scatter, field, terrain } = ctx;
	if (s.kind === 'terrain') {
		const sc = W.sculpt;
		const target = s.flattenTo ?? (s.flattenTo = field.heightAt(h.x, h.z));
		field.sculpt(sc.mode, h.x, h.z, sc.radius, sc.strength * Math.min(dt, 0.05) * 30 * (sc.mode === 'smooth' ? 1 : 0.35), { target, noise: sculptNoise });
		terrain.update();
		scatter.snapToTerrain(h.x, h.z, sc.radius);
		ctx.vp.placeCursor(field, h.x, h.z, sc.radius, '#7fc8ff');
	} else if (s.erase) {
		scatter.erase(h.x, h.z, W.brush.radius, { plantIds: brushIds(ctx), all: W.brush.eraseAll, flow: Math.min(1, W.brush.flow * 0.6) });
	} else {
		const ids = brushIds(ctx);
		const large = ids.filter((id) => isLarge(scatter.plants.get(id)));
		const small = ids.filter((id) => !large.includes(id));
		if (s.first && large.length) {
			// A click drops exactly one large asset at the cursor.
			scatter.place(h.x, h.z, large[Math.floor(Math.random() * large.length)], { scaleMin: W.brush.scaleMin, scaleMax: W.brush.scaleMax });
		}
		if (small.length) scatter.paint(h.x, h.z, { ...W.brush, flow: W.brush.flow * 0.35, plantIds: small });
	}
	s.first = false;
}

function updateHint(ctx) {
	if (ctx.state.workspace !== 'world') return;
	let text = '';
	if (!ctx.scatter.plants.size) text = 'This world is empty. Add assets from the palette on the left, then drag on the terrain.';
	else if (!brushIds(ctx).length && !sculpting(ctx)) text = 'Tick an asset in the palette on the left to paint with it.';
	ctx.setHint(text);
}

// ── Workspace ────────────────────────────────────────────────────────────────

export const world = {
	id: 'world',
	label: 'World',
	leftTitle: 'Palette',
	hint: 'Sculpt terrain and place everything you made (W)',
	icon: 'M3 20h18M5 20l5-9 3 5 2-3 4 7M8 6a2 2 0 1 0 0-.01',
	view: 'world',
	tabs: [
		{ id: 'paint', label: 'Paint' },
		{ id: 'terrain', label: 'Terrain' },
		{ id: 'scene', label: 'Scene' },
		{ id: 'export', label: 'Export' },
	],
	select: selectForBrush,
	scheduleSave,
	endStroke: (ctx) => endStroke(ctx),
	flushSave(ctx) {
		if (W.saveTimer) {
			clearTimeout(W.saveTimer);
			worlds.put(worldRecord(ctx));
		}
	},
	async boot(saved, ctx) {
		bindPointer(ctx);
		if (saved) await applyWorld(saved, ctx);
		else ctx.field.generate(W.gen);
		ctx.terrain.update();
	},
	setSeason(season, ctx) {
		if (season === 'winter' && ENV.uSnow.value === 0) ENV.uSnow.value = 0.55;
		if (season !== 'winter' && ctx.scatter.season === 'winter') ENV.uSnow.value = 0;
		ctx.scatter.setSeason(season, ctx.assetsFor);
		ctx.scatter.dirty = true;
		ctx.trimMaterials();
		scheduleSave(ctx);
		if (ctx.state.workspace === 'world' && ctx.state.tab === 'scene') ctx.renderTab();
	},
	enter(ctx) {
		ctx.vp.setGrid(W.grid);
		setBrush(W.brush.on, ctx);
		if (!W.framed) {
			W.framed = true;
			const y = ctx.field.heightAt(0, 0);
			ctx.vp.controls.target.set(0, y + 1, 0);
			ctx.vp.camera.position.set(22, y + 16, 30);
		}
		ctx.vp.camera.near = 0.1;
		ctx.vp.camera.far = 4000;
		ctx.vp.camera.updateProjectionMatrix();
		ctx.vp.controls.update();
		ctx.scatter.dirty = true;
		updateHint(ctx);
	},
	leave(ctx) {
		endStroke(ctx);
		const M = THREE.MOUSE;
		ctx.vp.controls.mouseButtons = { LEFT: M.ROTATE, MIDDLE: M.DOLLY, RIGHT: M.PAN };
		ctx.vp.cursor.visible = false;
	},
	tabChanged: (tab, ctx) => updateHint(ctx),
	renderLeft,
	renderTab(tab, host, ctx) {
		if (tab === 'terrain') renderTerrain(host, ctx);
		else if (tab === 'scene') renderScene(host, ctx);
		else if (tab === 'export') renderExport(host, ctx);
		else renderPaint(host, ctx);
		updateHint(ctx);
	},
	/** Called by the shell every frame while the World view is showing. */
	tick(dt, ctx) {
		applyStroke(dt, ctx);
		W.lodTimer += dt;
		const moved = W.lastCam.distanceToSquared(ctx.vp.camera.position) > 0.01 || W.lastTarget.distanceToSquared(ctx.vp.controls.target) > 0.01;
		if (ctx.scatter.dirty || moved || W.lodTimer > 0.5) {
			ctx.scatter.update(ctx.vp.camera);
			W.lastCam.copy(ctx.vp.camera.position);
			W.lastTarget.copy(ctx.vp.controls.target);
			W.lodTimer = 0;
		}
		ctx.vp.fitShadow(ctx.vp.controls.target, ctx.vp.env.shadowDistance);
	},
	onKey(ev, ctx) {
		const k = ev.key;
		if (k === 'b' || k === 'B') setBrush(!W.brush.on, ctx);
		else if (k === 'f' || k === 'F') {
			if (W.hover) ctx.vp.controls.target.copy(W.hover);
			ctx.vp.controls.update();
		} else if (k === '[' || k === ']') {
			const f = k === '[' ? 1 / 1.15 : 1.15;
			if (sculpting(ctx)) W.sculpt.radius = THREE.MathUtils.clamp(W.sculpt.radius * f, 1, 50);
			else W.brush.radius = THREE.MathUtils.clamp(W.brush.radius * f, 0.5, 40);
			ctx.renderTab();
			ctx.status();
		} else if (/^[0-9]$/.test(k)) {
			const ids = [...ctx.scatter.plants.keys()];
			if (k === '0') W.brushSel = new Set(ids);
			else if (ids[Number(k) - 1]) W.brushSel = new Set([ids[Number(k) - 1]]);
			ctx.renderLeft();
			ctx.status();
			updateHint(ctx);
		}
	},
	status(ctx) {
		const layer = ctx.scatter.layers.find((l) => l.id === ctx.scatter.activeLayer);
		const tool = sculpting(ctx) ? `Sculpt: ${W.sculpt.mode}` : ctx.state.shift || W.brush.mode === 'erase' ? 'Erase' : 'Paint';
		const size = sculpting(ctx) ? W.sculpt.radius : W.brush.radius;
		const sel = brushIds(ctx).length;
		return `Brush ${W.brush.on ? 'ON' : 'OFF'} · ${tool} · size ${size.toFixed(1)} m · ${layer ? layer.name : ''} · ${sculpting(ctx) ? '' : `${sel} asset${sel === 1 ? '' : 's'} · `}${ctx.scatter.totalInstances().toLocaleString()} placed`;
	},
};

