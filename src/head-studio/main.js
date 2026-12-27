// Head Studio (/head-studio): Google's GNM Head parametric model running fully
// in the browser. The model math lives in src/gnm/ and runs in a worker
// (./worker.js); this file owns the viewer, the controls and GLB export.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createRenderer } from '../webgl-support.js';
import { STAGE, EXPOSURE, LENS, ORBIT, cappedPixelRatio } from '../render/standards.js';
import { GNM_ASSET_URL } from '../gnm/asset.js';
import {
	GENDERS,
	ETHNICITIES,
	EXPRESSIONS,
	SEMANTIC_EXPRESSIONS,
	SEED_MAX,
	COEFF_LIMIT,
	POSE_LIMIT,
	COEFF_GROUPS,
	POSE_FIELDS,
	defaultSemantic,
	defaultBlend,
	defaultAdvanced,
	pythonSnippet,
	randomSettings,
} from './params.js';

const MODES = ['semantic', 'blend', 'advanced'];
// Albedo per part, written as vertex colours so one draw call per part can
// still show the iris, pupil, gums and inner mouth. Roughness per material.
const COLORS = {
	skin: 0xb79c8a,
	eye: 0xe6e2da,
	teeth: 0xe4d9c6,
	tongue: 0xad5852,
	irises: 0x5a4434,
	pupils: 0x0b0b0b,
	gums: 0xbd6c69,
	mouth_sock: 0x6e3838,
};
const ROUGHNESS = { skin: 0.6, left_eye: 0.25, right_eye: 0.25, upper_teeth_and_gums: 0.38, lower_teeth_and_gums: 0.38, tongue: 0.5 };

function partColor(component, detail) {
	if (detail === 'irises' || detail === 'pupils' || detail === 'gums' || detail === 'mouth_sock') return COLORS[detail];
	if (component === 'skin') return COLORS.skin;
	if (component === 'tongue') return COLORS.tongue;
	if (component.endsWith('_eye')) return COLORS.eye;
	return COLORS.teeth;
}

const $ = (id) => document.getElementById(id);
const app = $('hs-app');
const canvas = $('hs-canvas');

const state = {
	mode: 'semantic',
	semantic: defaultSemantic(),
	blend: defaultBlend(),
	advanced: defaultAdvanced(),
	view: 'clay',
	lastInputs: null,
};

const label = (s) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

// ── URL state ───────────────────────────────────────────────────────────────

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, lo, hi, fallback) => {
	const n = Number(v);
	return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
};
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);

function readHash() {
	const p = new URLSearchParams(location.hash.slice(1));
	const mode = oneOf(p.get('mode'), MODES, 'semantic');
	state.mode = mode;
	if (mode === 'semantic') {
		const d = defaultSemantic();
		state.semantic = {
			gender: oneOf(p.get('gender'), GENDERS, d.gender),
			ethnicity: oneOf(p.get('ethnicity'), ETHNICITIES, d.ethnicity),
			expression: oneOf(p.get('expression'), SEMANTIC_EXPRESSIONS, d.expression),
			seed: Math.round(num(p.get('seed'), 0, SEED_MAX, d.seed)),
			yaw: num(p.get('yaw'), -POSE_LIMIT, POSE_LIMIT, 0),
			pitch: num(p.get('pitch'), -POSE_LIMIT, POSE_LIMIT, 0),
			roll: num(p.get('roll'), -POSE_LIMIT, POSE_LIMIT, 0),
		};
	} else if (mode === 'blend') {
		const d = defaultBlend();
		state.blend = {
			gender_mix: num(p.get('gender_mix'), 0, 1, d.gender_mix),
			ethnicity_1: oneOf(p.get('ethnicity_1'), ETHNICITIES, d.ethnicity_1),
			ethnicity_2: oneOf(p.get('ethnicity_2'), ETHNICITIES, d.ethnicity_2),
			ethnicity_mix: num(p.get('ethnicity_mix'), 0, 1, d.ethnicity_mix),
			expression_1: oneOf(p.get('expression_1'), EXPRESSIONS, d.expression_1),
			expression_2: oneOf(p.get('expression_2'), EXPRESSIONS, d.expression_2),
			expression_mix: num(p.get('expression_mix'), 0, 1, d.expression_mix),
			seed: Math.round(num(p.get('seed'), 0, SEED_MAX, d.seed)),
			yaw: num(p.get('yaw'), -POSE_LIMIT, POSE_LIMIT, 0),
			pitch: num(p.get('pitch'), -POSE_LIMIT, POSE_LIMIT, 0),
			roll: num(p.get('roll'), -POSE_LIMIT, POSE_LIMIT, 0),
		};
	} else {
		const s = defaultAdvanced();
		for (const g of COEFF_GROUPS) {
			const raw = (p.get(g.key) || '').split(',');
			s[g.key] = s[g.key].map((_, i) => num(raw[i], -COEFF_LIMIT, COEFF_LIMIT, 0));
		}
		for (const f of POSE_FIELDS) s[f.key] = num(p.get(f.key), f.min, f.max, 0);
		state.advanced = s;
	}
}

