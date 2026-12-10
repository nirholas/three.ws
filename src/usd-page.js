// /usd: open a USD file in the browser, inspect the stage, switch variants,
// measure, convert to GLB and check the file with the OpenUSD validator.
// The heavy runtime loads inside openUsd() only when a file is opened.
import {
	ACESFilmicToneMapping,
	AmbientLight,
	Box3,
	BoxHelper,
	BufferGeometry,
	Color,
	DirectionalLight,
	GridHelper,
	Line,
	LineBasicMaterial,
	AnimationMixer,
	PerspectiveCamera,
	Raycaster,
	Scene,
	SRGBColorSpace,
	Vector2,
	Vector3,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PMREMGenerator } from 'three';
import { isUsdName, openUsd, usdRuntimeSupport } from './usd/usd-loader.js';
import { createRenderer } from './webgl-support.js';
import { LENS } from './render/standards.js';

const $ = (id) => document.getElementById(id);
const el = {
	stage: $('usd-stage'), toolbar: $('usd-toolbar'), view: $('usd-view'), side: $('usd-side'),
	empty: $('usd-empty'), loading: $('usd-loading'), failed: $('usd-failed'), failReason: $('usd-fail-reason'),
	drop: $('usd-drop'), file: $('usd-file'), dir: $('usd-dir'), pickDir: $('usd-pick-dir'), urlForm: $('usd-url-form'), url: $('usd-url'), samples: $('usd-samples'),
	steps: $('usd-steps'), loadingTitle: $('usd-loading-title'), status: $('usd-status'), readout: $('usd-readout'),
	measure: $('usd-measure'), wire: $('usd-wire'), fit: $('usd-fit'), play: $('usd-play'),
	glb: $('usd-glb'), usda: $('usd-usda'), usdz: $('usd-usdz'), open: $('usd-open'), retry: $('usd-retry'),
	panels: { stage: $('panel-stage'), tree: $('panel-tree'), variants: $('panel-variants'), prim: $('panel-prim'), check: $('panel-check') },
};

const SAMPLES = [
	{ label: 'Beanie, USDZ from the Forge exporter', url: '/usd-samples/beanie.usdz' },
	{ label: 'Round glasses, USDZ', url: '/usd-samples/round-glasses.usdz' },
	{ label: 'Layered stage with variants', url: '/usd-samples/layered-stage.usda' },
];

let doc = null;
let viewport = null;
let selectedPath = null;
let measuring = false;
let measurePoints = [];
let measureLine = null;
let mixer = null;
let playing = false;
let loadToken = 0;

// ---------------------------------------------------------------- helpers

