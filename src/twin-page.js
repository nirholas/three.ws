// /twin/:id: a live 3D twin. Loads the twin, renders its glTF or OpenUSD scene,
// opens the SSE stream and drives bound meshes through the same pure evaluator
// the server validates with (src/twin/bindings.js). Editing, history and
// setpoint proposals all go through /api/twin/:id/*; this page never talks to a
// plant, and a setpoint only ever becomes an approval in the inbox.

import './twin-page.css';
import {
	Box3,
	Box3Helper,
	Color,
	DirectionalLight,
	GridHelper,
	HemisphereLight,
	PerspectiveCamera,
	Raycaster,
	Scene,
	Vector2,
	Vector3,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getMeshoptDecoder } from './viewer/internal.js';
import { createRenderer } from './webgl-support.js';
import { ALARM_LEVEL, evaluateBinding, validateBinding, validateBindings, worstAlarm } from './twin/bindings.js';

const $ = (id) => document.getElementById(id);
const idMatch = /^\/twin\/([0-9a-fA-F-]{36})\/?$/.exec(location.pathname);
const twinId = idMatch ? idMatch[1] : new URLSearchParams(location.search).get('id');

const state = {
	twin: null,
	bindings: [],
	samples: new Map(),
	editing: false,
	picked: null,
	nodes: new Map(), // target name -> { object, base, materials, helper, label }
	link: 'connecting',
	history: new Map(), // tag -> { at, points }
	owner: false,
};

// ── API ────────────────────────────────────────────────────────────────────

let csrf = null;
async function csrfToken() {
	if (csrf && csrf.expiresAt > Date.now() + 5000) return csrf.token;
	const res = await fetch('/api/csrf-token', { credentials: 'include' });
	if (!res.ok) throw apiError('unauthorized', 'Sign in to change this twin.', res.status);
	const body = await res.json();
	const data = body.data || body;
	csrf = { token: data.token, expiresAt: Date.now() + ((data.expires_in || 3600) - 30) * 1000 };
	return csrf.token;
}

function apiError(code, message, status, extra = {}) {
	return Object.assign(new Error(message), { code, status, ...extra });
}

async function api(path, { method = 'GET', body } = {}) {
	const headers = { accept: 'application/json' };
	if (body) headers['content-type'] = 'application/json';
	if (method !== 'GET') {
		headers['x-csrf-token'] = await csrfToken();
		csrf = null;
	}
	let res;
	try {
		res = await fetch(path, { method, headers, credentials: 'include', body: body ? JSON.stringify(body) : undefined });
	} catch {
		throw apiError('unreachable', 'three.ws could not be reached. Check your connection and try again.', 0);
	}
	const text = await res.text();
	let payload = null;
	try {
		payload = text ? JSON.parse(text) : null;
	} catch {
		payload = null;
	}
	if (!res.ok) {
		throw apiError(payload?.code || payload?.error || 'call_failed', payload?.error_description || payload?.message || `Request failed (${res.status}).`, res.status, { payload });
	}
	return payload?.data ?? payload;
}

// ── state screens ──────────────────────────────────────────────────────────

function showState(title, message, action) {
	const el = $('tw-state');
	el.replaceChildren();
	const h = document.createElement('h2');
	h.textContent = title;
	const p = document.createElement('p');
	p.textContent = message;
	el.append(h, p);
	if (action) {
		const a = document.createElement(action.href ? 'a' : 'button');
		a.className = 'tw-btn tw-btn--primary';
		a.textContent = action.label;
		if (action.href) a.href = action.href;
		else a.addEventListener('click', action.run);
		el.append(a);
	}
	el.hidden = false;
}

function hideState() {
	$('tw-state').hidden = true;
}

// ── three.js scene ─────────────────────────────────────────────────────────

let renderer;
let scene;
let camera;
let controls;
let root = null;
const raycaster = new Raycaster();
const pointer = new Vector2();
let dirty = true;
let renders = 0;

