// Asset Studio (/asset-studio, /foliage): make game assets in the browser.
//
// One editor, one renderer, a workspace rail. Plants, Models, Buildings,
// Materials and Characters each design one asset on the stage; Sprites
// renders any asset to icons and sprite sheets; World sculpts terrain and
// paints or places every asset in the library. The library and the world
// autosave to IndexedDB in the browser.
//
// This module is the shell: it owns the shared context (ctx) every
// workspace module receives, the stage, the library, undo, autosave, the
// rail, the inspector tabs and the frame loop.

import * as THREE from 'three';
import { Viewport } from './viewport.js';
import { measureParts, countTriangles, partsToGroup, disposeParts, trimCache, buildTransientParts, disposeTransient, loadCustomImage, customImageUrl } from './plant.js';
import { renderThumbnail } from './impostor.js';
import { Heightfield, TerrainMesh, TERRAIN_DEFAULTS } from './terrain.js';
import { Scatter } from './scatter.js';
import { library, worlds, newId } from './store.js';
import { loadModelParts } from './model.js';
import { el, toast, fill } from './ui.js';
import { plants } from './ws-plants.js';
import { models } from './ws-models.js';
import { buildings } from './ws-buildings.js';
import { materials } from './ws-materials.js';
import { characters } from './ws-characters.js';
import { sprites } from './ws-sprites.js';
import { world } from './ws-world.js';
import { shareUrl, decodeShare, SHARE_PARAM } from './share.js';

const WORKSPACES = [plants, models, buildings, materials, characters, sprites, world];

const $ = (sel) => document.querySelector(sel);
const app = $('#fs-app');
const canvas = $('#fs-canvas');

// A full-screen editor: keep the site's corner widgets off the inspector.
document.body.classList.add('tws-modal-open');

function fatal(title, body) {
	const stage = canvas.parentElement;
	stage.querySelector('#fs-boot')?.remove();
	stage.append(el('div', { class: 'fs-fatal', role: 'alert' }, el('strong', { text: title }), el('p', { text: body })));
	app.dataset.state = 'error';
	app.removeAttribute('aria-busy');
}

let vp;
try {
	vp = new Viewport(canvas, { onFrame });
} catch (err) {
	fatal('Your browser could not start WebGL 2', 'Asset Studio draws with your graphics card. Turn on hardware acceleration in your browser settings, or try a recent Chrome, Edge, Firefox or Safari.');
	throw err;
}

const field = new Heightfield(TERRAIN_DEFAULTS.size, TERRAIN_DEFAULTS.resolution);
const terrain = new TerrainMesh(field);
vp.worldRoot.add(terrain.mesh);
const scatter = new Scatter({ renderer: vp.renderer, field });
vp.worldRoot.add(scatter.group);

// ── Shared context ───────────────────────────────────────────────────────────

const assets = new Map();
const history = { undo: [], redo: [] };

