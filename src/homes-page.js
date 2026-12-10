// /homes/:plan: the buyer's home configurator.
//
// Loads a published home (floor plan, options file, furniture models) from
// /api/homes, builds it with the same floor plan modules as /floor-plan-to-3d
// (src/floorplan/build3d.js) plus the house shell and furniture in src/homes/,
// and lets the buyer walk it while switching options. Price and rule checks run
// the isomorphic module src/homes/rules.js, the same one the server re-runs on
// every quote and lead.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { computeRooms, planStats, validatePlan } from './floorplan/plan.js';
import { pointInPolygon } from './floorplan/vectorize.js';
import { buildPlan3D, collide } from './floorplan/build3d.js';
import { applyMaterialEffect, buildShell, setViewMode } from './homes/house.js';
import { furnishHouse } from './homes/furnish.js';
import { activeEffects, applyChoice, availability, decodeSelection, defaultSelection, encodeSelection, offeredOnPlan, priceSelection, validateOptions } from './homes/rules.js';
import { createRenderer } from './webgl-support.js';
import { EXPOSURE, LENS, ORBIT } from './render/standards.js';

const EYE_M = 1.6;
const WALKER_R = 0.22;
const $ = (id) => document.getElementById(id);
const el = {
	main: document.querySelector('.hm-main'),
	stage: $('hm-stage'), view: $('hm-view'), loading: $('hm-loading'), loadingText: $('hm-loading-text'),
	hint: $('hm-hint'), pad: $('hm-pad'), panel: $('hm-panel'), empty: $('hm-empty'),
	emptyTitle: $('hm-empty-title'), emptyText: $('hm-empty-text'),
	builder: $('hm-builder'), title: $('hm-title'), facts: $('hm-facts'), total: $('hm-total'),
	lines: $('hm-lines'), linesToggle: $('hm-lines-toggle'), notes: $('hm-notes'), groups: $('hm-groups'),
	call: $('hm-call'), reserve: $('hm-reserve'), share: $('hm-share'), pdf: $('hm-pdf'), ar: $('hm-ar'), usd: $('hm-usd'),
	askToggle: $('hm-ask-toggle'), ask: $('hm-ask'), q: $('hm-q'), answer: $('hm-answer'), status: $('hm-status'),
	dialog: $('hm-dialog'), lead: $('hm-lead'), leadErr: $('hm-lead-err'), leadSend: $('hm-lead-send'),
	leadCancel: $('hm-lead-cancel'), leadTitle: $('hm-dialog-title'), leadSub: $('hm-dialog-sub'), lotField: $('hm-lot-field'),
};

const state = {
	home: null, plan: null, rooms: [], selection: null, avail: {}, mode: 'orbit',
	built: null, shell: null, builtKey: '', furniture: null, obstacles: [],
	leadKind: 'call',
};
const three = { ok: false, keys: new Set(), yaw: 0, pitch: 0, walking: false, dirty: true, world: new THREE.Group(), last: 0 };

const money = (n, currency) => new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
const signed = (n, currency) => (n === 0 ? 'Included' : `${n > 0 ? '+' : '-'}${money(Math.abs(n), currency)}`);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function setStatus(text, kind = '') {
	el.status.textContent = text || '';
	el.status.className = `hm-status${kind ? ` is-${kind}` : ''}`;
}

function showEmpty(title, text) {
	el.main.dataset.state = 'empty';
	el.stage.hidden = true;
	el.panel.hidden = true;
	el.empty.hidden = false;
	el.emptyTitle.textContent = title;
	el.emptyText.textContent = text;
}

// ---------------------------------------------------------------------------
// Load

function slugFromLocation() {
	const m = location.pathname.match(/^\/homes\/([a-z0-9][a-z0-9-]{0,63})\/?$/i);
	return (m && m[1].toLowerCase()) || new URLSearchParams(location.search).get('plan')?.toLowerCase() || '';
}

async function loadHome(slug) {
	const res = await fetch(`/api/homes?plan=${encodeURIComponent(slug)}`, { headers: { accept: 'application/json' } });
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(`The server answered ${res.status}`);
	return res.json();
}

