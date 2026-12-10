// Parts Studio: split a 3D model into selectable, addressable parts.
//
// Two routes to parts, light first:
//   1. /api/forge-segment (workers/segment, CPU) splits at separate shells and
//      sharp creases in seconds to a couple of minutes. Every split starts here.
//   2. /api/forge-holopart (workers/model-holopart, GPU) is optional: it takes
//      those parts and rebuilds the faces each one hid against its neighbours.
//      It runs only when the user asks, only when the catalog says it is
//      deployed, and whenever it is down, cold or refuses, the fast parts stay
//      on screen with a note saying why (src/segment-parts.js).
//
// The result loads into a three.js scene where each part can be clicked to
// select, hidden, isolated, recoloured, deleted and downloaded, every edit with
// an undo, and the whole edited kit downloads as one GLB with named nodes.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getMeshoptDecoder } from './viewer/internal.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadForgeTools, toolUnavailable } from './forge-tool-availability.js';
import {
	summarizeSplit,
	createPartEdits,
	completeHiddenSurfaces,
	usesVertexColors,
	partActionIcon,
	classifyStartFailure,
} from './segment-parts.js';
import { createRenderer } from './webgl-support.js';
import { EXPOSURE, LENS, ORBIT } from './render/standards.js';

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_MS = 4 * 60 * 1000;
const HIGHLIGHT = new THREE.Color(0x4f8cff);
const HOVER = new THREE.Color(0x1d3a66);

const els = {
	form: document.getElementById('composer'),
	meshUrl: document.getElementById('mesh-url'),
	method: document.getElementById('method'),
	maxParts: document.getElementById('max-parts'),
	segment: document.getElementById('segment-btn'),
	segmentLabel: document.getElementById('segment-label'),
	stage: document.getElementById('stage'),
	states: {
		empty: document.getElementById('state-empty'),
		loading: document.getElementById('state-loading'),
		result: document.getElementById('state-result'),
		error: document.getElementById('state-error'),
		unconfigured: document.getElementById('state-unconfigured'),
	},
	loadingMeta: document.getElementById('loading-meta'),
	loadingNote: document.getElementById('loading-note'),
	cancel: document.getElementById('cancel'),
	viewport: document.getElementById('viewport'),
	partsList: document.getElementById('parts-list'),
	partsCount: document.getElementById('parts-count'),
	showAll: document.getElementById('show-all'),
	downloadGlb: document.getElementById('download-glb'),
	resetView: document.getElementById('reset-view'),
	selectionLabel: document.getElementById('selection-label'),
	errorMessage: document.getElementById('error-message'),
	errorTitle: document.getElementById('error-title'),
	signInLink: document.getElementById('sign-in-link'),
	retry: document.getElementById('retry'),
	undo: document.getElementById('undo'),
	partsNotes: document.getElementById('parts-notes'),
	partsFoot: document.getElementById('parts-foot'),
	fillHidden: document.getElementById('fill-hidden'),
	fillHiddenNote: document.getElementById('fill-hidden-note'),
	editLive: document.getElementById('edit-live'),
};

let pollAbort = false;
let elapsedTimer = null;

// ── three.js scene ────────────────────────────────────────────────────────────

let renderer, scene, camera, controls, pmrem, raycaster, pointer;
let modelRoot = null;
let parts = []; // { id, name, faceCount, color, object, meshes, baseEmissive }
let edits = createPartEdits([]);
let split = null; // { done, manifest, summary, source: 'segment' | 'holopart' }
let fastSplit = null; // the light split, kept while HoloPart output is on screen
let tools = null; // forge tool availability (null = unknown, fail open)
let fillToken = 0;
let selectedId = null;
let hoveredId = null;
let frameRequested = false;