function writeHash() {
	const s = state[state.mode];
	const p = new URLSearchParams({ mode: state.mode });
	for (const [k, v] of Object.entries(s)) {
		if (Array.isArray(v)) {
			if (v.some((x) => x !== 0)) p.set(k, v.join(','));
		} else if (state.mode !== 'advanced' || v !== 0) {
			p.set(k, String(v));
		}
	}
	history.replaceState(null, '', `${location.pathname}${location.search}#${p}`);
}

// ── Viewer ──────────────────────────────────────────────────────────────────

let renderer;
let scene;
let camera;
let controls;
let mesh;
let geometry;
let topology;
let needsRender = true;

function initViewer() {
	renderer = createRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }, { fallback: canvas });
	renderer.setPixelRatio(cappedPixelRatio());
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = EXPOSURE.neutral;
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	scene = new THREE.Scene();
	scene.background = new THREE.Color(STAGE.base);
	const pmrem = new THREE.PMREMGenerator(renderer);
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	scene.environmentIntensity = 0.55;
	pmrem.dispose();
	const key = new THREE.DirectionalLight(0xffffff, 1.6);
	key.position.set(0.7, 0.9, 1.1);
	scene.add(key);
	const rim = new THREE.DirectionalLight(0xbcd2ff, 0.9);
	rim.position.set(-0.8, 0.6, -1);
	scene.add(rim);

	camera = new THREE.PerspectiveCamera(LENS.tele, 1, 0.01, 20);
	controls = new OrbitControls(camera, canvas);
	controls.enableDamping = true;
	controls.dampingFactor = ORBIT.dampingFactor;
	controls.minDistance = 0.25;
	controls.maxDistance = 3;
	controls.addEventListener('change', () => (needsRender = true));

	const resize = () => {
		const { clientWidth: w, clientHeight: h } = canvas.parentElement;
		if (!w || !h) return;
		renderer.setSize(w, h, false);
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		needsRender = true;
	};
	new ResizeObserver(resize).observe(canvas.parentElement);
	resize();

	const tick = () => {
		requestAnimationFrame(tick);
		controls.update();
		if (needsRender) {
			needsRender = false;
			renderer.render(scene, camera);
		}
	};
	tick();
}

function buildMesh(topo, info) {
	topology = topo;
	const count = topo.source.length;
	geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
	geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
	geometry.setAttribute('uv', new THREE.BufferAttribute(topo.uv, 2));
	geometry.setIndex(new THREE.BufferAttribute(topo.index, 1));

	// Vertex colours: the part's albedo, refined by the surface detail.
	const partOf = new Array(count);
	for (const g of topo.groups) for (let i = g.start; i < g.start + g.count; i++) partOf[topo.index[i]] = g.component;
	const colors = new Float32Array(count * 3);
	const c = new THREE.Color();
	for (let i = 0; i < count; i++) {
		c.setHex(partColor(partOf[i], info.vertexDetail[topo.detail[i]]));
		colors[i * 3] = c.r;
		colors[i * 3 + 1] = c.g;
		colors[i * 3 + 2] = c.b;
	}
	geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

	const materials = topo.groups.map((g, i) => {
		geometry.addGroup(g.start, g.count, i);
		const m =
			g.layer === 'cornea'
				? new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.14, depthWrite: false })
				: new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: ROUGHNESS[g.component] ?? 0.6, metalness: 0 });
		m.name = g.layer === 'cornea' ? `${g.component}_cornea` : g.component;
		m.userData.layer = g.layer;
		return m;
	});
	mesh = new THREE.Mesh(geometry, materials);
	mesh.name = 'GNM Head';
	scene.add(mesh);
	applyView();
}