async function boot() {
	const slug = slugFromLocation();
	if (!slug) return showEmpty('Home configurator', 'Pick a plan from your builder, or try the sample home to see how the configurator works: walk it, switch finishes, and watch the price and rules update.');
	let home;
	try {
		home = await loadHome(slug);
	} catch (err) {
		return showEmpty('This home could not load', `${err.message}. Check your connection and reload the page.`);
	}
	if (!home) return showEmpty('No home at this link', 'The plan was not found. Ask your builder for the current link, or open the sample home.');
	try {
		state.home = home;
		state.plan = validatePlan(home.plan);
		home.options = validateOptions(home.options);
		state.rooms = computeRooms(state.plan);
	} catch (err) {
		return showEmpty('This home has a problem', `${err.message} Tell the builder their published plan needs attention.`);
	}
	const code = new URLSearchParams(location.search).get('c');
	state.selection = code ? decodeSelection(home.options, code) : defaultSelection(home.options);

	document.title = `${home.name} · Home Configurator · three.ws`;
	renderHeader();
	el.stage.hidden = false;
	el.panel.hidden = false;
	renderPanel();
	if (!initThree()) {
		el.loadingText.textContent = 'The 3D view needs WebGL, which this browser has turned off. The options and price still work.';
		el.loading.querySelector('.hm-skel').hidden = true;
		return;
	}
	await rebuild({ force: true });
	el.loadingText.textContent = 'Placing furniture…';
	try {
		const f = await furnishHouse({ plan: state.plan, rooms: state.rooms, built: state.built, furniture: home.furniture });
		state.furniture = f.group;
		state.obstacles = f.obstacles;
		three.world.add(f.group);
		if (f.skipped.length) console.info('[homes] furniture not placed:', f.skipped);
		refreshColliders();
		await applyEffects();
	} catch (err) {
		console.warn('[homes] furnishing failed:', err?.message || err);
		setStatus('Some furniture could not be loaded. The house itself is complete.', 'error');
	}
	el.loading.classList.add('is-done');
	three.dirty = true;
}

function renderHeader() {
	const { home } = state;
	el.builder.textContent = '';
	if (home.builder?.name) {
		if (home.builder.site) {
			const a = document.createElement('a');
			a.href = home.builder.site;
			a.rel = 'noopener nofollow';
			a.textContent = home.builder.name;
			el.builder.append('From ', a);
		} else el.builder.textContent = `From ${home.builder.name}`;
	}
	el.title.textContent = home.name;
	const s = planStats(state.plan, state.rooms);
	el.facts.textContent = `${Math.round(s.areaM2)} m2 across ${s.rooms} rooms. Options priced ${home.options.version}.`;
	const leads = Boolean(home.builder?.leads);
	for (const b of [el.call, el.reserve]) {
		b.disabled = false;
		b.title = leads ? '' : 'This builder has not turned on online requests yet. Copy the link and contact them directly.';
	}
}

// ---------------------------------------------------------------------------
// Options panel