const ctx = {
	vp,
	field,
	terrain,
	scatter,
	fill,
	state: {
		workspace: null,
		tab: null,
		view: 'design',
		season: 'summer',
		library: [],
		current: {}, // workspace id → { entry, saved, dirty }
		shift: false,
		booted: false,
	},

	// ── Assets ──
	async loadAssets(entry) {
		const url = customImageUrl(entry.params);
		let image = null;
		if (url) {
			try {
				image = await loadCustomImage(url);
			} catch (err) {
				toast(`${entry.name}: ${err.message} It uses painted leaves until the image loads.`, 'error');
			}
		}
		let model = null;
		if (entry.params.kind === 'model') {
			if (!entry.model) throw new Error(`${entry.name} has no model data. Import the GLB again.`);
			model = await loadModelParts(vp.renderer, entry.id || entry.modelKey, entry.model);
		}
		const a = { image, model };
		if (entry.id) assets.set(entry.id, a);
		return a;
	},
	assetsFor: (id) => assets.get(id) || {},

	// ── Library ──
	libraryOf(kinds) {
		const set = new Set(kinds);
		return ctx.state.library.filter((e) => set.has(e.params.kind));
	},
	findEntry: (id) => ctx.state.library.find((e) => e.id === id) || null,
	async thumbnail(entry, a = null) {
		if (entry.params.kind === 'material' || entry.params.kind === 'character') return entry.thumb || '';
		a = a || (await ctx.loadAssets(entry));
		const parts = buildTransientParts(entry, { detail: 0.5, season: 'summer', image: a.image, model: a.model });
		if (!parts.length) return '';
		const url = renderThumbnail(vp.renderer, parts, measureParts(parts), 160);
		disposeTransient(parts);
		return url;
	},
	/** Persists an entry (new or updated) and returns the stored copy. */
	async saveEntry(entry, { thumb = null } = {}) {
		const stored = { ...entry, id: entry.id || newId(), name: (entry.name || 'Asset').trim().slice(0, 60) || 'Asset', createdAt: entry.createdAt || Date.now(), updatedAt: Date.now() };
		stored.thumb = thumb ?? (await ctx.thumbnail(stored));
		await library.put(stored);
		const i = ctx.state.library.findIndex((x) => x.id === stored.id);
		if (i >= 0) ctx.state.library[i] = stored;
		else ctx.state.library.unshift(stored);
		if (scatter.plants.has(stored.id)) {
			scatter.rebuildPlant(stored, await ctx.loadAssets(stored));
			ctx.saveWorld();
		}
		updateRailCounts();
		return stored;
	},
	async deleteEntry(entry) {
		const painted = scatter.plants.get(entry.id)?.store.count || 0;
		const ok = window.confirm(painted ? `Delete ${entry.name}? It also removes ${painted.toLocaleString()} painted copies from the world, which undo cannot bring back.` : `Delete ${entry.name} from your library?`);
		if (!ok) return false;
		await library.remove(entry.id);
		ctx.state.library = ctx.state.library.filter((x) => x.id !== entry.id);
		if (scatter.plants.has(entry.id)) {
			scatter.removePlant(entry.id);
			history.undo.length = 0;
			history.redo.length = 0;
			updateHistoryButtons();
			ctx.saveWorld();
		}
		updateRailCounts();
		return true;
	},
	/** Adds a placeable entry to the world palette and selects it for the brush. */
	async addToWorld(entry) {
		if (!scatter.plants.has(entry.id)) scatter.ensurePlant(entry, await ctx.loadAssets(entry));
		world.select(entry.id);
		ctx.saveWorld();
	},

	// ── Stage (design view) ──
	stage: createStage(),

	// ── History ──
	pushHistory(item) {
		history.undo.push(item);
		if (history.undo.length > 40) history.undo.shift();
		history.redo.length = 0;
		updateHistoryButtons();
	},
	capture(kind) {
		return kind === 'terrain' ? field.heights.slice() : scatter.snapshot();
	},
	restore(kind, snap) {
		if (kind === 'terrain') {
			field.heights.set(snap);
			terrain.update();
			scatter.snapToTerrain();
		} else scatter.restore(snap);
		ctx.refresh();
		ctx.saveWorld();
	},
	withHistory(label, kind, fn) {
		const before = ctx.capture(kind);
		fn();
		if (kind === 'terrain') {
			terrain.update();
			scatter.snapToTerrain();
		}
		const after = ctx.capture(kind);
		ctx.pushHistory({ label, undo: () => ctx.restore(kind, before), redo: () => ctx.restore(kind, after) });
		ctx.refresh();
		ctx.saveWorld();
	},

	// ── Navigation ──
	open(wsId, { tab = null } = {}) {
		openWorkspace(wsId, tab);
	},
	/** Opens an entry in the workspace that makes its kind. */
	edit(entry) {
		const ws = WORKSPACES.find((w) => w.kinds?.includes(entry.params.kind));
		if (!ws) return;
		openWorkspace(ws.id);
		ws.edit(entry, ctx);
	},
	refresh() {
		renderLeft();
		renderTab();
		updateStatus();
	},
	renderTab: () => renderTab(),
	renderLeft: () => renderLeft(),

	// ── Tools on the asset action row ──
	tools: {
		canVary: () => false,
		async share(wsId) {
			let link;
			try {
				link = shareUrl(wsId, ctx.state.current[wsId]?.entry);
			} catch (err) {
				toast(err.message || String(err), 'error');
				return;
			}
			const note = link.dropped.length ? ` It leaves out the ${link.dropped.join(' and ')}, which stays in your browser.` : '';
			try {
				await navigator.clipboard.writeText(link.url);
				toast(`Link copied. Anyone who opens it gets this design.${note}`, 'ok');
			} catch {
				window.prompt(`Copy this link.${note}`, link.url);
			}
		},
	},
	status: () => updateStatus(),
	setStatus(text) {
		$('#fs-statusbar').textContent = text;
	},
	setHint(text) {
		const hint = $('#fs-hint');
		hint.textContent = text || '';
		hint.hidden = !text;
	},

	// ── World persistence (owned by the World workspace) ──
	saveWorld: () => world.scheduleSave(ctx),
	setSaveState(text, tone = '') {
		const n = $('#fs-save-state');
		n.textContent = text;
		n.dataset.tone = tone;
	},
	trimMaterials() {
		const inUse = new Set();
		for (const p of ctx.stage.parts || []) inUse.add(p.material);
		for (const rt of scatter.plants.values()) for (const p of [...rt.lod0, ...rt.lod1]) inUse.add(p.material);
		trimCache(inUse);
	},
};