function updateMesh(positions, normals) {
	const pos = geometry.attributes.position.array;
	const nor = geometry.attributes.normal.array;
	const src = topology.source;
	for (let i = 0; i < src.length; i++) {
		const s = src[i] * 3;
		const d = i * 3;
		pos[d] = positions[s];
		pos[d + 1] = positions[s + 1];
		pos[d + 2] = positions[s + 2];
		nor[d] = normals[s];
		nor[d + 1] = normals[s + 1];
		nor[d + 2] = normals[s + 2];
	}
	geometry.attributes.position.needsUpdate = true;
	geometry.attributes.normal.needsUpdate = true;
	geometry.computeBoundingSphere();
	geometry.computeBoundingBox();
	needsRender = true;
}

let framed = false;
function frameCamera(reset = false) {
	if (framed && !reset) return;
	framed = true;
	const box = geometry.boundingBox;
	const center = box.getCenter(new THREE.Vector3());
	const size = box.getSize(new THREE.Vector3());
	const radius = Math.max(size.x, size.y, size.z) * 0.62;
	const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2));
	controls.target.copy(center);
	camera.position.set(center.x + dist * 0.28, center.y + dist * 0.08, center.z + dist * 0.96);
	camera.near = dist / 50;
	camera.far = dist * 20;
	camera.updateProjectionMatrix();
	controls.update();
	needsRender = true;
}

function applyView() {
	if (!mesh) return;
	for (const m of mesh.material) {
		m.wireframe = state.view === 'wire';
		if (m.userData.layer === 'cornea') m.visible = state.view !== 'wire';
		m.needsUpdate = true;
	}
	for (const btn of document.querySelectorAll('[data-view]')) btn.setAttribute('aria-pressed', String(btn.dataset.view === state.view));
	needsRender = true;
}

// ── Worker plumbing (latest request wins) ───────────────────────────────────

let worker;
let busy = false;
let pending = false;
let requestId = 0;

function setState(next, message) {
	app.dataset.state = next;
	app.setAttribute('aria-busy', String(next === 'loading'));
	if (message) $('hs-error-message').textContent = message;
}

function startWorker() {
	if (worker) worker.terminate();
	busy = false;
	pending = false;
	setState('loading');
	$('hs-progress-bar').style.width = '0%';
	$('hs-progress-text').textContent = 'Downloading the model…';
	worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
	worker.onmessage = onWorkerMessage;
	worker.onerror = (e) => {
		e.preventDefault();
		setState('error', 'The model worker stopped unexpectedly. Reload the page to try again.');
	};
	worker.postMessage({ type: 'init', url: GNM_ASSET_URL });
}

function onWorkerMessage({ data }) {
	if (data.type === 'progress') {
		const pct = data.total ? Math.round((data.loaded / data.total) * 100) : 0;
		$('hs-progress-bar').style.width = `${pct}%`;
		$('hs-progress').setAttribute('aria-valuenow', String(pct));
		const mb = (n) => (n / 1e6).toFixed(1);
		$('hs-progress-text').textContent = data.total
			? `Downloading the model… ${mb(data.loaded)} of ${mb(data.total)} MB`
			: `Downloading the model… ${mb(data.loaded)} MB`;
	} else if (data.type === 'ready') {
		if (!mesh) buildMesh(data.topology, data.info);
		$('hs-stat-mesh').textContent = `${data.info.vertices.toLocaleString()} vertices · ${data.info.triangles.toLocaleString()} triangles`;
		$('hs-progress-text').textContent = 'Building the head…';
		requestCompute();
	} else if (data.type === 'result') {
		busy = false;
		updateMesh(data.positions, data.normals);
		frameCamera();
		state.lastInputs = { rotations: data.rotations, translation: data.translation };
		$('hs-stat-time').textContent = `computed in ${Math.max(1, Math.round(data.ms))} ms`;
		updatePython();
		if (app.dataset.state !== 'ready') setState('ready');
		if (pending) requestCompute();
	} else if (data.type === 'error') {
		busy = false;
		if (!mesh || app.dataset.state === 'loading') setState('error', data.message);
		else showToast(data.message);
	}
}

function requestCompute() {
	if (!worker) return;
	if (busy) {
		pending = true;
		return;
	}
	pending = false;
	busy = true;
	worker.postMessage({ type: 'compute', id: ++requestId, mode: state.mode, settings: structuredClone(state[state.mode]) });
}