function renderPanel() {
	const { home, selection } = state;
	state.avail = availability(home.options, selection, { plan: home.slug });
	const q = priceSelection(home.options, selection);
	el.total.textContent = money(q.total, q.currency);
	el.lines.replaceChildren(
		...[{ label: 'Base home', price: q.base }, ...q.lines.filter((l) => l.price !== 0)].map((l) => {
			const li = document.createElement('li');
			const a = document.createElement('span');
			a.textContent = l.label;
			const b = document.createElement('span');
			b.textContent = l.label === 'Base home' ? money(l.price, q.currency) : signed(l.price, q.currency);
			li.append(a, b);
			return li;
		}),
	);
	const frag = document.createDocumentFragment();
	for (const g of home.options.groups) {
		const options = g.options.filter((o) => offeredOnPlan(o, home.slug));
		if (!options.length) continue;
		const sec = document.createElement('section');
		sec.className = 'hm-group';
		sec.dataset.select = g.select;
		const h = document.createElement('h2');
		h.textContent = g.label;
		const sub = document.createElement('small');
		sub.textContent = g.select === 'many' ? 'choose any' : 'choose one';
		h.append(sub);
		sec.append(h);
		const wrap = document.createElement('div');
		wrap.className = 'hm-opts';
		wrap.setAttribute('role', g.select === 'many' ? 'group' : 'radiogroup');
		wrap.setAttribute('aria-label', g.label);
		for (const o of options) {
			const a = state.avail[o.id];
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'hm-opt';
			b.dataset.group = g.id;
			b.dataset.option = o.id;
			b.setAttribute('role', g.select === 'many' ? 'checkbox' : 'radio');
			b.setAttribute('aria-checked', String(a.selected));
			if (!a.available && !a.selected) b.setAttribute('aria-disabled', 'true');
			const mark = document.createElement('span');
			mark.className = 'hm-mark';
			const body = document.createElement('span');
			const name = document.createElement('span');
			name.className = 'hm-name';
			if (o.effect?.type === 'material' && o.effect.color) {
				const sw = document.createElement('i');
				sw.className = 'hm-swatch';
				sw.style.background = o.effect.color;
				name.append(sw);
			}
			name.append(o.label);
			body.append(name);
			if (o.description) {
				const d = document.createElement('span');
				d.className = 'hm-desc';
				d.textContent = o.description;
				body.append(d);
			}
			if (!a.available && !a.selected && a.reasons[0]) {
				const w = document.createElement('span');
				w.className = 'hm-why';
				w.textContent = a.reasons[0];
				body.append(w);
			}
			const price = document.createElement('span');
			price.className = 'hm-price';
			price.textContent = signed(o.price, home.options.currency);
			b.append(mark, body, price);
			wrap.append(b);
		}
		sec.append(wrap);
		frag.append(sec);
	}
	el.groups.replaceChildren(frag);
}

function choose(groupId, optionId) {
	const g = state.home.options.groups.find((x) => x.id === groupId);
	const current = state.selection[groupId];
	const on = g.select === 'many' ? !current.includes(optionId) : true;
	if (g.select === 'one' && current === optionId && !g.required) optionId = null;
	const res = applyChoice(state.home.options, state.selection, groupId, optionId, { plan: state.home.slug, on });
	if (!res.ok) {
		showNotes([res.reasons[0] || 'That option cannot be combined with your current choices.']);
		return;
	}
	state.selection = res.selection;
	showNotes(res.dropped.map((d) => `${d.label} was removed: ${d.reason}`));
	renderPanel();
	syncUrl();
	applyEffects();
}

function showNotes(lines) {
	el.notes.replaceChildren(...lines.map((t) => Object.assign(document.createElement('p'), { textContent: t })));
}

function syncUrl() {
	const u = new URL(location.href);
	u.searchParams.set('c', encodeSelection(state.home.options, state.selection));
	history.replaceState(null, '', u);
}

// ---------------------------------------------------------------------------
// Scene

function initThree() {
	try {
		const renderer = createRenderer({ antialias: true, alpha: true });
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = THREE.PCFShadowMap;
		renderer.toneMapping = THREE.ACESFilmicToneMapping;
		renderer.toneMappingExposure = EXPOSURE.stage;
		renderer.outputColorSpace = THREE.SRGBColorSpace;
		el.view.append(renderer.domElement);
		renderer.domElement.setAttribute('aria-label', `3D model of ${state.home.name}. Drag to orbit, scroll to zoom.`);
		renderer.domElement.tabIndex = 0;
		const scene = new THREE.Scene();
		const pmrem = new THREE.PMREMGenerator(renderer);
		scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
		pmrem.dispose();
		scene.background = null;
		scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3530, 0.55));
		const sun = new THREE.DirectionalLight(0xffffff, 1.7);
		sun.position.set(9, 16, 7);
		sun.castShadow = true;
		sun.shadow.mapSize.set(2048, 2048);
		sun.shadow.bias = -0.0004;
		sun.shadow.normalBias = 0.02;
		scene.add(sun, sun.target, three.world);
		const camera = new THREE.PerspectiveCamera(LENS.standard, 1, 0.05, 500);
		camera.rotation.order = 'YXZ';
		const controls = new OrbitControls(camera, renderer.domElement);
		controls.enableDamping = true;
		controls.dampingFactor = ORBIT.dampingFactor;
		controls.maxPolarAngle = Math.PI / 2 - 0.04;
		controls.addEventListener('change', () => (three.dirty = true));
		Object.assign(three, { ok: true, renderer, scene, camera, controls, sun });
		new ResizeObserver(sizeThree).observe(el.view);
		sizeThree();
		bindWalkInput();
		renderer.setAnimationLoop(tick);
		return true;
	} catch (err) {
		console.warn('[homes] 3D unavailable:', err?.message || err);
		return false;
	}
}