function initScene() {
	const canvas = $('tw-canvas');
	// No fallback target: this page has its own no-WebGL state (see startScene),
	// which keeps the live tag list, so the factory mounts no panel over it.
	renderer = createRenderer({ canvas, antialias: true, alpha: false });
	renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
	scene = new Scene();
	scene.background = new Color(getComputedStyle(document.body).backgroundColor || '#0b0d12');
	camera = new PerspectiveCamera(50, 1, 0.05, 5000);
	camera.position.set(6, 5, 8);
	controls = new OrbitControls(camera, canvas);
	controls.enableDamping = true;
	controls.addEventListener('change', () => (dirty = true));
	scene.add(new HemisphereLight(0xffffff, 0x303844, 1.4));
	const sun = new DirectionalLight(0xffffff, 2);
	sun.position.set(5, 10, 6);
	scene.add(sun);
	const grid = new GridHelper(40, 40, 0x3a4152, 0x242938);
	scene.add(grid);
	const resize = () => {
		const r = canvas.parentElement.getBoundingClientRect();
		renderer.setSize(r.width, r.height, false);
		camera.aspect = r.width / Math.max(1, r.height);
		camera.updateProjectionMatrix();
		dirty = true;
	};
	new ResizeObserver(resize).observe(canvas.parentElement);
	resize();
	canvas.addEventListener('pointermove', onHover);
	canvas.addEventListener('pointerleave', () => ($('tw-tip').hidden = true));
	canvas.addEventListener('click', onPick);
	requestAnimationFrame(frame);
}

function frame(now) {
	requestAnimationFrame(frame);
	if (document.hidden) return;
	const alarming = [...state.nodes.values()].some((n) => n.helper?.visible);
	if (alarming) {
		for (const n of state.nodes.values()) if (n.helper?.visible) n.helper.material.opacity = 0.55 + 0.45 * Math.abs(Math.sin(now / 350));
		dirty = true;
	}
	controls.update();
	if (!dirty) return;
	dirty = false;
	renderer.render(scene, camera);
	renders++;
	placeLabels();
}

async function loadModel(url) {
	const lower = url.split(/[?#]/)[0].toLowerCase();
	let obj;
	if (/\.(usd|usda|usdc|usdz)$/.test(lower)) {
		const { openUsd } = await import('./usd/usd-loader.js');
		obj = (await openUsd(url)).scene;
	} else {
		const loader = new GLTFLoader();
		loader.setMeshoptDecoder(await getMeshoptDecoder());
		obj = (await loader.loadAsync(url)).scene;
	}
	if (root) scene.remove(root);
	root = obj;
	scene.add(root);
	const box = new Box3().setFromObject(root);
	const size = box.getSize(new Vector3());
	const center = box.getCenter(new Vector3());
	const radius = Math.max(size.x, size.y, size.z, 0.5);
	controls.target.copy(center);
	camera.position.copy(center).add(new Vector3(radius * 0.9, radius * 0.7, radius * 1.1));
	camera.near = radius / 500;
	camera.far = radius * 50;
	camera.updateProjectionMatrix();
	dirty = true;
}

function targetObject(name) {
	return root ? root.getObjectByName(name) : null;
}

function prepareNodes() {
	for (const n of state.nodes.values()) {
		scene.remove(n.helper);
		n.helper.dispose?.();
		n.label.remove();
	}
	state.nodes.clear();
	for (const target of new Set(state.bindings.map((b) => b.target))) {
		const object = targetObject(target);
		if (!object) continue;
		const materials = [];
		object.traverse((o) => {
			if (!o.isMesh) return;
			const own = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => {
				const c = m.clone();
				c.userData.baseColor = m.color ? m.color.clone() : null;
				c.userData.baseOpacity = m.opacity;
				c.userData.baseTransparent = m.transparent;
				return c;
			});
			o.material = Array.isArray(o.material) ? own : own[0];
			materials.push(...own);
		});
		const helper = new Box3Helper(new Box3(), 0xffb020);
		helper.material.transparent = true;
		helper.visible = false;
		scene.add(helper);
		const label = document.createElement('div');
		label.className = 'tw-label';
		label.hidden = true;
		$('tw-labels').append(label);
		state.nodes.set(target, { object, materials, helper, label, base: { position: object.position.clone(), quaternion: object.quaternion.clone() } });
	}
	applyAll();
}

// Read-only probe for anyone measuring the page (scripts/twin-browser-check.mjs):
// the current colour of a bound node and how many frames have been painted.
window.__twinScene = {
	renders: () => renders,
	color: (target) => {
		const node = target ? state.nodes.get(target) : state.nodes.values().next().value;
		const m = node?.materials?.find((x) => x.color);
		return m ? m.color.getHexString() : null;
	},
};

const AXIS = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };
const ALARM_COLOR = { amber: 0xffb020, red: 0xff4d4d };