function changed() {
	writeHash();
	requestCompute();
}

// ── Controls ────────────────────────────────────────────────────────────────

let uid = 0;
function field(labelText, control, extra) {
	const wrap = document.createElement('div');
	wrap.className = 'hs-field';
	const id = `hs-f${++uid}`;
	control.id = id;
	const lab = document.createElement('label');
	lab.htmlFor = id;
	lab.textContent = labelText;
	const head = document.createElement('div');
	head.className = 'hs-field__head';
	head.append(lab);
	if (extra) head.append(extra);
	wrap.append(head, control);
	return wrap;
}

function select(labelText, options, get, set, fmt = label) {
	const el = document.createElement('select');
	el.className = 'hs-select';
	for (const o of options) el.add(new Option(fmt(o), o));
	el.value = get();
	el.addEventListener('change', () => {
		set(el.value);
		changed();
	});
	el.sync = () => (el.value = get());
	return field(labelText, el);
}

function slider(labelText, { min, max, step, unit }, get, set) {
	const el = document.createElement('input');
	el.type = 'range';
	el.className = 'hs-range';
	el.min = String(min);
	el.max = String(max);
	el.step = String(step);
	const out = document.createElement('output');
	out.className = 'hs-value';
	const decimals = step < 0.01 ? 3 : step < 1 ? 2 : 0;
	const show = () => {
		const v = get();
		out.textContent = unit === 'deg' ? `${v.toFixed(decimals)}°` : unit === 'm' ? `${v.toFixed(decimals)} m` : unit === '%' ? `${Math.round(v * 100)}%` : v.toFixed(decimals);
	};
	el.value = String(get());
	show();
	el.addEventListener('input', () => {
		set(Number(el.value));
		show();
		requestCompute();
	});
	el.addEventListener('change', writeHash);
	el.addEventListener('dblclick', () => {
		set(0);
		el.value = '0';
		show();
		changed();
	});
	el.sync = () => {
		el.value = String(get());
		show();
	};
	const f = field(labelText, el, out);
	out.htmlFor = el.id;
	return f;
}

function seedField(key) {
	const wrap = document.createElement('div');
	wrap.className = 'hs-seed';
	const el = document.createElement('input');
	el.type = 'number';
	el.className = 'hs-input';
	el.min = '0';
	el.max = String(SEED_MAX);
	el.step = '1';
	el.inputMode = 'numeric';
	el.value = String(state[key].seed);
	const commit = () => {
		const v = Math.round(Number(el.value));
		if (!Number.isFinite(v) || v < 0 || v > SEED_MAX) {
			el.setAttribute('aria-invalid', 'true');
			return;
		}
		el.removeAttribute('aria-invalid');
		state[key].seed = v;
		changed();
	};
	el.addEventListener('change', commit);
	el.addEventListener('keydown', (e) => e.key === 'Enter' && commit());
	const dice = document.createElement('button');
	dice.type = 'button';
	dice.className = 'hs-btn hs-btn--ghost hs-btn--icon';
	dice.setAttribute('aria-label', 'New random seed');
	dice.title = 'New random seed';
	dice.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><circle cx="8.5" cy="8.5" r="1.3"/><circle cx="15.5" cy="15.5" r="1.3"/><circle cx="15.5" cy="8.5" r="1.3"/><circle cx="8.5" cy="15.5" r="1.3"/></svg>';
	dice.addEventListener('click', () => {
		state[key].seed = crypto.getRandomValues(new Uint32Array(1))[0];
		el.value = String(state[key].seed);
		el.removeAttribute('aria-invalid');
		changed();
	});
	el.sync = () => (el.value = String(state[key].seed));
	const f = field('Seed', el);
	f.querySelector('input').replaceWith(wrap);
	wrap.append(el, dice);
	f.syncs = [el];
	return f;
}

function group(title, children, { open = true, onReset } = {}) {
	const d = document.createElement('details');
	d.className = 'hs-group';
	d.open = open;
	const s = document.createElement('summary');
	s.textContent = title;
	if (onReset) {
		const r = document.createElement('button');
		r.type = 'button';
		r.className = 'hs-link';
		r.textContent = 'Reset';
		r.addEventListener('click', (e) => {
			e.preventDefault();
			onReset();
		});
		s.append(r);
	}
	d.append(s, ...children);
	return d;
}