function sizeThree() {
	if (!three.ok) return;
	const r = el.view.getBoundingClientRect();
	const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
	three.renderer.setSize(w, h, false);
	three.camera.aspect = w / h;
	three.camera.updateProjectionMatrix();
	three.dirty = true;
}

function frameHome() {
	const { built } = state;
	const span = Math.max(built.size.x, built.size.z);
	const d = span * 1.35 + 4;
	const dollhouse = state.mode === 'dollhouse';
	three.controls.target.set(0, dollhouse ? 0 : 1.3, 0);
	three.camera.position.set(d * 0.62, dollhouse ? d * 0.95 : d * 0.5, d * 0.85);
	three.controls.minDistance = 2;
	three.controls.maxDistance = d * 3;
	three.sun.position.set(span * 0.8, span * 1.4, span * 0.6);
	three.sun.target.position.set(0, 0, 0);
	const sc = three.sun.shadow.camera;
	const ext = span * 1.1 + 4;
	Object.assign(sc, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: span * 4 + 20 });
	sc.updateProjectionMatrix();
	three.controls.update();
}

function disposeTree(root) {
	root.traverse((o) => {
		if (o.geometry) o.geometry.dispose();
		const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
		for (const m of mats) m.dispose();
	});
}

function currentGeometryKey() {
	const fx = activeEffects(state.home.options, state.selection);
	const height = fx.find((e) => e.effect.type === 'ceiling_height')?.effect.metres ?? state.plan.wallHeight;
	const facade = fx.find((e) => e.effect.type === 'facade')?.effect.style ?? 'modern';
	const roof = fx.find((e) => e.effect.type === 'roof')?.effect;
	return { height, facade, roofStyle: roof?.style ?? null, pitch: roof?.pitch ?? null, key: [height, facade, roof?.style, roof?.pitch].join('|') };
}

async function rebuild({ force = false } = {}) {
	const g = currentGeometryKey();
	if (!force && g.key === state.builtKey) return false;
	const firstBuild = !state.built;
	if (state.built) {
		three.world.remove(state.built.group, state.shell.group);
		disposeTree(state.built.group);
		disposeTree(state.shell.group);
	}
	state.built = buildPlan3D(state.plan, state.rooms, { wallHeight: g.height });
	state.shell = buildShell(state.plan, state.rooms, state.built, { facade: g.facade, wallHeight: g.height, roofStyle: g.roofStyle, pitch: g.pitch });
	state.builtKey = g.key;
	three.world.add(state.built.group, state.shell.group);
	setViewMode(state.shell, state.mode);
	refreshColliders();
	if (firstBuild) frameHome();
	return true;
}

function refreshColliders() {
	three.colliders = [...(state.built?.colliders || []), ...(state.obstacles || [])];
}

async function applyEffects() {
	if (!three.ok) return;
	await rebuild();
	for (const { effect } of activeEffects(state.home.options, state.selection)) applyMaterialEffect(three.world, effect);
	three.dirty = true;
}

// ---------------------------------------------------------------------------
// Modes and walking