function initThree() {
	if (renderer) return;
	const mount = els.viewport;

	renderer = createRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false }, { fallback: mount });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	renderer.setSize(mount.clientWidth, mount.clientHeight, false);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = EXPOSURE.stage;
	mount.appendChild(renderer.domElement);
	renderer.domElement.style.display = 'block';
	renderer.domElement.style.touchAction = 'none';

	scene = new THREE.Scene();

	pmrem = new THREE.PMREMGenerator(renderer);
	scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

	camera = new THREE.PerspectiveCamera(LENS.standard, mount.clientWidth / mount.clientHeight, 0.01, 1000);
	camera.position.set(0, 1.2, 4);

	const hemi = new THREE.HemisphereLight(0xffffff, 0x202028, 0.9);
	scene.add(hemi);
	const key = new THREE.DirectionalLight(0xffffff, 1.6);
	key.position.set(3, 6, 4);
	scene.add(key);

	controls = new OrbitControls(camera, renderer.domElement);
	controls.enableDamping = true;
	controls.dampingFactor = ORBIT.dampingFactor;
	controls.addEventListener('change', requestFrame);

	raycaster = new THREE.Raycaster();
	pointer = new THREE.Vector2();

	const ro = new ResizeObserver(() => onResize());
	ro.observe(mount);

	renderer.domElement.addEventListener('pointermove', onPointerMove);
	renderer.domElement.addEventListener('pointerdown', onPointerDown);
	renderer.domElement.addEventListener('pointerleave', () => setHover(null));

	animate();
}

function animate() {
	requestAnimationFrame(animate);
	const damping = controls?.update();
	// Render on demand: whenever damping is active or a frame was requested.
	if (frameRequested || damping) {
		frameRequested = false;
		renderer.render(scene, camera);
	}
}

function requestFrame() {
	frameRequested = true;
}

function onResize() {
	if (!renderer) return;
	const { clientWidth: w, clientHeight: h } = els.viewport;
	if (w === 0 || h === 0) return;
	renderer.setSize(w, h, false);
	camera.aspect = w / h;
	camera.updateProjectionMatrix();
	requestFrame();
}

function clearModel() {
	if (modelRoot) {
		scene.remove(modelRoot);
		modelRoot.traverse((o) => {
			if (o.isMesh) {
				o.geometry?.dispose?.();
				if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
				else o.material?.dispose?.();
			}
		});
	}
	modelRoot = null;
	parts = [];
	selectedId = null;
	hoveredId = null;
}

// Frame the camera to the model's bounding sphere.
function frameModel() {
	const box = new THREE.Box3().setFromObject(modelRoot);
	const sphere = box.getBoundingSphere(new THREE.Sphere());
	const center = sphere.center;
	const radius = sphere.radius || 1;

	controls.target.copy(center);
	const fov = (camera.fov * Math.PI) / 180;
	const dist = (radius / Math.sin(fov / 2)) * 1.25;
	const dir = new THREE.Vector3(0.6, 0.45, 1).normalize();
	camera.position.copy(center).addScaledVector(dir, dist);
	camera.near = dist / 100;
	camera.far = dist * 100;
	camera.updateProjectionMatrix();
	controls.update();
	requestFrame();
}

// Find the part id (node name like "part_03") that owns a mesh.
function partIdFor(obj) {
	let cur = obj;
	while (cur) {
		if (/^part_\d+$/i.test(cur.name)) return cur.name.toLowerCase();
		cur = cur.parent;
	}
	return obj.name || null;
}

function loadSegmentedModel(glbUrl, manifest) {
	return new Promise((resolve, reject) => {
		const loader = new GLTFLoader();
		const meshoptReady = getMeshoptDecoder().then((d) => loader.setMeshoptDecoder(d));
		meshoptReady.then(() => loader.load(
			glbUrl,
			(gltf) => {
				clearModel();
				modelRoot = gltf.scene;
				scene.add(modelRoot);

				const manifestById = new Map(
					(manifest?.parts || []).map((p) => [String(p.id).toLowerCase(), p]),
				);

				// Collect one Part record per addressable node, cloning materials so
				// per-part highlight/recolour never bleeds across shared materials.
				const byId = new Map();
				modelRoot.traverse((o) => {
					if (!o.isMesh) return;
					o.material = o.material.clone();
					// Only tinted (untextured) parts carry COLOR_0; forcing vertex
					// colours on a textured part drew it black.
					o.material.vertexColors = usesVertexColors(o.geometry);
					o.material.needsUpdate = true;
					o.userData.look = {
						color: o.material.color.clone(),
						map: o.material.map,
						vertexColors: o.material.vertexColors,
					};
					const id = partIdFor(o);
					if (!byId.has(id)) {
						const man = manifestById.get(id);
						const faceCount =
							man?.face_count ?? Math.floor((o.geometry.index?.count || o.geometry.attributes.position.count) / 3);
						const color = man?.color || '#888888';
						byId.set(id, {
							id,
							name: man?.name || id,
							faceCount,
							color,
							object: o,
							meshes: [o],
							baseEmissive: o.material.emissive.getHex(),
						});
					} else {
						byId.get(id).meshes.push(o);
					}
				});

				parts = Array.from(byId.values());
				// Order to match the manifest (top→bottom, larger→smaller) when present.
				if (manifest?.parts?.length) {
					const order = new Map(manifest.parts.map((p, i) => [String(p.id).toLowerCase(), i]));
					parts.sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999));
				} else {
					parts.sort((a, b) => b.faceCount - a.faceCount);
				}

				frameModel();
				resolve();
			},
			undefined,
			(err) => reject(new Error(`Could not load the segmented model: ${err?.message || err}`)),
		));
	});
}