function poseFields(key) {
	const s = () => state[key];
	return group('Head pose', [
		slider('Turn (yaw)', { min: -POSE_LIMIT, max: POSE_LIMIT, step: 1, unit: 'deg' }, () => s().yaw, (v) => (s().yaw = v)),
		slider('Nod (pitch)', { min: -POSE_LIMIT, max: POSE_LIMIT, step: 1, unit: 'deg' }, () => s().pitch, (v) => (s().pitch = v)),
		slider('Tilt (roll)', { min: -POSE_LIMIT, max: POSE_LIMIT, step: 1, unit: 'deg' }, () => s().roll, (v) => (s().roll = v)),
	], {
		onReset: () => {
			Object.assign(s(), { yaw: 0, pitch: 0, roll: 0 });
			syncControls();
			changed();
		},
	});
}

const panels = {};

function buildPanels() {
	const sem = () => state.semantic;
	panels.semantic = [
		select('Gender', GENDERS, () => sem().gender, (v) => (sem().gender = v)),
		select('Ethnicity', ETHNICITIES, () => sem().ethnicity, (v) => (sem().ethnicity = v)),
		select('Expression', SEMANTIC_EXPRESSIONS, () => sem().expression, (v) => (sem().expression = v)),
		seedField('semantic'),
		poseFields('semantic'),
	];
	const bl = () => state.blend;
	panels.blend = [
		slider('Gender: female to male', { min: 0, max: 1, step: 0.01, unit: '%' }, () => bl().gender_mix, (v) => (bl().gender_mix = v)),
		select('Ethnicity A', ETHNICITIES, () => bl().ethnicity_1, (v) => (bl().ethnicity_1 = v)),
		select('Ethnicity B', ETHNICITIES, () => bl().ethnicity_2, (v) => (bl().ethnicity_2 = v)),
		slider('Ethnicity mix (A to B)', { min: 0, max: 1, step: 0.01, unit: '%' }, () => bl().ethnicity_mix, (v) => (bl().ethnicity_mix = v)),
		select('Expression A', EXPRESSIONS, () => bl().expression_1, (v) => (bl().expression_1 = v)),
		select('Expression B', EXPRESSIONS, () => bl().expression_2, (v) => (bl().expression_2 = v)),
		slider('Expression mix (A to B)', { min: 0, max: 1, step: 0.01, unit: '%' }, () => bl().expression_mix, (v) => (bl().expression_mix = v)),
		seedField('blend'),
		poseFields('blend'),
	];
	const adv = () => state.advanced;
	const advGroups = COEFF_GROUPS.map((g, gi) =>
		group(
			g.label,
			Array.from({ length: g.count }, (_, i) =>
				slider(g.item(i), { min: -COEFF_LIMIT, max: COEFF_LIMIT, step: 0.01 }, () => adv()[g.key][i], (v) => (adv()[g.key][i] = v)),
			),
			{
				open: gi === 0,
				onReset: () => {
					adv()[g.key] = new Array(g.count).fill(0);
					syncControls();
					changed();
				},
			},
		),
	);
	const poseGroups = [...new Set(POSE_FIELDS.map((f) => f.group))].map((name) =>
		group(
			name === 'Position' ? 'Position' : `${name} rotation`,
			POSE_FIELDS.filter((f) => f.group === name).map((f) =>
				slider(f.label, { min: f.min, max: f.max, step: f.unit === 'm' ? 0.005 : 1, unit: f.unit }, () => adv()[f.key], (v) => (adv()[f.key] = v)),
			),
			{
				open: false,
				onReset: () => {
					for (const f of POSE_FIELDS.filter((x) => x.group === name)) adv()[f.key] = 0;
					syncControls();
					changed();
				},
			},
		),
	);
	panels.advanced = [...advGroups, ...poseGroups];
	for (const mode of MODES) $(`hs-panel-${mode}`).append(...panels[mode]);
}

function syncControls() {
	for (const el of document.querySelectorAll('.hs-panel select, .hs-panel input')) if (el.sync) el.sync();
}

function setMode(mode, focus = false) {
	state.mode = mode;
	for (const m of MODES) {
		const tab = $(`hs-tab-${m}`);
		const on = m === mode;
		tab.setAttribute('aria-selected', String(on));
		tab.tabIndex = on ? 0 : -1;
		$(`hs-panel-${m}`).hidden = !on;
		if (on && focus) tab.focus();
	}
	$('hs-python-wrap').dataset.mode = mode;
}