function applyAll() {
	for (const [target, node] of state.nodes) {
		const results = state.bindings.filter((b) => b.target === target).map((b) => ({ b, r: evaluateBinding(b, state.samples.get(b.tag)) }));
		const ghost = results.length > 0 && results.every(({ r }) => r.ghost);
		node.object.position.copy(node.base.position);
		node.object.quaternion.copy(node.base.quaternion);
		for (const { b, r } of results) {
			if (r.rotationDeg !== null) node.object.rotateOnAxis(AXIS[b.rotate.axis], (r.rotationDeg * Math.PI) / 180);
			if (r.translation !== null) node.object.position.addScaledVector(AXIS[b.translate.axis], r.translation);
		}
		const colored = results.find(({ r }) => r.color)?.r.color;
		for (const m of node.materials) {
			if (m.color && m.userData.baseColor) m.color.copy(colored ? new Color(colored) : m.userData.baseColor);
			m.transparent = ghost ? true : m.userData.baseTransparent;
			m.opacity = ghost ? 0.35 : m.userData.baseOpacity;
		}
		const level = worstAlarm(results.map(({ r }) => r.alarm));
		node.alarm = level;
		node.helper.visible = level !== ALARM_LEVEL.NONE;
		if (node.helper.visible) {
			node.helper.box.setFromObject(node.object);
			node.helper.material.color.setHex(ALARM_COLOR[level]);
		}
		const readouts = results.map(({ r }) => r.readout).filter(Boolean);
		node.label.hidden = readouts.length === 0;
		node.label.textContent = readouts.join('  ');
		node.label.dataset.ghost = ghost ? '1' : '0';
		node.label.dataset.alarm = level;
	}
	dirty = true;
	renderTags();
	renderSummary();
}