// ── selection / visibility ────────────────────────────────────────────────────

function applyHighlights() {
	for (const p of parts) {
		const hex =
			p.id === selectedId ? HIGHLIGHT.getHex() : p.id === hoveredId ? HOVER.getHex() : p.baseEmissive;
		const intensity = p.id === selectedId ? 0.9 : p.id === hoveredId ? 0.45 : 1;
		for (const m of p.meshes) {
			m.material.emissive.setHex(hex);
			if (m.material.emissiveIntensity !== undefined) m.material.emissiveIntensity = intensity;
		}
	}
	requestFrame();
}

function setSelected(id) {
	selectedId = selectedId === id ? null : id;
	applyHighlights();
	syncListSelection();
	updateSelectionLabel();
}

function setHover(id) {
	if (hoveredId === id) return;
	hoveredId = id;
	renderer.domElement.style.cursor = id ? 'pointer' : 'default';
	applyHighlights();
}

// Push the edit state (hidden, isolated, deleted, recoloured) onto the meshes
// and the parts list. Every edit goes through createPartEdits so it can undo.
function applyEdits() {
	for (const p of parts) {
		const shown = edits.isShown(p.id);
		const color = edits.get(p.id)?.color || null;
		for (const m of p.meshes) {
			m.visible = shown;
			paintMesh(m, color);
		}
		if (!shown && selectedId === p.id) selectedId = null;
	}
	applyHighlights();
	renderPartsPanel();
}

// A recolour paints the part one flat colour (texture and tint set aside);
// clearing it restores the look the worker gave it.
function paintMesh(m, color) {
	const look = m.userData.look;
	if (!look) return;
	const mat = m.material;
	const wantMap = color ? null : look.map;
	const wantVc = color ? false : look.vertexColors;
	if (mat.map !== wantMap || mat.vertexColors !== wantVc) {
		mat.map = wantMap;
		mat.vertexColors = wantVc;
		mat.needsUpdate = true;
	}
	if (color) mat.color.set(color);
	else mat.color.copy(look.color);
}

function partName(id) {
	return parts.find((x) => x.id === id)?.name || id;
}

function edit(fn) {
	if (!fn()) return false;
	applyEdits();
	announce(edits.undoLabel().replace(/^Undo /, ''));
	return true;
}