function esc(value) {
	return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function fmtBytes(n) {
	if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
	if (n >= 1024) return `${Math.round(n / 1024)} KB`;
	return `${n} B`;
}

function fmtLength(m) {
	const ft = m * 3.28084;
	const metric = m >= 1 ? `${m.toFixed(3)} m` : `${(m * 100).toFixed(1)} cm`;
	return `${metric} (${ft.toFixed(2)} ft)`;
}

function setStatus(text, kind = 'info') {
	if (!text) {
		el.status.hidden = true;
		return;
	}
	el.status.hidden = false;
	el.status.textContent = text;
	el.status.dataset.kind = kind;
}

function show(which) {
	el.empty.hidden = which !== 'empty';
	el.loading.hidden = which !== 'loading';
	el.failed.hidden = which !== 'failed';
	const ready = which === 'ready';
	el.toolbar.hidden = !ready;
	el.side.hidden = !ready;
}

function stepProgress(stage) {
	const items = [...el.steps.children];
	const at = items.findIndex((li) => li.dataset.step === stage);
	items.forEach((li, i) => {
		li.dataset.state = i < at ? 'done' : i === at ? 'active' : '';
	});
}

// --------------------------------------------------------------- viewport

function createViewport() {
	const renderer = createRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
	renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
	renderer.outputColorSpace = SRGBColorSpace;
	renderer.toneMapping = ACESFilmicToneMapping;
	renderer.domElement.setAttribute('aria-label', 'USD scene. Drag to orbit, scroll to zoom, right-drag to pan.');
	renderer.domElement.tabIndex = 0;
	el.view.prepend(renderer.domElement);

	const scene = new Scene();
	const pmrem = new PMREMGenerator(renderer);
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	scene.add(new AmbientLight(0xffffff, 0.25));
	const sun = new DirectionalLight(0xffffff, 1.4);
	sun.position.set(3, 6, 4);
	scene.add(sun);

	const camera = new PerspectiveCamera(LENS.standard, 1, 0.01, 5000);
	camera.position.set(2, 1.5, 3);
	const controls = new OrbitControls(camera, renderer.domElement);
	controls.enableDamping = true;

	const grid = new GridHelper(10, 10, 0x3a3a3a, 0x242424);
	grid.material.transparent = true;
	grid.material.opacity = 0.7;
	scene.add(grid);

	const root = { content: null, box: null, helper: null };
	let last = performance.now();
	const raycaster = new Raycaster();

	function resize() {
		const w = el.view.clientWidth || 1;
		const h = el.view.clientHeight || 1;
		renderer.setSize(w, h, false);
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
	}
	new ResizeObserver(resize).observe(el.view);
	resize();

	renderer.setAnimationLoop(() => {
		const now = performance.now();
		const dt = Math.min((now - last) / 1000, 0.1);
		last = now;
		if (mixer && playing) mixer.update(dt);
		controls.update();
		renderer.render(scene, camera);
	});

	return { renderer, scene, camera, controls, grid, root, raycaster, resize };
}

function fitToContent() {
	if (!viewport || !viewport.root.content) return;
	const box = new Box3().setFromObject(viewport.root.content);
	if (box.isEmpty()) return;
	const size = box.getSize(new Vector3());
	const center = box.getCenter(new Vector3());
	const radius = Math.max(size.x, size.y, size.z, 1e-3) * 0.5;
	const dist = radius / Math.sin((viewport.camera.fov * Math.PI) / 360) * 1.6;
	viewport.camera.near = Math.max(dist / 1000, 1e-4);
	viewport.camera.far = dist * 200;
	viewport.camera.updateProjectionMatrix();
	viewport.controls.target.copy(center);
	viewport.camera.position.copy(center).add(new Vector3(0.7, 0.5, 1).normalize().multiplyScalar(dist));
	viewport.controls.update();
	const span = Math.max(size.x, size.z, 0.1);
	const gridSize = Math.pow(10, Math.ceil(Math.log10(span * 2)));
	viewport.grid.scale.setScalar(gridSize / 10);
	viewport.grid.position.set(center.x, box.min.y, center.z);
}

function mountContent(scene3d) {
	if (viewport.root.content) viewport.scene.remove(viewport.root.content);
	viewport.root.content = scene3d;
	viewport.scene.add(scene3d);
	scene3d.updateMatrixWorld(true);
	clearSelection();
	clearMeasure();
	el.wire.setAttribute('aria-pressed', 'false');
}

function setWireframe(on) {
	viewport.root.content?.traverse((o) => {
		if (!o.isMesh) return;
		for (const m of [].concat(o.material)) m.wireframe = on;
	});
}

// -------------------------------------------------------------- selection

function objectForPath(path) {
	return doc?.model?.index?.objectsByPath?.get(path) || null;
}

function clearSelection() {
	if (viewport?.root.helper) {
		viewport.scene.remove(viewport.root.helper);
		viewport.root.helper.dispose?.();
		viewport.root.helper = null;
	}
	selectedPath = null;
}

function selectPrim(path, { focus = false } = {}) {
	clearSelection();
	selectedPath = path;
	const obj = objectForPath(path);
	if (obj) {
		const helper = new BoxHelper(obj, new Color(0x7cc4ff));
		viewport.scene.add(helper);
		viewport.root.helper = helper;
		if (focus) {
			const box = new Box3().setFromObject(obj);
			if (!box.isEmpty()) {
				viewport.controls.target.copy(box.getCenter(new Vector3()));
			}
		}
	}
	for (const row of el.panels.tree.querySelectorAll('.usd-row')) {
		row.setAttribute('aria-selected', row.dataset.path === path ? 'true' : 'false');
	}
	renderPrimPanel();
}

function primInfo(path) {
	if (!doc) return null;
	const index = doc.model.index;
	const prim = index.primsByPath.get(path);
	if (!prim) return null;
	const obj = objectForPath(path);
	const meta = obj?.userData?.usdMeta || {};
	return {
		path,
		typeName: prim.typeName,
		visibility: prim.visibility,
		mesh: index.meshesByPath.get(path) || null,
		material: index.meshesByPath.get(path)?.material || null,
		arcs: doc.summary.arcs.filter((a) => a.primPath === path),
		variantSets: index.variantsByPrimPath.get(path) || [],
		meta,
	};
}

// ----------------------------------------------------------------- panels

function kv(rows) {
	return `<dl class="usd-kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

function renderStagePanel() {
	const s = doc.summary;
	const st = s.stage;
	const c = s.counts;
	const unit = st.metersPerUnit === 1 ? 'meters' : st.metersPerUnit === 0.01 ? 'centimeters' : st.metersPerUnit === 0.001 ? 'millimeters' : `${st.metersPerUnit} m per unit`;
	const b = s.bounds;
	const size = b ? `${b.size.map((n) => n.toFixed(3)).join(' x ')} m` : 'empty';
	const types = Object.entries(s.primTypes || {}).sort((a, z) => z[1] - a[1]).slice(0, 8).map(([t, n]) => `<span class="usd-pill">${esc(t || 'untyped')} ${n}</span>`).join(' ');
	el.panels.stage.innerHTML =
		(s.limited ? `<p class="usd-empty-note">${esc(s.limited)}</p>` : '') +
		'<h4>File</h4>' +
		kv([['Name', esc(s.file.name)], ['Size', fmtBytes(s.file.bytes)], ['Engine', doc.mode === 'wasm' ? 'OpenUSD (WebAssembly)' : 'Basic reader']]) +
		'<h4>Stage</h4>' +
		kv([
			['Up axis', esc(st.upAxis)],
			['Meters per unit', `${esc(st.metersPerUnit)} <span class="usd-pill">${esc(unit)}${st.metersPerUnitAuthored ? '' : ', USD default'}</span>`],
			['Default prim', st.defaultPrim ? `<code>${esc(st.defaultPrim)}</code>` : 'none'],
			['Real size', esc(size)],
			['Time range', st.endTimeCode > st.startTimeCode ? `${st.startTimeCode} to ${st.endTimeCode} at ${st.timeCodesPerSecond}/s` : 'static'],
		]) +
		'<h4>Contents</h4>' +
		kv([
			['Prims', c.prims], ['Meshes', c.meshes], ['Materials', c.materials], ['Lights', c.lights], ['Cameras', c.cameras],
			['Variant sets', c.variantSets], ['Layers', c.layers], ['References', c.references], ['Payloads', c.payloads],
			['Rigid bodies', c.rigidBodies ?? 0], ['Colliders', c.colliders ?? 0], ['Joints', c.joints ?? 0],
			['Skeletons', c.skeletons ?? 0], ['Animations', c.animations ?? 0],
		]) +
		(types ? `<h4>Prim types</h4><p>${types}</p>` : '') +
		(s.notes?.length ? `<h4>Notes from the engine</h4>${s.notes.map((n) => `<div class="usd-arc">${esc(n)}</div>`).join('')}` : '');
}

function renderTreePanel() {
	const s = doc.summary;
	if (doc.mode !== 'wasm') {
		el.panels.tree.innerHTML = '<p class="usd-empty-note">Layers, references and payloads need the full OpenUSD engine. Open this file at three.ws/usd in a browser that supports cross-origin isolation.</p>';
		return;
	}
	const layers = s.layers.map((l) => `<li><span class="usd-pill${l.isRoot ? ' usd-pill--ok' : ''}">${l.isRoot ? 'root' : 'layer'}</span> ${esc(l.name)}</li>`).join('');
	const sub = s.subLayers.length ? `<p>${s.subLayers.map((x) => `${esc(x.from)} uses sublayer <code>${esc(x.to)}</code>`).join('<br>')}</p>` : '';
	const arcs = s.arcs.length
		? s.arcs.map((a) => {
			const cls = a.kind.startsWith('payload') ? 'usd-pill--payload' : a.kind.startsWith('reference') ? 'usd-pill--ref' : '';
			const target = a.asset ? `<code>${esc(a.asset)}</code>${a.target ? ` <code>${esc(a.target)}</code>` : ''}` : `<code>${esc(a.target || '')}</code>`;
			return `<div class="usd-arc"><span class="usd-pill ${cls}">${esc(a.kind)}</span> <button type="button" data-path="${esc(a.primPath)}">${esc(a.primPath)}</button> to ${target}</div>`;
		}).join('')
		: '<p class="usd-empty-note">This stage has no references or payloads: everything is authored inline.</p>';

	const prims = doc.model.data.view.prims;
	const children = new Map();
	for (const p of prims) {
		const key = p.parentPath || '';
		if (!children.has(key)) children.set(key, []);
		children.get(key).push(p);
	}
	const arcPaths = new Map();
	for (const a of s.arcs) {
		const set = arcPaths.get(a.primPath) || new Set();
		set.add(a.kind.startsWith('payload') ? 'payload' : a.kind.startsWith('reference') ? 'ref' : a.kind);
		arcPaths.set(a.primPath, set);
	}
	const variantPaths = new Set(s.variantSets.map((v) => v.primPath));
	const build = (parentKey) => {
		const list = children.get(parentKey) || [];
		if (!list.length) return '';
		return `<ul>${list.map((p) => {
			const badges = [...(arcPaths.get(p.path) || [])].map((k) => `<span class="usd-pill ${k === 'payload' ? 'usd-pill--payload' : 'usd-pill--ref'}">${esc(k)}</span>`).join('');
			const vb = variantPaths.has(p.path) ? '<span class="usd-pill usd-pill--var">variants</span>' : '';
			return `<li><button type="button" class="usd-row" data-path="${esc(p.path)}" aria-selected="false">${esc(p.name)} ${badges}${vb}<span class="t">${esc(p.typeName || '')}</span></button>${build(p.path)}</li>`;
		}).join('')}</ul>`;
	};
	const roots = children.has('') ? '' : [...children.keys()].filter((k) => !prims.some((p) => p.path === k));
	const treeHtml = children.has('') ? build('') : (roots[0] !== undefined ? build(roots[0]) : '');

	el.panels.tree.innerHTML =
		`<h4>Layer stack</h4><ul class="usd-layers">${layers}</ul>${sub}` +
		`<h4>References and payloads</h4>${arcs}` +
		`<h4>Prim hierarchy</h4><ul class="usd-tree">${treeHtml || '<li class="usd-empty-note">No prims.</li>'}</ul>`;
	el.panels.tree.onclick = (e) => {
		const target = e.target.closest('[data-path]');
		if (!target) return;
		selectPrim(target.dataset.path, { focus: true });
		activateTab('prim');
	};
}

function renderVariantsPanel() {
	const sets = doc.variantSets();
	if (!sets.length) {
		el.panels.variants.innerHTML = `<p class="usd-empty-note">${doc.mode === 'wasm' ? 'This stage has no variant sets. Variant sets let one asset carry several looks or configurations (a chair in three colors, a robot with two grippers); open a file that has them and they appear here.' : 'Variant sets need the full OpenUSD engine.'}</p>`;
		return;
	}
	el.panels.variants.innerHTML =
		'<p>Pick a variant and the scene is recomposed by OpenUSD. Downloads below carry your choices.</p>' +
		sets.map((v, i) => `<div class="usd-vset"><label for="vs-${i}">${esc(v.setName)}</label><div class="path">${esc(v.primPath)}</div><select id="vs-${i}" data-prim="${esc(v.primPath)}" data-set="${esc(v.setName)}">${v.variants.map((name) => `<option value="${esc(name)}"${name === v.selection ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></div>`).join('');
	for (const select of el.panels.variants.querySelectorAll('select')) {
		select.addEventListener('change', async () => {
			select.disabled = true;
			setStatus(`Switching ${select.dataset.set} to ${select.value}`);
			try {
				const cam = viewport.camera.position.clone();
				const target = viewport.controls.target.clone();
				const next = await doc.setVariant(select.dataset.prim, select.dataset.set, select.value);
				mountContent(next);
				viewport.camera.position.copy(cam);
				viewport.controls.target.copy(target);
				afterSceneChange();
				renderStagePanel();
				renderTreePanel();
				setStatus(`${select.dataset.set} is now ${select.value}.`);
			} catch (err) {
				setStatus(`Could not switch the variant: ${err.message}`, 'error');
			} finally {
				select.disabled = false;
			}
		});
	}
}

function renderPrimPanel() {
	if (!selectedPath) {
		el.panels.prim.innerHTML = '<p class="usd-empty-note">Click an object in the view or a prim in the Layers tab to see its type, composition arcs, semantic labels and physics.</p>';
		return;
	}
	const info = primInfo(selectedPath);
	if (!info) {
		el.panels.prim.innerHTML = `<p class="usd-empty-note">${esc(selectedPath)} has no inspectable data.</p>`;
		return;
	}
	const m = info.meta;
	const parts = [`<h4>Prim</h4>${kv([['Path', `<code>${esc(info.path)}</code>`], ['Type', esc(info.typeName || 'untyped')], ['Visibility', esc(info.visibility)]])}`];
	if (info.arcs.length) parts.push(`<h4>Composition</h4>${info.arcs.map((a) => `<div class="usd-arc"><span class="usd-pill">${esc(a.kind)}</span> <code>${esc(a.asset || a.target || '')}</code></div>`).join('')}`);
	if (info.variantSets.length) parts.push(`<h4>Variant sets</h4>${info.variantSets.map((v) => `<div class="usd-arc"><strong>${esc(v.setName)}</strong>: ${esc(v.selection || 'none')} <span class="usd-pill">${v.variantNames.length} options</span></div>`).join('')}`);
	if (m.semantics?.length) parts.push(`<h4>Semantic labels</h4>${m.semantics.map((l) => `<div class="usd-arc"><span class="usd-pill usd-pill--ok">${esc(l.type)}</span> ${esc(l.data ?? '')}</div>`).join('')}`);
	if (m.rigidBody) {
		const mass = m.rigidBody.mass;
		parts.push(`<h4>Rigid body</h4>${kv([['Enabled', String(m.rigidBody.enabled)], ['Kinematic', String(m.rigidBody.kinematicEnabled)], ['Mass', mass?.mass != null ? `${esc(mass.mass)} kg` : 'not authored'], ['Density', mass?.density != null ? esc(mass.density) : 'not authored']])}`);
	}
	if (m.collider) parts.push(`<h4>Collider</h4>${kv([['Approximation', esc(m.collider.approximation || 'none')], ['Enabled', String(m.collider.enabled)]])}`);
	if (m.joints?.length) parts.push(`<h4>Joints</h4>${m.joints.map((j) => `<div class="usd-arc"><span class="usd-pill">${esc(j.jointType)}</span> ${esc(j.name)}</div>`).join('')}`);
	if (info.mesh) {
		const g = info.mesh.geometry;
		parts.push(`<h4>Mesh</h4>${kv([['Triangles', Math.round((g.positions.length / 3) / 3)], ['Material', info.material ? `<code>${esc(info.material)}</code>` : 'none'], ['Double sided', String(info.mesh.doubleSided)]])}`);
	}
	el.panels.prim.innerHTML = parts.join('');
}

function activateTab(name) {
	for (const tab of document.querySelectorAll('.usd-tab')) {
		const on = tab.dataset.tab === name;
		tab.setAttribute('aria-selected', String(on));
		tab.tabIndex = on ? 0 : -1;
		el.panels[tab.dataset.tab].hidden = !on;
	}
}

function wireTabs() {
	const tabs = [...document.querySelectorAll('.usd-tab')];
	for (const tab of tabs) {
		tab.addEventListener('click', () => activateTab(tab.dataset.tab));
		tab.addEventListener('keydown', (e) => {
			const i = tabs.indexOf(tab);
			let next = null;
			if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
			if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
			if (e.key === 'Home') next = tabs[0];
			if (e.key === 'End') next = tabs[tabs.length - 1];
			if (next) {
				e.preventDefault();
				activateTab(next.dataset.tab);
				next.focus();
			}
		});
	}
}

// ------------------------------------------------------------- validation

let lastCheck = null;

function renderCheckPanel(state) {
	const p = el.panels.check;
	if (state.kind === 'idle') {
		p.innerHTML = `<p>Check the current stage, including your variant choices, with the OpenUSD validator (the rules behind <code>usdchecker</code>) and NVIDIA's asset validator. The edited file is sent to three.ws for the check and not kept.</p><button class="usd-btn usd-btn--primary" type="button" id="usd-run-check">Validate this stage</button>`;
		$('usd-run-check').addEventListener('click', runValidation);
		return;
	}
	if (state.kind === 'running') {
		p.innerHTML = '<div class="usd-skel" aria-hidden="true"><i></i><i></i><i></i></div><p>Packaging the edited stage and running the validators.</p>';
		return;
	}
	if (state.kind === 'error') {
		p.innerHTML = `<p class="usd-empty-note">${esc(state.message)}</p><button class="usd-btn" type="button" id="usd-run-check">Try again</button>`;
		$('usd-run-check').addEventListener('click', runValidation);
		return;
	}
	const r = state.report;
	const block = (title, section) => {
		if (!section) return '';
		const errs = section.errors || [];
		const warns = section.warnings || [];
		const list = (items, label) => items.map((f) => `<div class="usd-finding"><span class="usd-pill ${label === 'error' ? 'usd-pill--bad' : 'usd-pill--payload'}">${label}</span> ${esc(f.message)}<span class="rule">${esc(f.rule || '')}${f.at ? ` at ${esc(f.at)}` : ''}</span></div>`).join('');
		return `<h4>${esc(title)} <span class="usd-pill ${errs.length ? 'usd-pill--bad' : 'usd-pill--ok'}">${errs.length} errors</span> <span class="usd-pill">${warns.length} warnings</span></h4>${list(errs, 'error')}${list(warns, 'warning')}`;
	};
	p.innerHTML =
		`<p><span class="usd-pill ${r.passed ? 'usd-pill--ok' : 'usd-pill--bad'}">${r.passed ? 'Passed, 0 errors' : 'Failed'}</span> <span class="usd-pill">OpenUSD ${esc(r.openusd || '')}</span></p>` +
		block('usdchecker (OpenUSD UsdValidation)', r.usdchecker) +
		block('NVIDIA asset validator', r.asset_validator) +
		'<p style="margin-top:12px"><button class="usd-btn" type="button" id="usd-run-check">Run again</button></p>';
	$('usd-run-check').addEventListener('click', runValidation);
}

async function runValidation() {
	if (!doc || doc.mode !== 'wasm') {
		renderCheckPanel({ kind: 'error', message: 'Validation needs the full OpenUSD engine, which this page could not start.' });
		return;
	}
	renderCheckPanel({ kind: 'running' });
	try {
		const blob = await doc.exportUsdz();
		const res = await fetch('/api/usd/validate', {
			method: 'POST',
			headers: { 'content-type': 'model/vnd.usdz+zip' },
			body: blob,
		});
		const body = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(body.error_description || body.error || `The validator answered HTTP ${res.status}.`);
		lastCheck = body;
		renderCheckPanel({ kind: 'result', report: body });
	} catch (err) {
		renderCheckPanel({ kind: 'error', message: `${err.message} The file itself is unchanged; you can still download it and run usdchecker locally.` });
	}
}

// ---------------------------------------------------------------- measure

function clearMeasure() {
	measurePoints = [];
	if (measureLine) {
		viewport?.scene.remove(measureLine);
		measureLine.geometry.dispose();
		measureLine.material.dispose();
		measureLine = null;
	}
	el.readout.hidden = true;
}

function setMeasure(on) {
	measuring = on;
	el.measure.setAttribute('aria-pressed', String(on));
	el.view.classList.toggle('is-measuring', on);
	if (!on) clearMeasure();
	else {
		el.readout.hidden = false;
		el.readout.textContent = 'Click two points on the model.';
	}
}

function pickPoint(event) {
	const rect = viewport.renderer.domElement.getBoundingClientRect();
	const ndc = new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
	viewport.raycaster.setFromCamera(ndc, viewport.camera);
	const hits = viewport.raycaster.intersectObject(viewport.root.content, true).filter((h) => h.object.isMesh);
	return hits[0] || null;
}

function wirePointer() {
	const canvas = viewport.renderer.domElement;
	let down = null;
	canvas.addEventListener('pointerdown', (e) => {
		down = { x: e.clientX, y: e.clientY };
	});
	canvas.addEventListener('pointerup', (e) => {
		if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
		down = null;
		const hit = pickPoint(e);
		if (measuring) {
			if (!hit) return;
			if (measurePoints.length >= 2) clearMeasure(), (el.readout.hidden = false);
			measurePoints.push(hit.point.clone());
			if (measurePoints.length === 1) {
				el.readout.textContent = 'Now click the second point.';
			} else {
				const geo = new BufferGeometry().setFromPoints(measurePoints);
				measureLine = new Line(geo, new LineBasicMaterial({ color: 0xffd24a, depthTest: false }));
				measureLine.renderOrder = 10;
				viewport.scene.add(measureLine);
				const d = measurePoints[0].distanceTo(measurePoints[1]);
				el.readout.textContent = fmtLength(d);
			}
			return;
		}
		if (!hit) return;
		let o = hit.object;
		while (o && !(o.userData?.usd?.path && doc.model.index.primsByPath.has(o.userData.usd.path))) o = o.parent;
		if (o) {
			selectPrim(o.userData.usd.path);
			activateTab('prim');
		}
	});
}

// ------------------------------------------------------------- open files

function afterSceneChange() {
	fitToContent();
	const clips = doc.animations || [];
	mixer = null;
	playing = false;
	el.play.hidden = clips.length === 0;
	if (clips.length) {
		mixer = new AnimationMixer(viewport.root.content);
		for (const clip of clips) mixer.clipAction(clip).play();
		el.play.querySelector('span').textContent = 'Play';
	}
}

async function openSource(input, { name, files } = {}) {
	const token = ++loadToken;
	setStatus('');
	show('loading');
	stepProgress('download');
	el.loadingTitle.textContent = `Opening ${name || (typeof input === 'string' ? input.split('/').pop().split('?')[0] : 'file')}`;
	try {
		if (doc) {
			doc.dispose();
			doc = null;
		}
		const next = await openUsd(input, { name, files, onStage: (s) => token === loadToken && stepProgress(s) });
		if (token !== loadToken) {
			next.dispose();
			return;
		}
		doc = next;
		if (!viewport) {
			viewport = createViewport();
			wirePointer();
		}
		show('ready');
		viewport.resize();
		mountContent(doc.scene);
		afterSceneChange();
		renderStagePanel();
		renderTreePanel();
		renderVariantsPanel();
		renderPrimPanel();
		renderCheckPanel({ kind: 'idle' });
		activateTab(doc.variantSets().length ? 'variants' : 'stage');
		el.glb.disabled = el.usda.disabled = el.usdz.disabled = false;
		el.usda.disabled = el.usdz.disabled = doc.mode !== 'wasm';
		const s = doc.summary;
		setStatus(`Opened ${s.file.name}: ${s.counts.meshes} meshes, ${s.stage.upAxis}-up, ${s.stage.metersPerUnit} m per unit.${doc.mode !== 'wasm' ? ' Basic reader in use.' : ''}`);
	} catch (err) {
		if (token !== loadToken) return;
		console.warn('usd open failed', err);
		el.failReason.textContent = describeError(err);
		show('failed');
	}
}

function describeError(err) {
	const msg = String(err?.message || err);
	if (/not a USD file/i.test(msg)) return msg;
	if (/512 MB/.test(msg)) return msg;
	if (/HTTP \d+/.test(msg)) return `${msg} Check the link is public and allows cross-origin downloads (CORS).`;
	if (/Failed to open USD stage/i.test(msg)) return 'OpenUSD could not compose that file. If it references other files (sublayers, textures), drop them together or pack everything into a .usdz.';
	if (/SharedArrayBuffer|worker sent an error|Aborted/i.test(msg)) return 'The OpenUSD engine could not start in this browser. It needs shared memory (a recent Chrome, Edge, Firefox or Safari).';
	return `${msg} If the file is large or uses a feature OpenUSD in the browser lacks, try the .usdz export from your tool.`;
}

/** Files from an input or a drop as { file, path } where path keeps any folder structure. */
async function readEntries(entry, prefix = '') {
	if (entry.isFile) {
		const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
		return [{ file, path: `${prefix}${entry.name}` }];
	}
	const reader = entry.createReader();
	const children = [];
	for (;;) {
		const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
		if (!batch.length) break;
		children.push(...batch);
	}
	const nested = await Promise.all(children.map((c) => readEntries(c, `${prefix}${entry.name}/`)));
	return nested.flat();
}

async function collectDropped(dataTransfer) {
	const items = [...(dataTransfer.items || [])].map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null)).filter(Boolean);
	if (!items.length) return [...dataTransfer.files].map((file) => ({ file, path: file.name }));
	const lists = await Promise.all(items.map((entry) => readEntries(entry)));
	return lists.flat();
}