function setMode(mode) {
	if (!three.ok || mode === state.mode) return;
	if (state.mode === 'walk') stopWalk();
	state.mode = mode;
	for (const b of document.querySelectorAll('.hm-mode')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
	setViewMode(state.shell, mode);
	if (mode === 'walk') startWalk();
	else {
		el.hint.textContent = mode === 'dollhouse' ? 'Roof and ceilings are off so you can see every room.' : 'Drag to orbit, scroll to zoom.';
		frameHome();
	}
	three.dirty = true;
}

function startWalk() {
	three.walking = true;
	three.controls.enabled = false;
	const rooms = state.rooms.filter((r) => r.kind !== 'outdoor');
	const pick = rooms.find((r) => r.kind === 'living') || rooms[0];
	const b = state.built;
	const start = pick ? { x: (pick.cx - b.center.x) / b.ppm, z: (pick.cy - b.center.y) / b.ppm } : { x: 0, z: 0 };
	const fixed = collide(start.x, start.z, WALKER_R, three.colliders);
	let yaw = 0;
	if (pick && pointInPolygon(pick.cx, pick.cy, pick.polygon)) {
		let far = null;
		for (const [px, py] of pick.polygon) {
			const q = { x: (px - b.center.x) / b.ppm, z: (py - b.center.y) / b.ppm };
			const d = Math.hypot(q.x - fixed.x, q.z - fixed.z);
			if (!far || d > far.d) far = { ...q, d };
		}
		if (far) yaw = Math.atan2(-(far.x - fixed.x), -(far.z - fixed.z));
	}
	three.yaw = yaw;
	three.pitch = -0.05;
	three.camera.position.set(fixed.x, EYE_M, fixed.z);
	applyLook();
	el.pad.hidden = false;
	el.hint.textContent = window.matchMedia('(pointer: fine)').matches ? 'WASD or arrow keys to walk, drag to look. Esc to leave.' : 'Use the arrows to walk and drag to look.';
	three.renderer.domElement.focus({ preventScroll: true });
}

function stopWalk() {
	three.walking = false;
	three.keys.clear();
	three.controls.enabled = true;
	el.pad.hidden = true;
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
	const sin = Math.sin(three.yaw), cos = Math.cos(three.yaw);
	let dx = (-sin * fwd + cos * side) * speed;
	let dz = (-cos * fwd - sin * side) * speed;
	const n = Math.hypot(dx, dz);
	if (fwd && side) { dx *= speed / n; dz *= speed / n; }
	const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
	let { x, z } = three.camera.position;
	for (let i = 0; i < steps; i++) {
		const q = collide(x + dx / steps, z + dz / steps, WALKER_R, three.colliders);
		x = q.x;
		z = q.z;
	}
	three.camera.position.x = x;
	three.camera.position.z = z;
	return true;
}

const WALK_KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', ShiftLeft: 'fast', ShiftRight: 'fast' };

function bindWalkInput() {
	const canvas = three.renderer.domElement;
	window.addEventListener('keydown', (e) => {
		if (!three.walking) return;
		if (e.code === 'Escape') return setMode('orbit');
		if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return;
		const k = WALK_KEYS[e.code];
		if (k) { three.keys.add(k); e.preventDefault(); }
	});
	window.addEventListener('keyup', (e) => {
		const k = WALK_KEYS[e.code];
		if (k) three.keys.delete(k);
	});
	canvas.addEventListener('pointerdown', (e) => {
		if (!three.walking) return;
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
	const end = () => (three.look = null);
	canvas.addEventListener('pointerup', end);
	canvas.addEventListener('pointercancel', end);
	for (const b of el.pad.querySelectorAll('[data-move]')) {
		const key = b.dataset.move;
		b.addEventListener('pointerdown', (e) => { e.preventDefault(); three.keys.add(key); });
		for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => three.keys.delete(key));
	}
}

function tick(now) {
	const dt = Math.min(0.1, (now - three.last) / 1000 || 0.016);
	three.last = now;
	if (three.walking) { if (walkStep(dt)) three.dirty = true; }
	else if (three.controls.update()) three.dirty = true;
	if (three.dirty) {
		three.dirty = false;
		three.renderer.render(three.scene, three.camera);
	}
}

// ---------------------------------------------------------------------------
// Share, summary, AR

function shareUrl() {
	syncUrl();
	return location.href;
}

async function copyLink() {
	const url = shareUrl();
	try {
		await navigator.clipboard.writeText(url);
		setStatus('Link copied. Anyone who opens it sees your exact configuration.', 'ok');
	} catch {
		window.prompt('Copy this link', url);
	}
}

async function downloadSummary() {
	el.pdf.disabled = true;
	try {
		const { buildSummaryPdf } = await import('./homes/summary-pdf.js');
		const q = priceSelection(state.home.options, state.selection);
		const bytes = await buildSummaryPdf({ home: state.home, quote: q, link: shareUrl(), rooms: state.rooms, plan: state.plan });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
		a.download = `${state.home.slug}-summary.pdf`;
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		setStatus('Summary downloaded.', 'ok');
	} catch (err) {
		setStatus(`The summary could not be built: ${err?.message || err}`, 'error');
	} finally {
		el.pdf.disabled = false;
	}
}

async function downloadUsd() {
	el.usd.disabled = true;
	try {
		const { exportHomeUsd } = await import('./homes/usd.js');
		const text = exportHomeUsd({ options: state.home.options, plan: state.plan, rooms: state.rooms, selection: state.selection, name: state.home.name });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
		a.download = `${state.home.slug}.usda`;
		document.body.append(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
		setStatus('USD stage downloaded. Open it in the /usd viewer to switch the options.', 'ok');
	} catch (err) {
		setStatus(`The USD stage could not be built: ${err?.message || err}`, 'error');
	} finally {
		el.usd.disabled = false;
	}
}

let modelViewerReady = null;
function loadModelViewer() {
	modelViewerReady ||= new Promise((resolve, reject) => {
		if (customElements.get('model-viewer')) return resolve();
		const s = document.createElement('script');
		s.type = 'module';
		s.src = 'https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js';
		s.onload = () => customElements.whenDefined('model-viewer').then(resolve);
		s.onerror = () => reject(new Error('The AR viewer could not be downloaded'));
		document.head.append(s);
	});
	return modelViewerReady;
}

async function viewInAr() {
	if (!three.ok) return setStatus('AR needs the 3D view, which is unavailable in this browser.', 'error');
	el.ar.disabled = true;
	setStatus('Preparing AR…');
	try {
		// Furniture is part of the house, so export everything currently in the world.
		const wasWalk = state.mode;
		setViewMode(state.shell, 'orbit');
		const buf = await new GLTFExporter().parseAsync(three.world, { binary: true });
		setViewMode(state.shell, wasWalk);
		const glb = new Blob([buf], { type: 'model/gltf-binary' });
		let shown = glb;
		try {
			const { addVariantsToGlb } = await import('./homes/khr-export.js');
			shown = new Blob([await addVariantsToGlb(buf, state.home.options, state.selection)], { type: 'model/gltf-binary' });
		} catch {
			shown = glb;
		}
		const [{ glbBlobToUsdzBlob }] = await Promise.all([import('./usdz-pipeline.js'), loadModelViewer()]);
		const usdz = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? await glbBlobToUsdzBlob(glb) : null;
		const mv = document.createElement('model-viewer');
		mv.setAttribute('src', URL.createObjectURL(shown));
		if (usdz) mv.setAttribute('ios-src', URL.createObjectURL(usdz));
		mv.setAttribute('ar', '');
		mv.setAttribute('ar-modes', 'webxr quick-look');
		mv.setAttribute('ar-scale', 'auto');
		mv.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
		document.body.append(mv);
		await new Promise((resolve, reject) => {
			mv.addEventListener('load', resolve, { once: true });
			mv.addEventListener('error', () => reject(new Error('The model could not be prepared for AR')), { once: true });
		});
		if (!mv.canActivateAR) {
			mv.remove();
			throw new Error('This device does not support AR. Open the link on a recent iPhone or Android phone.');
		}
		await mv.activateAR();
		setStatus('');
	} catch (err) {
		setStatus(err?.message || String(err), 'error');
	} finally {
		el.ar.disabled = false;
	}
}

// ---------------------------------------------------------------------------
// Ask and lead

async function post(action, body) {
	const res = await fetch(`/api/homes?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan: state.home.slug, ...body }) });
	let json = null;
	try { json = await res.json(); } catch { /* non-JSON error body */ }
	if (!res.ok) {
		const err = new Error(json?.error_description || json?.message || json?.error || `The server answered ${res.status}`);
		err.status = res.status;
		err.code = json?.error;
		throw err;
	}
	return json;
}

async function submitAsk(e) {
	e.preventDefault();
	const question = el.q.value.trim();
	if (question.length < 3) return;
	el.answer.textContent = 'Thinking…';
	try {
		const { answer } = await post('ask', { question, selection: state.selection });
		el.answer.textContent = answer;
	} catch (err) {
		el.answer.textContent = err.message;
	}
}

function openLead(kind) {
	if (!state.home.builder?.leads) {
		setStatus('This builder has not turned on online requests yet. Copy the link above and send it to them.', 'error');
		return;
	}
	state.leadKind = kind;
	el.leadTitle.textContent = kind === 'reserve' ? 'Reserve this home' : 'Talk to the builder';
	el.leadSub.textContent = `${state.home.name}, ${money(priceSelection(state.home.options, state.selection).total, state.home.options.currency)}. Your configuration goes with the request.`;
	el.lotField.hidden = kind !== 'reserve';
	el.leadErr.textContent = '';
	el.dialog.showModal();
}

async function submitLead(e) {
	e.preventDefault();
	const data = Object.fromEntries(new FormData(el.lead));
	const q = priceSelection(state.home.options, state.selection);
	el.leadSend.disabled = true;
	el.leadErr.textContent = '';
	try {
		await post('lead', { ...data, kind: state.leadKind, selection: state.selection, total: q.total, version: state.home.options.version, link: shareUrl() });
		el.dialog.close();
		setStatus(`Sent to ${state.home.builder.name || 'the builder'}. They will reply to ${data.email}.`, 'ok');
		el.lead.reset();
	} catch (err) {
		el.leadErr.textContent = err.code === 'stale_options' || err.code === 'price_mismatch'
			? 'The builder updated their prices while you were configuring. Reload the page to see the current price, then send again.'
			: err.message;
	} finally {
		el.leadSend.disabled = false;
	}
}

// ---------------------------------------------------------------------------

el.groups.addEventListener('click', (e) => {
	const b = e.target.closest('.hm-opt');
	if (!b) return;
	if (b.getAttribute('aria-disabled') === 'true') {
		showNotes([state.avail[b.dataset.option]?.reasons[0] || 'That option cannot be combined with your current choices.']);
		return;
	}
	choose(b.dataset.group, b.dataset.option);
	el.groups.querySelector(`[data-option="${CSS.escape(b.dataset.option)}"]`)?.focus({ preventScroll: true });
});
for (const b of document.querySelectorAll('.hm-mode')) b.addEventListener('click', () => setMode(b.dataset.mode));
el.linesToggle.addEventListener('click', () => {
	const open = el.lines.hidden;
	el.lines.hidden = !open;
	el.linesToggle.setAttribute('aria-expanded', String(open));
});
el.share.addEventListener('click', copyLink);
el.pdf.addEventListener('click', downloadSummary);
el.ar.addEventListener('click', viewInAr);
el.usd.addEventListener('click', downloadUsd);
el.call.addEventListener('click', () => openLead('call'));
el.reserve.addEventListener('click', () => openLead('reserve'));
el.askToggle.addEventListener('click', () => {
	el.ask.hidden = !el.ask.hidden;
	if (!el.ask.hidden) el.q.focus();
});
el.ask.addEventListener('submit', submitAsk);
el.lead.addEventListener('submit', submitLead);
el.leadCancel.addEventListener('click', () => el.dialog.close());

boot();