// ── Stage ────────────────────────────────────────────────────────────────────

function createStage() {
	let framedFor = null;
	let extra = null; // a non-parts object (characters, impostor preview, material sphere)
	const stage = {
		parts: null,
		stats: '',
		/** Shows render parts on the turntable; frames the camera when `key` changes. */
		showParts(parts, { key, label = 'LOD0', ms = null } = {}) {
			stage.clear();
			stage.parts = parts;
			if (!parts.length) {
				stage.stats = 'Nothing to draw';
				return null;
			}
			vp.plantHolder.add(partsToGroup(parts, 'stage'));
			const m = measureParts(parts);
			stage.stats = `${label}  ${countTriangles(parts).toLocaleString()} tris\n${m.height.toFixed(2)} m tall, ${(m.radius * 2).toFixed(2)} m wide${ms != null ? `\nbuilt in ${ms} ms` : ''}`;
			stage.place(m, key);
			ctx.trimMaterials();
			return m;
		},
		/** Shows any Object3D (it is not disposed by the stage). */
		showObject(object, m, { key, stats = '' } = {}) {
			stage.clear();
			extra = object;
			vp.plantHolder.add(object);
			stage.stats = stats;
			stage.place(m, key);
		},
		place(m, key) {
			if (framedFor !== key) {
				stage.frame(m);
				framedFor = key;
			}
			const span = Math.max(4, m.radius * 4, m.height * 1.4);
			vp.designGround.mesh.scale.setScalar(span / vp.designField.size);
			vp.setGrid(m.height > 3 ? 1 : 0.1);
			vp.fitShadow(new THREE.Vector3(0, m.height / 2, 0), Math.max(m.height, m.radius * 2) * 0.8);
		},
		frame(m) {
			const h = Math.max(0.1, m.height);
			const span = Math.max(h, m.radius * 2);
			const dist = (span / (2 * Math.tan(THREE.MathUtils.degToRad(vp.camera.fov / 2)))) * 1.35;
			vp.controls.target.set(0, h * 0.45, 0);
			vp.camera.position.set(dist * 0.62, h * 0.45 + dist * 0.25, dist * 0.78);
			vp.camera.near = Math.max(0.01, dist / 500);
			vp.camera.far = Math.max(400, dist * 40);
			vp.camera.updateProjectionMatrix();
			vp.controls.update();
		},
		reframe() {
			framedFor = null;
		},
		clear() {
			vp.plantHolder.clear();
			if (stage.parts) disposeParts(stage.parts);
			stage.parts = null;
			if (extra) {
				extra.userData.dispose?.();
				extra = null;
			}
		},
	};
	return stage;
}

// ── Rail, tabs, panels ───────────────────────────────────────────────────────