function fromInput(fileList) {
	return [...fileList].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}

const isHidden = (path) => path.split('/').some((seg) => seg.startsWith('.'));

async function openFiles(entries) {
	const list = entries.filter((e) => !isHidden(e.path));
	if (!list.length) return;
	const usd = list.filter((e) => isUsdName(e.file.name));
	// The root is the top-level package or, in a folder, the USD file nearest the top.
	usd.sort((a, z) => a.path.split('/').length - z.path.split('/').length || Number(/\.usdz$/i.test(z.file.name)) - Number(/\.usdz$/i.test(a.file.name)) || a.path.localeCompare(z.path));
	const root = usd[0];
	if (!root) {
		el.failReason.textContent = `${list[0].file.name} is not a USD file. Open a .usd, .usda, .usdc or .usdz file.`;
		show('failed');
		return;
	}
	const dir = root.path.includes('/') ? root.path.slice(0, root.path.lastIndexOf('/') + 1) : '';
	const siblings = {};
	for (const e of list) {
		if (e === root || !e.path.startsWith(dir)) continue;
		siblings[e.path.slice(dir.length)] = await e.file.arrayBuffer();
	}
	await openSource(root.file, { name: root.file.name, files: Object.keys(siblings).length ? siblings : undefined });
}

function download(blob, filename) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function baseName() {
	return (doc?.name || 'scene').replace(/\.[^.]+$/, '');
}