function announce(text) {
	if (!els.editLive || !text) return;
	els.editLive.textContent = `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

function isolate(id) {
	const wasIsolated = edits.isolatedId() === id;
	if (edit(() => edits.isolate(id, partName(id))) && !wasIsolated) {
		selectedId = id;
		applyHighlights();
		syncListSelection();
		updateSelectionLabel();
	}
}

function showAll() {
	edit(() => edits.showAll());
}

function undo() {
	const label = edits.undo();
	if (!label) return;
	applyEdits();
	announce(`Undid ${label}`);
}

function updateSelectionLabel() {
	const p = parts.find((x) => x.id === selectedId);
	const live = edits.liveIds().length;
	els.selectionLabel.textContent = p
		? `${p.name} · ${p.faceCount.toLocaleString()} faces`
		: split?.summary.single
			? 'One continuous surface'
			: `${live} part${live === 1 ? '' : 's'} · click one to inspect`;
}

// ── parts panel ───────────────────────────────────────────────────────────────

function renderPartsPanel() {
	const single = Boolean(split?.summary.single);
	const live = edits.liveIds();
	els.partsCount.textContent = single ? '1' : `${live.length}`;
	renderNotes();
	els.partsList.innerHTML = '';
	els.partsList.classList.toggle('is-hidden', single);
	if (!single) {
		const lastOne = live.length <= 1;
		for (const p of parts) {
			const state = edits.get(p.id);
			if (!state || state.deleted) continue;
			const shown = edits.isShown(p.id);
			const isolated = edits.isolatedId() === p.id;
			const swatch = state.color || p.color;
			const name = escapeHtml(p.name);
			const row = document.createElement('div');
			row.className = 'part-row';
			row.dataset.partId = p.id;
			row.setAttribute('role', 'listitem');
			row.classList.toggle('is-hidden-part', !shown);
			row.innerHTML = `
				<button class="part-main" type="button" data-act="select" aria-label="Select ${name}">
					<span class="swatch" style="background:${swatch}"></span>
					<span class="part-text">
						<span class="part-name">${name}</span>
						<span class="part-sub">${p.id} · ${p.faceCount.toLocaleString()} faces</span>
					</span>
				</button>
				<span class="part-actions">
					<button class="icon-btn" type="button" data-act="isolate" title="${isolated ? 'Show all parts' : 'Isolate this part'}" aria-label="${isolated ? 'Show all parts' : `Isolate ${name}`}" aria-pressed="${isolated}">${partActionIcon(isolated ? 'show-all' : 'isolate')}</button>
					<button class="icon-btn" type="button" data-act="visibility" title="${shown ? 'Hide' : 'Show'} this part" aria-label="${shown ? 'Hide' : 'Show'} ${name}" aria-pressed="${!shown}">${partActionIcon(shown ? 'hide' : 'show')}</button>
					<label class="icon-btn color-btn" title="Recolor this part">
						<input type="color" data-act="recolor" value="${swatch}" aria-label="Recolor ${name}" />
					</label>
					${state.color ? `<button class="icon-btn" type="button" data-act="reset-color" title="Restore the original look" aria-label="Restore the original look of ${name}">${partActionIcon('reset-color')}</button>` : ''}
					<button class="icon-btn icon-danger" type="button" data-act="delete" title="${lastOne ? 'A kit keeps at least one part' : 'Delete this part from the kit'}" aria-label="Delete ${name}" ${lastOne ? 'disabled' : ''}>${partActionIcon('delete')}</button>
					<button class="icon-btn" type="button" data-act="download" title="Download this part as GLB" aria-label="Download ${name}">${partActionIcon('download')}</button>
				</span>`;
			row.addEventListener('mouseenter', () => setHover(p.id));
			row.addEventListener('mouseleave', () => setHover(null));
			els.partsList.appendChild(row);
		}
	}
	syncListSelection();
	updateSelectionLabel();
	syncUndo();
	syncDownloadAll();
	syncFillHidden();
}

function renderNotes() {
	const box = els.partsNotes;
	box.innerHTML = '';
	if (!split) return;
	const { summary, done, source } = split;
	const add = (kind, text, action) => {
		const div = document.createElement('div');
		div.className = 'seg-banner';
		div.dataset.kind = kind;
		const p = document.createElement('p');
		p.textContent = text;
		div.appendChild(p);
		if (action) {
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'btn btn-ghost btn-sm';
			b.textContent = action.label;
			b.addEventListener('click', action.run);
			div.appendChild(b);
		}
		box.appendChild(div);
	};
	const creaseAction =
		els.method.value === 'crease' ? null : { label: 'Try the Crease method', run: () => rerunWith('crease') };

	if (summary.single) {
		add('single', `${summary.singleNote} The model is shown as it is.`, creaseAction);
		return;
	}
	if (split.fallbackNote) add('fallback', split.fallbackNote);
	if (source === 'holopart') {
		add('filled', 'HoloPart filled the hidden surfaces of these parts.', {
			label: 'Back to the fast split',
			run: restoreFastSplit,
		});
	}
	if (summary.facesAddUp === true) {
		add('ok', `All ${summary.sourceFaces.toLocaleString()} faces are accounted for across ${summary.partCount} parts, none missing or doubled.`);
	} else if (summary.facesAddUp === false && source !== 'holopart') {
		add('warn', summary.coverageNote);
	}
	if (summary.dominantNote) add('info', summary.dominantNote, creaseAction);
	for (const w of done.warnings || []) add('muted', `Note from the splitter: ${w}.`);
	const deleted = edits.deletedCount();
	const recolored = parts.filter((p) => edits.get(p.id)?.color && !edits.get(p.id)?.deleted).length;
	if (deleted || recolored) {
		const bits = [];
		if (deleted) bits.push(`${deleted} deleted`);
		if (recolored) bits.push(`${recolored} recolored`);
		add('edit', `Edited kit: ${bits.join(', ')}. Download edited kit saves it this way; Undo steps back.`);
	}
}

function syncListSelection() {
	for (const row of els.partsList.querySelectorAll('.part-row')) {
		row.classList.toggle('is-selected', row.dataset.partId === selectedId);
	}
}

function syncUndo() {
	const can = edits.canUndo();
	els.undo.disabled = !can;
	const label = can ? edits.undoLabel() : 'Nothing to undo';
	els.undo.title = `${label} (Ctrl+Z)`;
	els.undo.setAttribute('aria-label', label);
}

function syncDownloadAll() {
	if (!split) return;
	const pristine = edits.isPristine();
	els.downloadGlb.textContent = split.summary.single ? 'Download GLB' : pristine ? 'Download all parts' : 'Download edited kit';
	els.downloadGlb.href = split.done.result_url;
	els.downloadGlb.setAttribute('download', `${safeFileName(split.source === 'holopart' ? 'parts-filled' : 'parts')}.glb`);
	els.downloadGlb.title = pristine
		? 'Every part as a named node in one GLB'
		: 'The parts you kept, with your colors, as named nodes in one GLB';
}

// Per-part export — clone the part's geometry/material into a fresh scene and
// serialize it to a standalone .glb with the real GLTFExporter.
function downloadPart(id) {
	const p = parts.find((x) => x.id === id);
	if (!p) return;
	const exportScene = new THREE.Scene();
	for (const m of p.meshes) {
		const mat = m.material.clone();
		mat.emissive.setHex(p.baseEmissive); // strip any highlight before export
		if (mat.emissiveIntensity !== undefined) mat.emissiveIntensity = 1;
		const clone = new THREE.Mesh(m.geometry, mat);
		clone.applyMatrix4(m.matrixWorld);
		clone.name = p.id;
		exportScene.add(clone);
	}
	const exporter = new GLTFExporter();
	exporter.parse(
		exportScene,
		(glb) => {
			const blob = new Blob([glb], { type: 'model/gltf-binary' });
			triggerDownload(blob, `${safeFileName(p.name)}.glb`);
		},
		(err) => announce(`Export failed: ${err?.message || err}`),
		{ binary: true },
	);
}

// The edited kit: every part not deleted (hidden ones too, hiding is a view),
// each as a node named by its part id, with recolours baked in.
function downloadKit() {
	const exportScene = new THREE.Scene();
	for (const p of parts) {
		if (edits.get(p.id)?.deleted) continue;
		const clones = p.meshes.map((m, i) => {
			const mat = m.material.clone();
			mat.emissive.setHex(p.baseEmissive);
			if (mat.emissiveIntensity !== undefined) mat.emissiveIntensity = 1;
			const clone = new THREE.Mesh(m.geometry, mat);
			clone.applyMatrix4(m.matrixWorld);
			clone.name = p.meshes.length === 1 ? p.id : `${p.id}_${i + 1}`;
			clone.userData.name = p.name;
			return clone;
		});
		// One node per part, named by its id, like the worker's own GLB.
		if (clones.length === 1) exportScene.add(clones[0]);
		else {
			const group = new THREE.Group();
			group.name = p.id;
			group.userData.name = p.name;
			clones.forEach((c) => group.add(c));
			exportScene.add(group);
		}
	}
	new GLTFExporter().parse(
		exportScene,
		(glb) => triggerDownload(new Blob([glb], { type: 'model/gltf-binary' }), 'parts-edited.glb'),
		(err) => announce(`Export failed: ${err?.message || err}`),
		{ binary: true },
	);
}

// ── job lifecycle ─────────────────────────────────────────────────────────────

function showState(name) {
	for (const [key, node] of Object.entries(els.states)) {
		if (node) node.classList.toggle('is-hidden', key !== name);
	}
	if (name === 'result') onResize();
}

// The catalog positively says the splitter is down: offer it as down.
function segmentDown() {
	return toolUnavailable(tools, 'segment');
}

function setBusy(busy) {
	els.segment.disabled = busy || segmentDown();
	els.segmentLabel.textContent = busy ? 'Segmenting…' : 'Segment';
}

function startElapsed() {
	const started = performance.now();
	stopElapsed();
	const tick = () => {
		els.loadingMeta.textContent = `Elapsed ${Math.floor((performance.now() - started) / 1000)}s`;
	};
	tick();
	elapsedTimer = window.setInterval(tick, 1000);
}

function stopElapsed() {
	if (elapsedTimer) {
		window.clearInterval(elapsedTimer);
		elapsedTimer = null;
	}
}

function sleep(ms) {
	return new Promise((r) => setTimeout(r, ms));
}

async function startJob(meshUrl) {
	const res = await fetch('/api/forge-segment', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			mesh_url: meshUrl,
			method: els.method.value,
			max_parts: Math.max(2, Math.min(64, Number(els.maxParts.value) || 24)),
		}),
	});
	const data = await res.json().catch(() => ({}));
	const failure = classifyStartFailure(res.status, data, `/segment?mesh=${encodeURIComponent(meshUrl)}`);
	if (failure) {
		const e = new Error(failure.message);
		e.kind = failure.kind;
		e.signInHref = failure.signInHref;
		throw e;
	}
	return data;
}

async function pollUntilDone(jobId) {
	const deadline = performance.now() + MAX_POLL_MS;
	while (!pollAbort && performance.now() < deadline) {
		await sleep(POLL_INTERVAL_MS);
		if (pollAbort) return null;
		const res = await fetch(`/api/forge-segment?job=${encodeURIComponent(jobId)}`);
		const data = await res.json().catch(() => ({}));
		if (data.error === 'unconfigured') {
			const e = new Error(data.message || 'unconfigured');
			e.kind = 'unconfigured';
			throw e;
		}
		if (data.status === 'done' && data.result_url) return data;
		if (data.status === 'failed') throw new Error(data.error || 'Segmentation failed.');
		if (data.status === 'running') els.loadingNote.textContent = 'Splitting at shells and concave creases…';
	}
	if (pollAbort) return null;
	throw new Error('Segmentation timed out. Try a simpler mesh or fewer parts.');
}

async function fetchManifest(url) {
	if (!url) return null;
	try {
		const res = await fetch(url);
		if (!res.ok) return null;
		return await res.json();
	} catch {
		return null;
	}
}

// Put a finished split on screen: the model, a fresh edit history, the notes.
async function showSplit(done, manifest, source) {
	const summary = summarizeSplit({ ...done, parts: manifest?.parts || done.parts });
	initThree();
	showState('result');
	await loadSegmentedModel(done.result_url, manifest);
	edits = createPartEdits(parts.map((p) => p.id));
	split = { done, manifest, summary, source, fallbackNote: null };
	selectedId = null;
	applyEdits();
}

async function run(meshUrl) {
	pollAbort = false;
	fillToken++; // a HoloPart run for the previous model no longer applies
	fastSplit = null;
	setBusy(true);
	els.loadingNote.textContent = 'Fetching and analysing the mesh…';
	startElapsed();
	showState('loading');

	try {
		// Health first: never spend the visitor's wait on a splitter the
		// catalog already says is down (the cached read costs nothing).
		tools = await loadForgeTools();
		if (segmentDown()) {
			const e = new Error('unconfigured');
			e.kind = 'unconfigured';
			throw e;
		}
		const job = await startJob(meshUrl);
		const done = await pollUntilDone(job.job_id);
		if (pollAbort || !done) return;

		// Prefer the inline parts list; fall back to the manifest URL.
		let manifest = done.parts ? { parts: done.parts } : null;
		if (!manifest && done.manifest_url) manifest = await fetchManifest(done.manifest_url);

		await showSplit(done, manifest, 'segment');
		stopElapsed();
		document.dispatchEvent(
			new CustomEvent('tws:feature-done', {
				detail: { feature: 'segment', model: { glbUrl: done.result_url, label: 'Segmented model' } },
			}),
		);
	} catch (err) {
		if (pollAbort) return;
		stopElapsed();
		if (err.kind === 'unconfigured') {
			showState('unconfigured');
			return;
		}
		if (err.kind === 'sign_in') {
			showError(err.message, { title: 'Sign in to split models', signInHref: err.signInHref });
			return;
		}
		showError(err.message || 'Something went wrong while segmenting.');
	} finally {
		setBusy(false);
	}
}

function rerunWith(method) {
	els.method.value = method;
	const url = els.meshUrl.value.trim();
	if (url.startsWith('https://')) run(url);
}

// ── heavy route: HoloPart fills hidden surfaces ──────────────────────────────

const FILL_IDLE_NOTE =
	'HoloPart rebuilds the faces each part hid against its neighbours, so a part stands on its own. ' +
	'Slower (a few minutes on a GPU) and uses one tool call.';
const FILL_DOWN_NOTE =
	'HoloPart, the slower model that fills hidden surfaces, is not running on this server right now. ' +
	'The parts above come from the fast splitter, with hidden faces left open.';

function syncFillHidden() {
	const show = Boolean(split) && !split.summary.single && split.source === 'segment' && parts.length > 1;
	els.partsFoot.classList.toggle('is-hidden', !show);
	if (!show || els.fillHidden.dataset.busy === '1') return;
	const down = toolUnavailable(tools, 'holopart');
	els.fillHidden.disabled = down;
	els.fillHidden.textContent = 'Fill hidden surfaces';
	els.fillHiddenNote.textContent = down ? FILL_DOWN_NOTE : FILL_IDLE_NOTE;
}

async function fillHidden() {
	if (!split || split.source !== 'segment') return;
	const token = ++fillToken;
	const base = split;
	const started = performance.now();
	els.fillHidden.dataset.busy = '1';
	els.fillHidden.disabled = true;
	const tick = () => {
		els.fillHidden.textContent = `Filling hidden surfaces… ${Math.floor((performance.now() - started) / 1000)}s`;
	};
	tick();
	const timer = window.setInterval(tick, 1000);
	els.fillHiddenNote.textContent = 'A cold GPU can take a few minutes to start. You can keep editing the fast parts meanwhile.';
	let outcome;
	try {
		outcome = await completeHiddenSurfaces({
			meshUrl: base.done.result_url,
			tools,
			isCurrent: () => token === fillToken,
		});
	} finally {
		window.clearInterval(timer);
		delete els.fillHidden.dataset.busy;
	}
	if (!outcome || token !== fillToken) return;
	if (outcome.kind === 'completed') {
		const data = outcome.data;
		try {
			fastSplit = { done: base.done, manifest: base.manifest };
			await showSplit(data, data.parts ? { parts: data.parts } : await fetchManifest(data.manifest_url), 'holopart');
			announce('Hidden surfaces filled');
			return;
		} catch (err) {
			outcome = { kind: 'fallback', note: `HoloPart finished but its model could not be loaded (${err.message}). These are the fast parts.` };
			fastSplit = null;
			await showSplit(base.done, base.manifest, 'segment');
		}
	}
	if (split) split.fallbackNote = outcome.note;
	renderPartsPanel();
	announce('Kept the fast parts');
}

async function restoreFastSplit() {
	if (!fastSplit) return;
	const { done, manifest } = fastSplit;
	fastSplit = null;
	await showSplit(done, manifest, 'segment');
}

// A sign-in failure swaps Try again (no retry fixes it) for a Sign in link.
function showError(message, { title = 'Segmentation failed', signInHref = null } = {}) {
	stopElapsed();
	els.errorTitle.textContent = title;
	els.errorMessage.textContent = message;
	els.signInLink.classList.toggle('is-hidden', !signInHref);
	if (signInHref) els.signInLink.href = signInHref;
	els.retry.classList.toggle('is-hidden', Boolean(signInHref));
	showState('error');
}

// ── interactions ──────────────────────────────────────────────────────────────

function setPointer(e) {
	const rect = renderer.domElement.getBoundingClientRect();
	pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
	pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

function pick() {
	raycaster.setFromCamera(pointer, camera);
	const visibleMeshes = parts.filter((p) => edits.isShown(p.id)).flatMap((p) => p.meshes);
	const hits = raycaster.intersectObjects(visibleMeshes, false);
	return hits.length ? partIdFor(hits[0].object) : null;
}

let downX = 0;
let downY = 0;
function onPointerDown(e) {
	downX = e.clientX;
	downY = e.clientY;
}
function onPointerMove(e) {
	if (!parts.length) return;
	setPointer(e);
	setHover(pick());
}
function onPointerUp(e) {
	if (!parts.length) return;
	// Only the canvas selects — a release on a parts-panel button (or anywhere
	// else) must not clobber the current selection.
	if (e.target !== renderer.domElement) return;
	// Ignore drags (orbit) — only treat a near-stationary release as a click.
	if (Math.abs(e.clientX - downX) > 4 || Math.abs(e.clientY - downY) > 4) return;
	setPointer(e);
	setSelected(pick());
}

function escapeHtml(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function safeFileName(s) {
	return String(s).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 48) || 'part';
}
function triggerDownload(blob, name) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ── wiring ────────────────────────────────────────────────────────────────────

els.form.addEventListener('submit', (e) => {
	e.preventDefault();
	const url = els.meshUrl.value.trim();
	if (!url.startsWith('https://')) {
		els.meshUrl.focus();
		showError('Enter a public https URL to a GLB/OBJ/STL/PLY mesh.');
		return;
	}
	run(url);
});

els.cancel.addEventListener('click', () => {
	pollAbort = true;
	stopElapsed();
	setBusy(false);
	showState(parts.length ? 'result' : 'empty');
});

els.retry.addEventListener('click', () => {
	const url = els.meshUrl.value.trim();
	if (url.startsWith('https://')) run(url);
	else {
		showState('empty');
		els.meshUrl.focus();
	}
});

els.showAll.addEventListener('click', showAll);
els.resetView.addEventListener('click', () => modelRoot && frameModel());
els.undo.addEventListener('click', undo);
els.fillHidden.addEventListener('click', fillHidden);

// Unedited, the link serves the worker's GLB as is; edited, it exports the kit.
els.downloadGlb.addEventListener('click', (e) => {
	if (!split || edits.isPristine()) return;
	e.preventDefault();
	downloadKit();
});

function deletePart(id) {
	edit(() => edits.remove(id, partName(id)));
}

// Delegated part-row actions.
els.partsList.addEventListener('click', (e) => {
	const btn = e.target.closest('[data-act]');
	const row = e.target.closest('.part-row');
	if (!btn || !row) return;
	const id = row.dataset.partId;
	switch (btn.dataset.act) {
		case 'select':
			setSelected(id);
			break;
		case 'isolate':
			isolate(id);
			break;
		case 'visibility':
			edit(() => edits.toggleVisible(id, partName(id)));
			break;
		case 'reset-color':
			edit(() => edits.resetColor(id, partName(id)));
			break;
		case 'delete':
			deletePart(id);
			break;
		case 'download':
			downloadPart(id);
			break;
	}
});

// Recolour previews live while the picker moves and becomes one undoable edit
// when the picker closes.
els.partsList.addEventListener('input', (e) => {
	if (e.target.dataset?.act !== 'recolor') return;
	const p = parts.find((x) => x.id === e.target.closest('.part-row')?.dataset.partId);
	if (!p) return;
	for (const m of p.meshes) paintMesh(m, e.target.value);
	requestFrame();
});
els.partsList.addEventListener('change', (e) => {
	if (e.target.dataset?.act !== 'recolor') return;
	const id = e.target.closest('.part-row')?.dataset.partId;
	if (id && !edit(() => edits.recolor(id, e.target.value, partName(id)))) applyEdits();
});

// pointerup is registered on window so a release outside the canvas still ends a drag.
window.addEventListener('pointerup', onPointerUp);

function typingInField(e) {
	const t = e.target;
	return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

document.addEventListener('keydown', (e) => {
	if (els.states.result.classList.contains('is-hidden') || typingInField(e)) return;
	if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
		e.preventDefault();
		undo();
	} else if (e.key === 'Escape') {
		if (selectedId) setSelected(selectedId);
		else showAll();
	} else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
		e.preventDefault();
		deletePart(selectedId);
	} else if (e.key.toLowerCase() === 'h' && selectedId && !e.ctrlKey && !e.metaKey) {
		edit(() => edits.toggleVisible(selectedId, partName(selectedId)));
	}
});

// Health first: a tool the catalog says is down is offered as down, not
// attempted. Unknown (offline catalog) leaves it offered; the endpoint decides.
loadForgeTools().then((t) => {
	tools = t;
	syncFillHidden();
	if (segmentDown()) {
		els.segment.disabled = true;
		if (!els.states.empty.classList.contains('is-hidden')) showState('unconfigured');
	}
});

// Deep-link: /segment?mesh=<glb_url> (e.g. from the forge result panel).
(function handleQuery() {
	const params = new URLSearchParams(location.search);
	const mesh = params.get('mesh');
	if (mesh && mesh.startsWith('https://')) {
		els.meshUrl.value = mesh;
		run(mesh);
	}
})();