function renderRail() {
	const rail = $('#fs-rail');
	fill(
		rail,
		WORKSPACES.map((ws) =>
			el(
				'button',
				{ type: 'button', class: 'fs-rail-btn', 'aria-pressed': String(ctx.state.workspace === ws.id), title: ws.hint, dataset: { ws: ws.id }, onClick: () => openWorkspace(ws.id) },
				railIcon(ws.icon),
				el('span', { class: 'fs-rail-label', text: ws.label }),
				el('span', { class: 'fs-rail-count', dataset: { count: ws.id } }),
			),
		),
	);
	updateRailCounts();
}

/** SVG has to be created in its own namespace to render. */
function railIcon(d) {
	const NS = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(NS, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('aria-hidden', 'true');
	const path = document.createElementNS(NS, 'path');
	path.setAttribute('d', d);
	svg.append(path);
	return svg;
}

function updateRailCounts() {
	for (const ws of WORKSPACES) {
		const n = ws.kinds ? ctx.libraryOf(ws.kinds).length : 0;
		const node = document.querySelector(`[data-count="${ws.id}"]`);
		if (node) node.textContent = n ? String(n) : '';
	}
}

function activeWs() {
	return WORKSPACES.find((w) => w.id === ctx.state.workspace);
}

function renderTabs() {
	const ws = activeWs();
	const tabs = $('#fs-tabs');
	fill(
		tabs,
		ws.tabs.map((t) =>
			el('button', {
				type: 'button',
				role: 'tab',
				class: 'fs-tab',
				'aria-selected': String(ctx.state.tab === t.id),
				text: t.label,
				onClick: () => {
					ctx.state.tab = t.id;
					renderTabs();
					renderTab();
					ws.tabChanged?.(t.id, ctx);
					updateStatus();
				},
			}),
		),
	);
}

function renderTab() {
	const ws = activeWs();
	if (!ws) return;
	const host = $('#fs-panel');
	ws.renderTab(ctx.state.tab, host, ctx);
}

function renderLeft() {
	const ws = activeWs();
	if (!ws) return;
	$('#fs-left-title').textContent = ws.leftTitle || ws.label;
	ws.renderLeft($('#fs-left-body'), ctx);
}

function setView(view) {
	ctx.state.view = view;
	app.dataset.mode = view;
	vp.setMode(view);
}

function openWorkspace(id, tab = null) {
	const prev = activeWs();
	if (prev && prev.id !== id) prev.leave?.(ctx);
	const ws = WORKSPACES.find((w) => w.id === id) || WORKSPACES[0];
	const changed = ctx.state.workspace !== ws.id;
	ctx.state.workspace = ws.id;
	ctx.state.tab = tab || (changed ? ws.tabs[0].id : ctx.state.tab);
	app.dataset.workspace = ws.id;
	setView(ws.view);
	for (const b of document.querySelectorAll('.fs-rail-btn')) b.setAttribute('aria-pressed', String(b.dataset.ws === ws.id));
	ctx.setHint('');
	renderTabs();
	renderLeft();
	renderTab();
	if (changed) {
		ctx.stage.reframe();
		ws.enter?.(ctx);
		const url = new URL(location.href);
		url.searchParams.set('ws', ws.id);
		window.history.replaceState(null, '', `${location.pathname}?${url.searchParams}`);
	}
	updateStatus();
}

function updateStatus() {
	const ws = activeWs();
	const text = ws?.status?.(ctx);
	$('#fs-statusbar').textContent = text || '';
}

// ── History buttons ──────────────────────────────────────────────────────────

function updateHistoryButtons() {
	$('#fs-undo').disabled = !history.undo.length;
	$('#fs-redo').disabled = !history.redo.length;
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

ctx.clearHistory = () => {
	history.undo.length = 0;
	history.redo.length = 0;
	updateHistoryButtons();
};

// ── Keyboard ─────────────────────────────────────────────────────────────────

window.addEventListener('keydown', (ev) => {
	if (ev.key === 'Shift' && !ctx.state.shift) {
		ctx.state.shift = true;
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
	if (ev.key === '?') return $('#fs-help').showModal();
	if (ev.key === 'w' || ev.key === 'W') return openWorkspace('world');
	if (ev.key === 'f' || ev.key === 'F') {
		if (ctx.state.view === 'design') {
			ctx.stage.reframe();
			activeWs().refreshStage?.(ctx);
			return;
		}
	}
	activeWs()?.onKey?.(ev, ctx);
});
window.addEventListener('keyup', (ev) => {
	if (ev.key === 'Shift') {
		ctx.state.shift = false;
		updateStatus();
	}
});
window.addEventListener('blur', () => {
	ctx.state.shift = false;
	world.endStroke?.(ctx);
});

// ── Frame loop ───────────────────────────────────────────────────────────────

let fps = 60;
let statsTimer = 0;

function onFrame(dt, now) {
	fps = fps * 0.92 + (dt > 0 ? 1 / dt : 60) * 0.08;
	if (ctx.state.view === 'world') world.tick(dt, ctx);
	activeWs()?.frame?.(dt, now, ctx);
	statsTimer += dt;
	if (statsTimer > 0.4) {
		statsTimer = 0;
		const s = scatter.stats;
		$('#fs-stage-stats').textContent =
			ctx.state.view === 'world'
				? `${Math.round(fps)} fps\n${s.instances.toLocaleString()} placed\n${s.drawn.toLocaleString()} drawn, ${s.impostors.toLocaleString()} impostors\n${(s.triangles / 1e6).toFixed(2)} M tris`
				: `${Math.round(fps)} fps\n${ctx.stage.stats}`;
		if (ctx.state.view === 'world') updateStatus();
	}
}

// ── Wiring ───────────────────────────────────────────────────────────────────

$('#fs-undo').addEventListener('click', undo);
$('#fs-redo').addEventListener('click', redo);
$('#fs-help-btn').addEventListener('click', () => $('#fs-help').showModal());
$('#fs-season').addEventListener('change', (ev) => {
	ctx.state.season = ev.target.value;
	world.setSeason(ctx.state.season, ctx);
	activeWs()?.refreshStage?.(ctx);
});

window.addEventListener('beforeunload', () => world.flushSave?.(ctx));

// ── Boot ─────────────────────────────────────────────────────────────────────

function initialWorkspace() {
	const q = new URLSearchParams(location.search).get('ws');
	if (q && WORKSPACES.some((w) => w.id === q)) return q;
	// /foliage and a bare /asset-studio both open on Plants.
	return 'plants';
}

/** Opens the design a share link carries (?asset=), unsaved, then drops the code from the address. */
function openSharedLink() {
	const url = new URL(location.href);
	const code = url.searchParams.get(SHARE_PARAM);
	if (!code) return;
	url.searchParams.delete(SHARE_PARAM);
	window.history.replaceState(null, '', `${location.pathname}?${url.searchParams}`);
	try {
		const { ws: wsId, entry } = decodeShare(code);
		const ws = WORKSPACES.find((w) => w.id === wsId);
		openWorkspace(ws.id);
		ws.edit(entry, ctx);
		ctx.state.current[ws.id].saved = false;
		ctx.refresh();
		toast(`Opened ${entry.name} from a shared link. Add to library to keep it.`, 'ok');
	} catch (err) {
		toast(err.message || String(err), 'error');
	}
}

async function boot() {
	renderRail();
	let saved = null;
	try {
		ctx.state.library = (await library.all()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
		saved = await worlds.get('current');
	} catch (err) {
		toast(err.message || String(err), 'error');
	}
	await world.boot(saved, ctx);
	updateRailCounts();
	openWorkspace(initialWorkspace());
	openSharedLink();
	vp.start();
	$('#fs-boot').remove();
	app.dataset.state = 'ready';
	app.removeAttribute('aria-busy');
	ctx.state.booted = true;
	ctx.setSaveState(saved ? 'Saved in this browser' : '');
	updateHistoryButtons();
}

boot().catch((err) => {
	fatal('Asset Studio could not start', `${err.message || err}. Reload the page; if it keeps happening, your browser may be blocking storage for this site.`);
});