async function guarded(button, label, fn) {
	const prev = button.textContent;
	button.disabled = true;
	button.textContent = label;
	try {
		await fn();
	} catch (err) {
		setStatus(err.message, 'error');
	} finally {
		button.disabled = false;
		button.textContent = prev;
	}
}

function wire() {
	wireTabs();
	renderCheckPanel({ kind: 'idle' });
	el.drop.addEventListener('click', () => el.file.click());
	el.drop.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			el.file.click();
		}
	});
	el.file.addEventListener('change', () => {
		openFiles(fromInput(el.file.files));
		el.file.value = '';
	});
	for (const t of ['dragenter', 'dragover']) {
		el.stage.addEventListener(t, (e) => {
			e.preventDefault();
			el.drop.classList.add('is-over');
		});
	}
	for (const t of ['dragleave', 'drop']) {
		el.stage.addEventListener(t, (e) => {
			e.preventDefault();
			el.drop.classList.remove('is-over');
		});
	}
	el.stage.addEventListener('drop', async (e) => openFiles(await collectDropped(e.dataTransfer)));
	el.dir.addEventListener('change', () => {
		openFiles(fromInput(el.dir.files));
		el.dir.value = '';
	});
	el.pickDir.addEventListener('click', () => el.dir.click());
	el.urlForm.addEventListener('submit', (e) => {
		e.preventDefault();
		const value = el.url.value.trim();
		if (!value) return;
		let parsed;
		try {
			parsed = new URL(value);
		} catch {
			el.failReason.textContent = 'That is not a valid link. Paste the full address of a .usd, .usda, .usdc or .usdz file.';
			show('failed');
			return;
		}
		history.replaceState(null, '', `?model=${encodeURIComponent(parsed.href)}`);
		openSource(parsed.href);
	});
	const label = document.createElement('span');
	label.className = 'usd-samples-label';
	label.textContent = 'No file handy? Try a sample:';
	el.samples.append(label);
	for (const s of SAMPLES) {
		const b = document.createElement('button');
		b.type = 'button';
		b.className = 'usd-btn';
		b.textContent = s.label;
		b.addEventListener('click', () => openSource(s.url));
		el.samples.append(b);
	}
	el.retry.addEventListener('click', () => show('empty'));
	el.open.addEventListener('click', () => el.file.click());
	el.measure.addEventListener('click', () => setMeasure(!measuring));
	el.wire.addEventListener('click', () => {
		const on = el.wire.getAttribute('aria-pressed') !== 'true';
		el.wire.setAttribute('aria-pressed', String(on));
		setWireframe(on);
	});
	el.fit.addEventListener('click', fitToContent);
	el.play.addEventListener('click', () => {
		playing = !playing;
		el.play.querySelector('span').textContent = playing ? 'Pause' : 'Play';
	});
	el.glb.addEventListener('click', () => guarded(el.glb, 'Converting', async () => download(await doc.exportGlb(), `${baseName()}.glb`)));
	el.usda.addEventListener('click', () => guarded(el.usda, 'Writing', async () => download(new Blob([doc.exportUsda()], { type: 'text/plain' }), `${baseName()}.edited.usda`)));
	el.usdz.addEventListener('click', () => guarded(el.usdz, 'Packaging', async () => download(await doc.exportUsdz(), `${baseName()}.edited.usdz`)));
	document.addEventListener('keydown', (e) => {
		if (!doc || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
		if (e.key === 'm' || e.key === 'M') setMeasure(!measuring);
		else if (e.key === 'f' || e.key === 'F') fitToContent();
		else if (e.key === 'w' || e.key === 'W') el.wire.click();
		else if (e.key === 'Escape' && measuring) setMeasure(false);
	});
}

wire();
const params = new URLSearchParams(location.search);
const deepLink = params.get('model') || params.get('src');
const support = usdRuntimeSupport();
if (support.mode === 'basic') setStatus(support.reason);
if (deepLink) openSource(deepLink);
else show('empty');

// Test hook for the Playwright proof: read-only access to the live document.
window.__usd = {
	get doc() {
		return doc;
	},
	get viewport() {
		return viewport;
	},
};