const tmp = new Vector3();
function placeLabels() {
	const rect = renderer.domElement.getBoundingClientRect();
	for (const node of state.nodes.values()) {
		if (node.label.hidden) continue;
		const box = new Box3().setFromObject(node.object);
		tmp.set((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2).project(camera);
		const visible = tmp.z < 1 && tmp.z > -1;
		node.label.style.display = visible ? '' : 'none';
		node.label.style.left = `${((tmp.x + 1) / 2) * rect.width}px`;
		node.label.style.top = `${((1 - tmp.y) / 2) * rect.height}px`;
	}
}

/** The nearest ancestor (or self) that carries a name, so clicking a sub-mesh binds the part, not a triangle soup. */
function namedAncestor(obj) {
	for (let o = obj; o && o !== root?.parent; o = o.parent) if (o.name) return o;
	return obj;
}

function pick(event) {
	if (!root) return null;
	const rect = renderer.domElement.getBoundingClientRect();
	pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
	raycaster.setFromCamera(pointer, camera);
	const hit = raycaster.intersectObject(root, true).find((h) => h.object.isMesh);
	if (!hit) return null;
	// Prefer an ancestor that already has bindings, so hover and edit agree with what is drawn.
	for (let o = hit.object; o; o = o.parent) if (o.name && state.nodes.has(o.name)) return o;
	return namedAncestor(hit.object);
}

function onPick(event) {
	// Touch has no hover: a tap on a bound part opens the same value and history card.
	if (!state.editing) return void onHover(event);
	const obj = pick(event);
	if (!obj) return;
	state.picked = obj.name;
	$('tw-picked').textContent = `Selected: ${obj.name}`;
	$('tw-form').hidden = false;
	renderExisting();
	loadBrowse('');
}

let hoverToken = 0;
async function onHover(event) {
	const tip = $('tw-tip');
	const obj = pick(event);
	const node = obj && state.nodes.get(obj.name);
	if (!node) {
		tip.hidden = true;
		return;
	}
	const rect = $('tw-stage').getBoundingClientRect();
	tip.style.left = `${Math.min(event.clientX - rect.left + 14, rect.width - 220)}px`;
	tip.style.top = `${Math.max(event.clientY - rect.top - 10, 4)}px`;
	const bound = state.bindings.filter((b) => b.target === obj.name);
	const tag = bound[0].tag;
	const sample = state.samples.get(tag);
	const token = ++hoverToken;
	tip.replaceChildren();
	const head = document.createElement('strong');
	head.textContent = obj.name;
	const line = document.createElement('div');
	line.textContent = `${tagName(tag)}: ${sample ? `${sample.value} (${sample.quality})` : 'no data yet'}`;
	tip.append(head, line);
	tip.hidden = false;
	const points = await historyFor(tag);
	if (token !== hoverToken || tip.hidden) return;
	tip.append(sparkline(points));
}

async function historyFor(tag) {
	const cached = state.history.get(tag);
	if (cached && Date.now() - cached.at < 30_000) return cached.points;
	let points = [];
	try {
		const from = new Date(Date.now() - 3600_000).toISOString();
		points = (await api(`/api/twin/${twinId}/history?tag=${encodeURIComponent(tag)}&from=${encodeURIComponent(from)}&points=60`)).points || [];
	} catch {
		points = [];
	}
	state.history.set(tag, { at: Date.now(), points });
	return points;
}

function sparkline(points) {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('width', '180');
	svg.setAttribute('height', '36');
	svg.setAttribute('role', 'img');
	if (points.length < 2) {
		svg.setAttribute('aria-label', 'Not enough history yet');
		const t = document.createElementNS(ns, 'text');
		t.setAttribute('x', '0');
		t.setAttribute('y', '22');
		t.setAttribute('fill', 'currentColor');
		t.setAttribute('font-size', '11');
		t.textContent = 'History builds while someone watches';
		svg.append(t);
		return svg;
	}
	const ys = points.map((p) => p.avg);
	const lo = Math.min(...ys);
	const hi = Math.max(...ys);
	const span = hi - lo || 1;
	const d = points.map((p, i) => `${i ? 'L' : 'M'}${((i / (points.length - 1)) * 178 + 1).toFixed(1)},${(34 - ((p.avg - lo) / span) * 32).toFixed(1)}`).join('');
	svg.setAttribute('aria-label', `Last hour, from ${lo.toFixed(2)} to ${hi.toFixed(2)}`);
	const path = document.createElementNS(ns, 'path');
	path.setAttribute('d', d);
	path.setAttribute('fill', 'none');
	path.setAttribute('stroke', '#6aa7ff');
	path.setAttribute('stroke-width', '1.5');
	svg.append(path);
	return svg;
}

// ── side panel ─────────────────────────────────────────────────────────────

function tagName(tag) {
	const aas = state.twin?.asset_model?.tags?.[tag]?.name;
	return aas || tag.split('#').pop().split(';').pop();
}

function renderTags() {
	const list = $('tw-tags');
	list.replaceChildren();
	const tags = [...new Set(state.bindings.map((b) => b.tag))];
	$('tw-tags-empty').hidden = tags.length > 0;
	for (const tag of tags) {
		const s = state.samples.get(tag);
		const bound = state.bindings.filter((b) => b.tag === tag);
		const level = worstAlarm(bound.map((b) => evaluateBinding(b, s).alarm));
		const li = document.createElement('li');
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.dataset.quality = s?.quality || 'none';
		btn.dataset.alarm = level;
		const left = document.createElement('span');
		left.textContent = tagName(tag);
		const small = document.createElement('small');
		small.textContent = `${bound[0].target} · ${s?.quality || 'no data'}`;
		left.append(small);
		const right = document.createElement('span');
		right.textContent = s ? String(s.value) : 'no data';
		btn.append(left, right);
		btn.addEventListener('click', () => focusTarget(bound[0].target));
		li.append(btn);
		list.append(li);
	}
	const sel = $('w-tag');
	const keep = sel.value;
	sel.replaceChildren(...tags.map((t) => Object.assign(document.createElement('option'), { value: t, textContent: tagName(t) })));
	if (tags.includes(keep)) sel.value = keep;
	$('tw-write').hidden = !state.owner || tags.length === 0;
}

function renderSummary() {
	const level = worstAlarm([...state.nodes.values()].map((n) => n.alarm || ALARM_LEVEL.NONE));
	const el = $('tw-alarm');
	el.hidden = level === ALARM_LEVEL.NONE;
	el.dataset.level = level;
	el.textContent = level === ALARM_LEVEL.RED ? 'red alarm' : 'amber alarm';
	const link = $('tw-link');
	link.dataset.state = state.link === 'live' ? 'live' : 'down';
	link.textContent = state.link === 'live' ? 'live' : state.link;
}

function focusTarget(name) {
	const node = state.nodes.get(name);
	if (!node) return;
	const box = new Box3().setFromObject(node.object);
	controls.target.copy(box.getCenter(new Vector3()));
	dirty = true;
}

function renderExisting() {
	const wrap = $('tw-existing');
	wrap.replaceChildren();
	for (const b of state.bindings.filter((x) => x.target === state.picked)) {
		const row = document.createElement('div');
		row.className = 'tw-existing-row';
		const label = document.createElement('span');
		label.textContent = `${tagName(b.tag)} (${['color', 'rotate', 'translate', 'readout', 'alarm'].filter((k) => b[k]).join(', ')})`;
		const del = document.createElement('button');
		del.type = 'button';
		del.className = 'tw-btn';
		del.textContent = 'Remove';
		del.addEventListener('click', () => saveBindings(state.bindings.filter((x) => x.id !== b.id)));
		row.append(label, del);
		wrap.append(row);
	}
}

let browseToken = 0;
let browsed = [];
async function loadBrowse(path) {
	const token = ++browseToken;
	try {
		const out = await api(`/api/twin/${twinId}/browse?limit=200${path ? `&path=${encodeURIComponent(path)}` : ''}`);
		if (token !== browseToken) return;
		browsed = out.tags || [];
	} catch {
		browsed = [];
	}
	renderPick();
}

function renderPick() {
	const q = $('tw-tagq').value.trim().toLowerCase();
	const list = $('tw-pick');
	list.replaceChildren();
	for (const t of browsed.filter((x) => !q || `${x.name} ${x.id}`.toLowerCase().includes(q)).slice(0, 80)) {
		const li = document.createElement('li');
		const b = document.createElement('button');
		b.type = 'button';
		b.setAttribute('role', 'option');
		b.textContent = `${t.aas?.name || t.name || t.id}  ${t.unit ? `(${t.unit})` : ''}`;
		b.title = t.id;
		b.addEventListener('click', () => {
			$('tw-tag').value = t.id;
			if (t.unit && !$('o-unit').value) $('o-unit').value = t.unit;
			if (!$('o-label').value) $('o-label').value = t.aas?.name || t.name || '';
		});
		li.append(b);
		list.append(li);
	}
}

function formBinding() {
	const n = (id) => $(id).value;
	const b = { id: `b${Date.now().toString(36)}`, target: state.picked, tag: n('tw-tag').trim() };
	if ($('fx-color').checked) b.color = { stops: [{ value: n('c-lo'), color: n('c-lo-c') }, { value: n('c-hi'), color: n('c-hi-c') }] };
	if ($('fx-rotate').checked) b.rotate = { axis: n('r-axis'), inMin: n('r-in0'), inMax: n('r-in1'), degMin: n('r-d0'), degMax: n('r-d1') };
	if ($('fx-translate').checked) b.translate = { axis: n('t-axis'), inMin: n('t-in0'), inMax: n('t-in1'), outMin: n('t-o0'), outMax: n('t-o1') };
	if ($('fx-readout').checked) b.readout = { label: n('o-label'), unit: n('o-unit'), decimals: n('o-dec') };
	if ($('fx-alarm').checked) b.alarm = { lowRed: n('a-lr'), lowAmber: n('a-la'), highAmber: n('a-ha'), highRed: n('a-hr') };
	return b;
}

async function saveBindings(next) {
	const checked = validateBindings(next);
	if (!checked.ok) {
		showFormError(checked.errors[0]);
		return false;
	}
	const btn = $('tw-save');
	btn.disabled = true;
	try {
		const out = await api(`/api/twin/${twinId}`, { method: 'PATCH', body: { bindings: checked.bindings } });
		state.twin = out.twin;
		state.bindings = out.twin.bindings || [];
		prepareNodes();
		renderExisting();
		showFormError(null);
		await openStream();
		return true;
	} catch (err) {
		showFormError(err.message);
		return false;
	} finally {
		btn.disabled = false;
	}
}

function showFormError(msg) {
	const el = $('tw-form-error');
	el.hidden = !msg;
	el.textContent = msg || '';
}

// ── live stream ────────────────────────────────────────────────────────────

let source = null;
async function openStream() {
	source?.close();
	if (!state.bindings.length) {
		state.link = 'idle';
		renderSummary();
		return;
	}
	source = new EventSource(`/api/twin/${twinId}/stream`, { withCredentials: true });
	const ingest = (s) => {
		if (s?.tag) state.samples.set(s.tag, s);
	};
	source.addEventListener('snapshot', (e) => {
		for (const [tag, s] of Object.entries(JSON.parse(e.data))) ingest({ ...s, tag });
		applyAll();
	});
	source.addEventListener('sample', (e) => {
		ingest(JSON.parse(e.data));
		applyAll();
	});
	source.addEventListener('status', (e) => {
		const s = JSON.parse(e.data);
		state.link = s.connected ? 'live' : s.state || 'offline';
		renderSummary();
	});
	source.onerror = () => {
		state.link = 'reconnecting';
		renderSummary();
	};
}

// ── boot ───────────────────────────────────────────────────────────────────

async function boot() {
	if (!twinId) {
		$('tw-skeleton').hidden = true;
		showState('No twin selected', 'Open a twin from your list, or connect a new one.', { label: 'Go to twins', href: '/twin/new' });
		return;
	}
	let twin;
	try {
		twin = (await api(`/api/twin/${twinId}`)).twin;
	} catch (err) {
		$('tw-skeleton').hidden = true;
		$('tw-title').textContent = 'Twin unavailable';
		const signin = err.status === 401;
		showState(signin ? 'Sign in to see this twin' : err.status === 404 ? 'Twin not found' : 'Could not load the twin', err.message, signin ? { label: 'Sign in', href: `/login?next=${encodeURIComponent(location.pathname)}` } : { label: 'Try again', run: () => location.reload() });
		return;
	}
	state.twin = twin;
	state.bindings = twin.bindings || [];
	state.owner = true;
	$('tw-title').textContent = twin.label || 'Live twin';
	document.title = `${twin.label || 'Live twin'} · three.ws`;
	$('tw-edit').hidden = false;

	if (!startScene()) {
		$('tw-skeleton').hidden = true;
		showState('This browser cannot draw the 3D view', 'The tag list on the right still updates live. Try a current Chrome, Safari or Firefox for the 3D scene.');
		renderTags();
		await openStream();
		return;
	}
	const url = twin.scene?.glb_url || twin.scene?.usd_url;
	if (!url) {
		$('tw-skeleton').hidden = true;
		$('tw-scene-card').hidden = false;
		showState('This twin has no 3D model yet', 'Add a glTF or OpenUSD file by URL in the Scene card. Live tags are available meanwhile.');
		renderTags();
		await openStream();
		return;
	}
	try {
		await loadModel(url);
	} catch (err) {
		$('tw-skeleton').hidden = true;
		$('tw-scene-card').hidden = false;
		showState('The 3D model could not be loaded', err.message || 'Check the model URL in the Scene card.');
		renderTags();
		await openStream();
		return;
	}
	$('tw-skeleton').hidden = true;
	hideState();
	prepareNodes();
	await openStream();
}

// Start the 3D scene. False when this device cannot start WebGL, whether the
// probe says so or the driver refuses the context after the probe passed.
function startScene() {
	try {
		initScene();
		return true;
	} catch (err) {
		if (err?.webglUnavailable) return false;
		throw err;
	}
}

$('tw-edit').addEventListener('click', () => {
	state.editing = !state.editing;
	$('tw-edit').setAttribute('aria-pressed', String(state.editing));
	$('tw-editor').hidden = !state.editing;
	$('tw-scene-card').hidden = !state.editing && Boolean(state.twin?.scene?.glb_url || state.twin?.scene?.usd_url);
	renderer && (renderer.domElement.style.cursor = state.editing ? 'crosshair' : '');
});
$('tw-tagq').addEventListener('input', renderPick);
$('tw-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	if (!state.picked) return showFormError('Click a part of the model first.');
	const b = formBinding();
	const v = validateBinding(b);
	if (!v.ok) return showFormError(v.errors[0]);
	if (!v.binding.tag) return showFormError('Choose or type a tag.');
	await saveBindings([...state.bindings, v.binding]);
});
$('tw-scene-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const url = $('tw-scene-url').value.trim();
	const key = /\.(usd|usda|usdc|usdz)(\?|#|$)/i.test(url) ? 'usd_url' : 'glb_url';
	try {
		const out = await api(`/api/twin/${twinId}`, { method: 'PATCH', body: { scene: { [key]: url } } });
		state.twin = out.twin;
		location.reload();
	} catch (err) {
		showState('Could not save the model', err.message, { label: 'Dismiss', run: hideState });
	}
});
$('tw-write-form').addEventListener('submit', async (e) => {
	e.preventDefault();
	const note = $('tw-write-note');
	note.hidden = false;
	note.textContent = 'Sending for approval';
	const raw = $('w-value').value.trim();
	const value = raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw === 'true' ? true : raw === 'false' ? false : raw;
	try {
		await api(`/api/twin/${twinId}/write`, { method: 'POST', body: { tag: $('w-tag').value, value, reason: $('w-reason').value } });
		note.textContent = 'Unexpected reply: the server must ask for approval.';
	} catch (err) {
		if (err.code === 'approval_required') {
			note.replaceChildren(document.createTextNode('Waiting for approval. Nothing was sent to the plant. '), Object.assign(document.createElement('a'), { href: '/approvals', textContent: 'Open the approvals inbox' }));
		} else {
			note.textContent = err.message;
		}
	}
});

boot();