function updatePython() {
	if (!state.lastInputs) return;
	$('hs-python').textContent = pythonSnippet(state.mode, state[state.mode], state.lastInputs);
}

let toastTimer;
function showToast(text) {
	const t = $('hs-toast');
	t.textContent = text;
	t.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

async function copyText(text, done) {
	try {
		await navigator.clipboard.writeText(text);
		showToast(done);
	} catch {
		showToast('Copy failed: your browser blocked clipboard access.');
	}
}

function downloadGlb() {
	if (!mesh) return;
	const btn = $('hs-download');
	btn.disabled = true;
	const exportMesh = new THREE.Mesh(
		geometry.clone(),
		mesh.material.map((m) => {
			const c = m.clone();
			c.wireframe = false;
			c.visible = true;
			return c;
		}),
	);
	exportMesh.name = 'GNM Head';
	const root = new THREE.Scene();
	root.name = 'GNM Head';
	root.userData = {
		generator: 'three.ws Head Studio',
		model: 'GNM Head v3.0',
		attribution: 'GNM Head (c) Google LLC, Apache-2.0, https://github.com/google/gnm',
		mode: state.mode,
		settings: state[state.mode],
	};
	root.add(exportMesh);
	new GLTFExporter().parse(
		root,
		(glb) => {
			const blob = new Blob([glb], { type: 'model/gltf-binary' });
			const s = state[state.mode];
			const name = state.mode === 'advanced' ? 'gnm-head-advanced.glb' : `gnm-head-${state.mode}-${s.seed}.glb`;
			const a = document.createElement('a');
			a.href = URL.createObjectURL(blob);
			a.download = name;
			document.body.append(a);
			a.click();
			a.remove();
			setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
			exportMesh.geometry.dispose();
			btn.disabled = false;
			showToast(`Saved ${name} (${(blob.size / 1e6).toFixed(1)} MB)`);
		},
		(err) => {
			btn.disabled = false;
			showToast(`Export failed: ${err && err.message ? err.message : err}`);
		},
		{ binary: true },
	);
}

function wire() {
	for (const m of MODES) {
		$(`hs-tab-${m}`).addEventListener('click', () => {
			setMode(m);
			changed();
		});
	}
	$('hs-tabs').addEventListener('keydown', (e) => {
		const i = MODES.indexOf(state.mode);
		let next = null;
		if (e.key === 'ArrowRight') next = MODES[(i + 1) % MODES.length];
		else if (e.key === 'ArrowLeft') next = MODES[(i + MODES.length - 1) % MODES.length];
		else if (e.key === 'Home') next = MODES[0];
		else if (e.key === 'End') next = MODES[MODES.length - 1];
		if (!next) return;
		e.preventDefault();
		setMode(next, true);
		changed();
	});
	$('hs-randomize').addEventListener('click', () => {
		state[state.mode] = randomSettings(state.mode, crypto.getRandomValues(new Uint32Array(1))[0]);
		syncControls();
		changed();
	});
	$('hs-reset').addEventListener('click', () => {
		state[state.mode] = { semantic: defaultSemantic, blend: defaultBlend, advanced: defaultAdvanced }[state.mode]();
		syncControls();
		changed();
	});
	$('hs-download').addEventListener('click', downloadGlb);
	$('hs-copy-link').addEventListener('click', () => copyText(location.href, 'Link copied. It opens this exact head.'));
	$('hs-copy-python').addEventListener('click', () => copyText($('hs-python').textContent, 'Python copied.'));
	$('hs-reset-view').addEventListener('click', () => frameCamera(true));
	for (const btn of document.querySelectorAll('[data-view]')) {
		btn.addEventListener('click', () => {
			state.view = btn.dataset.view;
			applyView();
		});
	}
	$('hs-retry').addEventListener('click', startWorker);
	window.addEventListener('hashchange', () => {
		readHash();
		setMode(state.mode);
		syncControls();
		requestCompute();
	});
}

function boot() {
	readHash();
	buildPanels();
	setMode(state.mode);
	wire();
	try {
		initViewer();
	} catch (err) {
		setState('error', 'This browser could not start a 3D view (WebGL). Try another browser or enable hardware acceleration.');
		$('hs-retry').hidden = true;
		return;
	}
	startWorker();
}

boot();
