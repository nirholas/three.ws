// /splat-avatar: the scan-to-avatar creator. Upload a full-body splat scan,
// check its orientation, crop it to the person, rig it in the browser
// (rig-from-scan.js), and save the result as a splat avatar through the normal
// avatar upload path with the likeness consent and the rendered views the
// server screens.
//
// Stages: upload -> orient -> crop -> rig -> save -> done. Every stage change goes
// through show(), which keeps the progress rail, the side cards and the stage
// overlays in step, and moves focus to the card that just opened.

import { AxesHelper, Box3, Box3Helper, Color, GridHelper, PerspectiveCamera, Scene, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PREPARE_STEPS, RIG_STEPS, canonicalMatrix, cropScan, prepareScan, rigScan, setOrientation } from './rig-from-scan.js';
import { filterPackedSplats } from './scan/spark-scan.js';
import { createDrawScheduler } from './draw-scheduler.js';
import { watchContextLoss } from './context-loss.js';
import { MAX_SCAN_BYTES, ScanError, describeScanError } from './scan/scan-errors.js';
import { LIKENESS_CONSENT_SUBJECTS, LIKENESS_CONSENT_TEXT, LIKENESS_CONSENT_VERSION } from './consent.js';
import { apiFetch } from '../api.js';
import { createRenderer } from '../webgl-support.js';

const STEP_LABELS = {
	read: 'Read the file',
	decode: 'Decode the splats',
	orient: 'Find the floor and facing',
	crop: 'Crop to the person',
	render: 'Render 12 views',
	detect: 'Find the pose in each view',
	triangulate: 'Triangulate the joints in 3D',
	pose: 'Check the pose',
	skeleton: 'Fit the skeleton',
	proxy: 'Fit the body surface',
	binding: 'Bind every splat',
	package: 'Package the avatar',
};

const QUALITY_LABELS = {
	orientation: 'Orientation',
	detection: 'Pose found',
	triangulation: 'Joint agreement',
	skeleton: 'Skeleton fit',
	proxy: 'Body surface',
	binding: 'Splat binding',
};

// Errors about the file itself: re-cropping cannot fix them, only another scan can.
const FILE_ERRORS = new Set(['file_too_large', 'unsupported_format', 'decode_failed', 'webgl_unavailable']);
// Errors a different orientation can fix (an upside-down or sideways preview hides the person).
const ORIENT_ERRORS = new Set(['not_a_person', 'partial_body']);

const $ = (id) => document.getElementById(id);
const el = {
	rail: $('sa-rail'),
	stage: $('sa-stage'),
	canvas: $('sa-canvas'),
	result: $('sa-result'),
	empty: $('sa-empty'),
	busy: $('sa-busy'),
	busyTitle: $('sa-busy-title'),
	busyBar: $('sa-busy-bar'),
	busyDetail: $('sa-busy-detail'),
	error: $('sa-error'),
	errorTitle: $('sa-error-title'),
	errorDetail: $('sa-error-detail'),
	errorFix: $('sa-error-fix'),
	errorRetry: $('sa-error-retry'),
	errorNew: $('sa-error-new'),
	hud: $('sa-hud'),
	hudLabel: $('sa-hud-label'),
	signin: $('sa-signin'),
	cards: {
		guide: $('sa-card-guide'),
		orient: $('sa-card-orient'),
		crop: $('sa-card-crop'),
		rig: $('sa-card-rig'),
		save: $('sa-card-save'),
		done: $('sa-card-done'),
	},
	turn: $('sa-turn'),
	turnOut: $('sa-turn-out'),
	flip: $('sa-flip'),
	reset: $('sa-reset'),
	orientStats: $('sa-orient-stats'),
	toCrop: $('sa-to-crop'),
	width: $('sa-width'),
	widthOut: $('sa-width-out'),
	top: $('sa-top'),
	topOut: $('sa-top-out'),
	floor: $('sa-floor'),
	cropStats: $('sa-crop-stats'),
	backOrient: $('sa-back-orient'),
	rig: $('sa-rig'),
	rigTitle: $('sa-rig-title'),
	rigSteps: $('sa-rig-steps'),
	quality: $('sa-quality'),
	saveSignin: $('sa-save-signin'),
	name: $('sa-name'),
	subjectSelf: $('sa-subject-self'),
	subjectOther: $('sa-subject-other'),
	consent: $('sa-consent'),
	consentText: $('sa-consent-text'),
	visibility: $('sa-visibility'),
	saveStatus: $('sa-save-status'),
	saveBar: $('sa-save-bar'),
	save: $('sa-save'),
	doneNote: $('sa-done-note'),
	open: $('sa-open'),
	again: $('sa-again'),
	file: $('sa-file'),
};

const app = {
	stage: 'upload',
	file: null,
	state: null,
	rigged: null,
	resultUrl: null,
	user: undefined,
	busy: false,
	errorCode: null,
};

// ---------------------------------------------------------------------------
// Stage, rail and overlays

const RAIL_ORDER = ['upload', 'orient', 'crop', 'rig', 'save'];
const CARD_FOR_STAGE = { upload: 'guide', orient: 'orient', crop: 'crop', rig: 'rig', save: 'save', done: 'done' };

function show(stage, { focus = true } = {}) {
	app.stage = stage;
	const railStage = stage === 'done' ? 'save' : stage;
	const at = RAIL_ORDER.indexOf(railStage);
	for (const li of el.rail.querySelectorAll('li[data-stage]')) {
		const i = RAIL_ORDER.indexOf(li.dataset.stage);
		li.classList.toggle('is-current', i === at && stage !== 'done');
		li.classList.toggle('is-done', i < at || stage === 'done');
		if (i === at && stage !== 'done') li.setAttribute('aria-current', 'step');
		else li.removeAttribute('aria-current');
	}
	for (const [name, card] of Object.entries(el.cards)) card.hidden = name !== CARD_FOR_STAGE[stage];
	el.empty.hidden = stage !== 'upload';
	const showResult = stage === 'save' || stage === 'done';
	el.result.hidden = !showResult;
	el.canvas.hidden = showResult;
	el.hud.hidden = !(stage === 'orient' || stage === 'crop');
	if (focus) {
		const card = el.cards[CARD_FOR_STAGE[stage]];
		const target = card.querySelector('h2');
		if (target && stage !== 'upload') {
			target.tabIndex = -1;
			target.focus({ preventScroll: false });
		}
	}
}

function setBusy(title, { pct = null, detail = '' } = {}) {
	el.busy.hidden = false;
	el.busyTitle.textContent = title;
	el.busyDetail.textContent = detail;
	const bar = el.busyBar.querySelector('i');
	if (pct == null) {
		el.busyBar.classList.add('is-indeterminate');
		bar.style.width = '';
	} else {
		el.busyBar.classList.remove('is-indeterminate');
		bar.style.width = `${Math.round(Math.max(0, Math.min(1, pct)) * 100)}%`;
	}
}

function clearBusy() {
	el.busy.hidden = true;
}

function showError(err) {
	const d = describeScanError(err);
	app.errorCode = d.code;
	if (!(err instanceof ScanError)) console.error('[splat-avatar]', err);
	clearBusy();
	el.error.hidden = false;
	el.errorTitle.textContent = d.title;
	el.errorDetail.textContent = d.detail;
	el.errorFix.textContent = d.fix;
	const canAdjust = !!app.state && !FILE_ERRORS.has(d.code);
	el.errorRetry.hidden = !canAdjust;
	el.errorRetry.textContent = ORIENT_ERRORS.has(d.code) ? 'Check the orientation' : 'Adjust the crop and retry';
	(canAdjust ? el.errorRetry : el.errorNew).focus();
}

function clearError() {
	el.error.hidden = true;
	app.errorCode = null;
}

function stats(dl, rows) {
	dl.replaceChildren();
	for (const [label, value, key] of rows) {
		const dt = document.createElement('dt');
		const dd = document.createElement('dd');
		dt.textContent = label;
		dd.textContent = value;
		if (key) {
			dt.className = 'is-key';
			dd.className = 'is-key';
		}
		dl.append(dt, dd);
	}
}

const fmtCount = (n) => Number(n).toLocaleString();
const fmtMetres = (m) => `${m.toFixed(2)} m`;
const fmtMB = (bytes) => `${(bytes / 1048576).toFixed(bytes < 10 * 1048576 ? 1 : 0)} MB`;

// ---------------------------------------------------------------------------
// Step list (prepare and rig)

function renderSteps(title, steps) {
	el.rigTitle.textContent = title;
	el.rigSteps.replaceChildren();
	for (const step of steps) {
		const li = document.createElement('li');
		li.dataset.step = step;
		const dot = document.createElement('i');
		dot.setAttribute('aria-hidden', 'true');
		const label = document.createElement('span');
		label.textContent = STEP_LABELS[step] || step;
		const count = document.createElement('span');
		li.append(dot, label, count);
		el.rigSteps.append(li);
	}
}

function markStep(step, info) {
	const items = [...el.rigSteps.querySelectorAll('li[data-step]')];
	const at = items.findIndex((li) => li.dataset.step === step);
	if (at < 0) return;
	items.forEach((li, i) => {
		if (i < at) {
			li.classList.remove('is-active');
			li.classList.add('is-done');
		}
	});
	const li = items[at];
	li.classList.add('is-active');
	li.classList.remove('is-done');
	const count = li.lastElementChild;
	if (info && info.total) {
		count.textContent = `${info.done} / ${info.total}`;
		if (info.done === info.total) {
			li.classList.remove('is-active');
			li.classList.add('is-done');
		}
	}
}

function finishSteps() {
	for (const li of el.rigSteps.querySelectorAll('li[data-step]')) {
		li.classList.remove('is-active');
		li.classList.add('is-done');
	}
}

function failActiveStep() {
	const active = el.rigSteps.querySelector('li.is-active') || [...el.rigSteps.querySelectorAll('li:not(.is-done)')][0];
	if (!active) return;
	active.classList.remove('is-active');
	active.classList.add('is-failed');
}

// ---------------------------------------------------------------------------
// Live preview of the cropped scan

const preview = {
	renderer: null,
	scene: null,
	camera: null,
	controls: null,
	spark: null,
	mesh: null,
	packed: null,
	boxHelper: null,
	grid: null,
	frame: 0,
	draws: null,
	contextWatch: null,
	paused: false,
	rebuildTimer: 0,
};

/** Something in the preview changed: draw until it settles (see draw-scheduler.js). */
function previewChanged() {
	preview.draws?.invalidate(performance.now());
}

function ensurePreview(SPARK) {
	if (preview.renderer) return;
	const host = el.canvas;
	const renderer = createRenderer({ antialias: false });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	host.replaceChildren(renderer.domElement);
	const scene = new Scene();
	scene.background = new Color(0x0d0f14);
	const camera = new PerspectiveCamera(40, 1, 0.01, 200);
	const controls = new OrbitControls(camera, renderer.domElement);
	controls.enableDamping = true;
	controls.addEventListener('change', previewChanged);
	const spark = new SPARK.SparkRenderer({ renderer });
	scene.add(spark);
	const grid = new GridHelper(4, 16, 0x3a3f4b, 0x22262e);
	scene.add(grid);
	const axes = new AxesHelper(0.25);
	axes.position.set(0, 0.001, 0);
	scene.add(axes);
	Object.assign(preview, { renderer, scene, camera, controls, spark, grid, draws: createDrawScheduler() });
	resizePreview();
	window.addEventListener('resize', resizePreview);
	// disposePreview releases this context on purpose once rigging is done;
	// the watch is released first so that is not reported as a loss.
	preview.contextWatch = watchContextLoss(renderer.domElement, () => {
		disposePreview();
		showError(new ScanError('webgl_unavailable', 'The browser reclaimed the preview\'s graphics context. Close other 3D tabs and retry.'));
	});
	const tick = (now) => {
		preview.frame = requestAnimationFrame(tick);
		if (preview.paused) return;
		controls.update();
		if (preview.draws.shouldDraw(now)) renderer.render(scene, camera);
	};
	preview.frame = requestAnimationFrame(tick);
}

function resizePreview() {
	if (!preview.renderer) return;
	const w = el.canvas.clientWidth || 640;
	const h = el.canvas.clientHeight || 480;
	preview.renderer.setSize(w, h);
	preview.camera.aspect = w / h;
	preview.camera.updateProjectionMatrix();
	previewChanged();
}

/** Replace the previewed splats with the current crop of the scan. */
function rebuildPreview() {
	const { state } = app;
	if (!state) return;
	ensurePreview(state.SPARK);
	const { SPARK } = state;
	const packed = filterPackedSplats(SPARK, state.scan.packed, state.crop.keep);
	const mesh = new SPARK.SplatMesh({ packedSplats: packed });
	mesh.matrixAutoUpdate = false;
	mesh.matrix.fromArray(canonicalMatrix(state));
	mesh.matrixWorldNeedsUpdate = true;
	preview.scene.add(mesh);
	mesh.initialized?.then(previewChanged);
	const oldMesh = preview.mesh;
	const oldPacked = preview.packed;
	preview.mesh = mesh;
	preview.packed = packed;
	if (oldMesh) {
		preview.scene.remove(oldMesh);
		try { oldMesh.dispose?.(); } catch { /* already released */ }
	}
	if (oldPacked && oldPacked !== state.scan.packed) {
		try { oldPacked.dispose?.(); } catch { /* already released */ }
	}
	updateBoxHelper();
}

function schedulePreviewRebuild() {
	clearTimeout(preview.rebuildTimer);
	preview.rebuildTimer = setTimeout(rebuildPreview, 180);
}

function updateBoxHelper() {
	const { state } = app;
	if (!state || !preview.scene) return;
	if (preview.boxHelper) {
		preview.scene.remove(preview.boxHelper);
		preview.boxHelper.dispose?.();
	}
	const box = new Box3(new Vector3(...state.box.min), new Vector3(...state.box.max));
	preview.boxHelper = new Box3Helper(box, app.stage === 'crop' ? 0xa78bfa : 0x4b5060);
	preview.scene.add(preview.boxHelper);
	const size = Math.max(4, Math.ceil(Math.max(state.box.max[0], state.box.max[2]) * 4));
	if (preview.grid.userData.size !== size) {
		preview.scene.remove(preview.grid);
		preview.grid.dispose?.();
		preview.grid = new GridHelper(size, size * 4, 0x3a3f4b, 0x22262e);
		preview.grid.userData.size = size;
		preview.scene.add(preview.grid);
	}
	previewChanged();
}

function frameView(view = 'front') {
	const { state } = app;
	if (!state || !preview.camera) return;
	const h = state.frame.height * state.scale;
	const dist = h * 1.9;
	const target = new Vector3(0, h * 0.5, 0);
	if (view === 'side') preview.camera.position.set(dist, h * 0.55, 0);
	else preview.camera.position.set(0, h * 0.55, dist);
	preview.controls.target.copy(target);
	preview.camera.near = h * 0.01;
	preview.camera.far = h * 40;
	preview.camera.updateProjectionMatrix();
	preview.controls.update();
	previewChanged();
	el.hudLabel.textContent = view === 'side' ? 'Side view: the person should stand upright on the grid' : 'Front view: the person should face you, standing on the grid';
}

function disposePreview() {
	if (!preview.renderer) return;
	cancelAnimationFrame(preview.frame);
	clearTimeout(preview.rebuildTimer);
	window.removeEventListener('resize', resizePreview);
	const { renderer, spark, controls, mesh, packed } = preview;
	preview.contextWatch?.release();
	try { mesh?.dispose?.(); } catch { /* already released */ }
	try { packed?.dispose?.(); } catch { /* already released */ }
	// Spark's dispose rejects its in-flight worker calls with no handler of its
	// own; the same scoped quiet window splat-stage.js uses keeps them out of the
	// console (see the note in mountSplatScene's dispose).
	let quiet = true;
	const quietRejection = (e) => { if (quiet) e.preventDefault(); };
	window.addEventListener('unhandledrejection', quietRejection);
	setTimeout(() => {
		quiet = false;
		window.removeEventListener('unhandledrejection', quietRejection);
	}, 50);
	try { spark?.dispose?.(); } catch { /* already released */ }
	try { controls?.dispose?.(); } catch { /* already released */ }
	try {
		renderer.forceContextLoss?.();
		renderer.dispose?.();
	} catch { /* context already lost */ }
	el.canvas.replaceChildren();
	Object.assign(preview, { renderer: null, scene: null, camera: null, controls: null, spark: null, mesh: null, packed: null, boxHelper: null, grid: null, frame: 0, draws: null, contextWatch: null, paused: false });
}

// ---------------------------------------------------------------------------
// Upload and prepare

function readWithProgress(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onprogress = (e) => {
			if (e.lengthComputable) setBusy('Reading the scan', { pct: e.loaded / e.total, detail: `${fmtMB(e.loaded)} of ${fmtMB(e.total)}` });
		};
		reader.onerror = () => reject(new ScanError('decode_failed', reader.error?.message || 'The browser could not read the file.'));
		reader.onload = () => resolve(new Uint8Array(reader.result));
		reader.readAsArrayBuffer(file);
	});
}

async function startWithFile(file) {
	if (!file || app.busy) return;
	resetSession();
	app.file = file;
	clearError();
	app.busy = true;
	try {
		if (file.size > MAX_SCAN_BYTES) {
			throw new ScanError('file_too_large', `"${file.name}" is ${fmtMB(file.size)}; the limit is ${fmtMB(MAX_SCAN_BYTES)}.`);
		}
		setBusy('Reading the scan', { pct: 0, detail: `${file.name}, ${fmtMB(file.size)}` });
		show('upload', { focus: false });
		el.empty.hidden = true;
		const bytes = await readWithProgress(file);
		renderSteps('Preparing the scan', PREPARE_STEPS);
		el.cards.guide.hidden = true;
		el.cards.rig.hidden = false;
		const state = await prepareScan({ name: file.name, bytes }, {
			onStep: (step) => {
				markStep(step);
				setBusy(STEP_LABELS[step] || 'Preparing', { detail: `${file.name}, ${fmtMB(file.size)}` });
			},
		});
		finishSteps();
		app.state = state;
		el.empty.hidden = true;
		rebuildPreview();
		syncOrientControls();
		show('orient');
		frameView('front');
		clearBusy();
	} catch (err) {
		failActiveStep();
		showError(err);
	} finally {
		app.busy = false;
	}
}

function resetSession() {
	if (app.resultUrl) URL.revokeObjectURL(app.resultUrl);
	disposePreview();
	if (app.state?.scan?.packed) {
		try { app.state.scan.packed.dispose?.(); } catch { /* already released */ }
	}
	Object.assign(app, { file: null, state: null, rigged: null, resultUrl: null });
	el.result.removeAttribute('src');
	el.save.disabled = true;
	setStatus(null);
	el.saveBar.hidden = true;
}

// ---------------------------------------------------------------------------
// Orient

function syncOrientControls() {
	const { state } = app;
	el.turn.value = String(state.turnDeg);
	el.turnOut.textContent = `${state.turnDeg}°`;
	el.flip.setAttribute('aria-pressed', String(state.flipped));
	const method = {
		floor: 'Floor plane found',
		'principal-axis': 'Body axis (no floor in the scan)',
		flipped: 'Flipped by hand',
	}[state.frame.method] || state.frame.method;
	stats(el.orientStats, [
		['Splats in the file', fmtCount(state.scan.count)],
		['Up axis from', method],
		['Standing height', fmtMetres(state.frame.height * state.scale), true],
		...(state.scale !== 1 ? [['Rescaled to metres', `x${state.scale.toFixed(3)}`]] : []),
	]);
}

function applyOrientation(next) {
	const { state } = app;
	if (!state) return;
	let turn = Math.round(next.turnDeg ?? state.turnDeg);
	turn = ((((turn + 180) % 360) + 360) % 360) - 180;
	setOrientation(state, { turnDeg: turn, flipped: next.flipped ?? state.flipped });
	syncOrientControls();
	schedulePreviewRebuild();
}

// ---------------------------------------------------------------------------
// Crop

function syncCropControls() {
	const { state } = app;
	const width = state.box.max[0] - state.box.min[0];
	const top = state.box.max[1];
	el.width.max = String(Math.max(2, +(width * 1.5).toFixed(2)));
	el.top.max = String(Math.max(2.6, +(top * 1.5).toFixed(2)));
	el.width.value = String(width);
	el.top.value = String(top);
	el.widthOut.textContent = fmtMetres(width);
	el.topOut.textContent = fmtMetres(top);
	el.floor.checked = state.removeFloor;
	syncCropStats();
}

function syncCropStats() {
	const { crop } = app.state;
	const r = crop.removed;
	stats(el.cropStats, [
		['Kept on the person', fmtCount(crop.kept), true],
		['Outside the box', fmtCount(r.box)],
		['Floor', fmtCount(r.floor)],
		['Faint (near invisible)', fmtCount(r.opacity)],
		['Loose floaters', fmtCount(r.detached)],
		['Person height', fmtMetres(Math.max(0, crop.bounds.max[1]))],
	]);
	el.rig.disabled = crop.kept === 0;
}

function applyCrop() {
	const { state } = app;
	if (!state) return;
	const r = Number(el.width.value) / 2;
	const top = Number(el.top.value);
	el.widthOut.textContent = fmtMetres(r * 2);
	el.topOut.textContent = fmtMetres(top);
	cropScan(state, { min: [-r, 0, -r], max: [r, top, r] }, { removeFloor: el.floor.checked });
	syncCropStats();
	updateBoxHelper();
	schedulePreviewRebuild();
}

// ---------------------------------------------------------------------------
// Rig

async function runRig() {
	const { state } = app;
	if (!state || app.busy) return;
	app.busy = true;
	clearError();
	renderSteps('Rigging', RIG_STEPS);
	show('rig');
	el.hud.hidden = true;
	preview.paused = true;
	const started = performance.now();
	const elapsed = () => {
		const s = Math.round((performance.now() - started) / 1000);
		return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
	};
	try {
		const result = await rigScan(state, {
			onStep: (step, info) => {
				markStep(step, info);
				const total = info?.total || 0;
				setBusy(STEP_LABELS[step] || 'Rigging', {
					pct: total ? info.done / total : null,
					detail: `${total ? `${info.done} of ${total}, ` : ''}${elapsed()} so far. Keep this tab open.`,
				});
			},
		});
		finishSteps();
		app.rigged = result;
		disposePreview();
		await showResult(result);
		clearBusy();
		show('save');
		updateSaveEnabled();
	} catch (err) {
		failActiveStep();
		preview.paused = false;
		previewChanged();
		// The rig may have re-cropped with the body seeds; show the crop it ended on.
		if (app.state) {
			rebuildPreview();
			syncCropControls();
		}
		showError(err);
	} finally {
		app.busy = false;
	}
}

async function showResult(result) {
	await import('../element.js');
	if (app.resultUrl) URL.revokeObjectURL(app.resultUrl);
	app.resultUrl = URL.createObjectURL(new Blob([result.glb], { type: 'model/gltf-binary' }));
	el.result.hidden = false;
	el.canvas.hidden = true;
	el.result.setAttribute('src', app.resultUrl);
	renderQuality(result);
	if (!el.name.value) el.name.value = (app.file?.name || 'Scan').replace(/\.[^.]+$/, '').slice(0, 120);
}

function renderQuality(result) {
	el.quality.replaceChildren();
	for (const [key, label] of Object.entries(QUALITY_LABELS)) {
		const q = result.quality[key];
		if (!q) continue;
		const row = document.createElement('div');
		row.className = 'sa-q';
		if (q.score < 0.6) row.classList.add('is-low');
		const name = document.createElement('span');
		name.textContent = label;
		const bar = document.createElement('div');
		bar.className = 'sa-bar';
		bar.setAttribute('role', 'meter');
		bar.setAttribute('aria-label', label);
		bar.setAttribute('aria-valuemin', '0');
		bar.setAttribute('aria-valuemax', '100');
		bar.setAttribute('aria-valuenow', String(Math.round(q.score * 100)));
		const fill = document.createElement('i');
		fill.style.width = `${Math.round(q.score * 100)}%`;
		bar.append(fill);
		const value = document.createElement('b');
		value.textContent = `${Math.round(q.score * 100)}`;
		row.append(name, bar, value);
		el.quality.append(row);
	}
	const summary = document.createElement('p');
	summary.textContent = `${result.pose.toUpperCase()} pose, ${fmtCount(result.splatCount)} splats, ${fmtMetres(result.height)} tall, ${fmtMB(result.glb.byteLength)}.`;
	el.quality.append(summary);
}

// ---------------------------------------------------------------------------
// Session and save

async function refreshSession() {
	try {
		const res = await apiFetch('/api/auth/me', { allowAnonymous: true });
		const body = res.ok ? await res.json() : null;
		app.user = body?.user || null;
	} catch {
		app.user = undefined;
	}
	renderSignin();
	updateSaveEnabled();
}

function renderSignin() {
	const next = encodeURIComponent('/splat-avatar');
	const link = (newTab) => `<a href="/login?next=${next}"${newTab ? ' target="_blank" rel="noopener"' : ''}>Sign in</a>`;
	if (app.user === null) {
		el.signin.hidden = false;
		el.signin.className = 'sa-notice is-warn';
		el.signin.innerHTML = `You can try the whole flow signed out. ${link(false)} before you start if you want to save the avatar.`;
		el.saveSignin.hidden = false;
		el.saveSignin.className = 'sa-notice is-warn';
		el.saveSignin.innerHTML = `${link(true)} in a new tab to save. Your rigged avatar stays here; come back to this tab when you are signed in.`;
	} else if (app.user === undefined) {
		el.signin.hidden = true;
		el.saveSignin.hidden = false;
		el.saveSignin.className = 'sa-notice is-warn';
		el.saveSignin.textContent = 'Could not check whether you are signed in. Check your connection; this re-checks when you return to the tab.';
	} else {
		el.signin.hidden = true;
		el.saveSignin.hidden = true;
	}
}

function selectedSubject() {
	return document.querySelector('input[name="sa-subject"]:checked')?.value || null;
}

function updateSaveEnabled() {
	el.save.disabled = !(app.rigged && app.user && selectedSubject() && el.consent.checked && el.name.value.trim() && !app.busy);
}

function setStatus(text, kind = 'warn') {
	if (!text) {
		el.saveStatus.hidden = true;
		el.saveStatus.textContent = '';
		return;
	}
	el.saveStatus.hidden = false;
	el.saveStatus.className = `sa-notice is-${kind}`;
	el.saveStatus.textContent = text;
}

async function errorText(res, fallback) {
	try {
		const body = await res.json();
		return body.error_description || body.error || fallback;
	} catch {
		return fallback;
	}
}

function putWithProgress(presign, bytes, onProgress) {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open(presign.method || 'PUT', presign.upload_url, true);
		for (const [k, v] of Object.entries(presign.headers || {})) xhr.setRequestHeader(k, v);
		xhr.upload.onprogress = (e) => {
			if (e.lengthComputable) onProgress(e.loaded / e.total);
		};
		xhr.onerror = () => reject(new Error('The upload lost its connection. Check your network and save again.'));
		xhr.onabort = () => reject(new Error('The upload was cancelled.'));
		xhr.onload = () => {
			if (xhr.status >= 200 && xhr.status < 300) resolve();
			else reject(new Error(`The storage server refused the upload (HTTP ${xhr.status}). Save again; if it repeats, reload the page.`));
		};
		xhr.send(bytes);
	});
}

function setSaveProgress(pct) {
	el.saveBar.hidden = false;
	el.saveBar.querySelector('i').style.width = `${Math.round(Math.max(0, Math.min(1, pct)) * 100)}%`;
}

async function save() {
	const { rigged } = app;
	const subject = selectedSubject();
	if (!rigged || !subject || !el.consent.checked || app.busy) return;
	app.busy = true;
	updateSaveEnabled();
	const glb = new Uint8Array(rigged.glb);
	try {
		setStatus('Preparing the upload...');
		setSaveProgress(0);
		const presignRes = await apiFetch('/api/avatars/presign', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ size_bytes: glb.byteLength, content_type: 'model/gltf-binary' }),
		});
		if (presignRes.status === 401) throw new Error('Your session ended. Sign in in a new tab, then save again.');
		if (!presignRes.ok) throw new Error(await errorText(presignRes, `The upload could not start (HTTP ${presignRes.status}).`));
		const presign = await presignRes.json();

		setStatus(`Uploading ${fmtMB(glb.byteLength)}...`);
		await putWithProgress(presign, glb, (p) => setSaveProgress(p * 0.9));

		setStatus('Saving the avatar and screening the views...');
		const createRes = await apiFetch('/api/avatars', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				name: el.name.value.trim().slice(0, 120),
				visibility: el.visibility.value,
				size_bytes: glb.byteLength,
				content_type: 'model/gltf-binary',
				storage_key: presign.storage_key,
				source: 'upload',
				tags: ['splat-avatar'],
				splat_avatar: {
					consent: { subject, version: LIKENESS_CONSENT_VERSION, accepted: true },
					views: rigged.moderationViews,
					quality: rigged.quality,
				},
			}),
		});
		if (!createRes.ok) throw new Error(await errorText(createRes, `The avatar could not be saved (HTTP ${createRes.status}).`));
		const created = await createRes.json();
		setSaveProgress(0.95);

		// The thumbnail is cosmetic; the avatar is saved without it if this fails.
		let thumbOk = true;
		try {
			const thumbRes = await apiFetch('/api/avatars/thumbnail', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ avatar_id: created.avatar.id, png_base64: rigged.thumbnail }),
			});
			thumbOk = thumbRes.ok;
		} catch {
			thumbOk = false;
		}
		setSaveProgress(1);
		showDone(created, { thumbOk });
	} catch (err) {
		setStatus(err.message || String(err), 'error');
		el.saveBar.hidden = true;
	} finally {
		app.busy = false;
		updateSaveEnabled();
	}
}

function showDone(created, { thumbOk }) {
	const { avatar, moderation } = created;
	const verdict = moderation?.verdict || 'clear';
	const asked = el.visibility.value;
	const notes = {
		clear: asked === 'private' ? 'Saved privately. Only you can see it.' : `Saved and ${avatar.visibility === 'public' ? 'listed in the public gallery' : 'shareable by link'}.`,
		undecided: 'Saved privately. The content screen could not decide yet; it checks the avatar again when you share it, and sharing opens once it passes.',
		blocked: 'Saved privately. The content screen flagged the rendered views, so this avatar cannot be shared. Delete it from My creations if it was a mistake.',
	};
	el.doneNote.className = `sa-notice ${verdict === 'clear' ? 'is-ok' : verdict === 'blocked' ? 'is-error' : 'is-warn'}`;
	el.doneNote.textContent = notes[verdict] + (thumbOk ? '' : ' The thumbnail did not upload; the gallery shows a placeholder until you set one from the avatar page.');
	el.open.href = `/avatars/${encodeURIComponent(avatar.id)}`;
	setStatus(null);
	el.saveBar.hidden = true;
	show('done');
}

// ---------------------------------------------------------------------------
// Wiring

function openPicker() {
	if (app.busy) return;
	el.file.value = '';
	el.file.click();
}

function startOver() {
	if (app.busy) return;
	resetSession();
	clearError();
	clearBusy();
	el.name.value = '';
	el.consent.checked = false;
	for (const r of document.querySelectorAll('input[name="sa-subject"]')) r.checked = false;
	show('upload', { focus: false });
	el.empty.focus();
}

function wire() {
	el.subjectSelf.textContent = LIKENESS_CONSENT_SUBJECTS.self;
	el.subjectOther.textContent = LIKENESS_CONSENT_SUBJECTS.consented_other;
	el.consentText.textContent = LIKENESS_CONSENT_TEXT;

	el.empty.addEventListener('click', openPicker);
	el.empty.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			openPicker();
		}
	});
	el.file.addEventListener('change', () => startWithFile(el.file.files?.[0]));

	// Drop anywhere on the stage while nothing is being processed.
	el.stage.addEventListener('dragover', (e) => {
		if (app.busy || !e.dataTransfer?.types?.includes('Files')) return;
		e.preventDefault();
		el.stage.classList.add('is-dragover');
	});
	el.stage.addEventListener('dragleave', (e) => {
		if (!el.stage.contains(e.relatedTarget)) el.stage.classList.remove('is-dragover');
	});
	el.stage.addEventListener('drop', (e) => {
		el.stage.classList.remove('is-dragover');
		if (app.busy) return;
		e.preventDefault();
		const file = e.dataTransfer?.files?.[0];
		if (file) startWithFile(file);
	});

	el.errorRetry.addEventListener('click', () => {
		const code = app.errorCode;
		clearError();
		if (!app.state) return startOver();
		show(ORIENT_ERRORS.has(code) ? 'orient' : 'crop');
		if (app.stage === 'crop') syncCropControls();
		else syncOrientControls();
		updateBoxHelper();
		frameView('front');
	});
	el.errorNew.addEventListener('click', () => {
		startOver();
		openPicker();
	});

	for (const b of el.hud.querySelectorAll('[data-view]')) b.addEventListener('click', () => frameView(b.dataset.view));

	for (const b of el.cards.orient.querySelectorAll('[data-turn]')) {
		b.addEventListener('click', () => applyOrientation({ turnDeg: (app.state?.turnDeg || 0) + Number(b.dataset.turn) }));
	}
	el.turn.addEventListener('input', () => {
		el.turnOut.textContent = `${el.turn.value}°`;
		applyOrientation({ turnDeg: Number(el.turn.value) });
	});
	el.flip.addEventListener('click', () => applyOrientation({ flipped: !app.state?.flipped }));
	el.reset.addEventListener('click', () => applyOrientation({ turnDeg: 0, flipped: false }));
	el.toCrop.addEventListener('click', () => {
		show('crop');
		syncCropControls();
		updateBoxHelper();
	});

	el.width.addEventListener('input', applyCrop);
	el.top.addEventListener('input', applyCrop);
	el.floor.addEventListener('change', applyCrop);
	el.backOrient.addEventListener('click', () => {
		show('orient');
		syncOrientControls();
		updateBoxHelper();
	});
	el.rig.addEventListener('click', runRig);

	for (const b of document.querySelectorAll('#sa-clips [data-clip]')) {
		b.addEventListener('click', () => {
			el.result.playClip?.(b.dataset.clip, { userInitiated: true });
			for (const o of document.querySelectorAll('#sa-clips [data-clip]')) o.setAttribute('aria-pressed', String(o === b));
		});
	}

	el.name.addEventListener('input', updateSaveEnabled);
	el.consent.addEventListener('change', updateSaveEnabled);
	for (const r of document.querySelectorAll('input[name="sa-subject"]')) r.addEventListener('change', updateSaveEnabled);
	el.save.addEventListener('click', save);
	el.again.addEventListener('click', () => {
		startOver();
		openPicker();
	});

	// Signing in happens in another tab; re-check when the user comes back.
	window.addEventListener('focus', () => {
		if (!app.user) refreshSession();
	});
	window.addEventListener('beforeunload', (e) => {
		if (app.busy || (app.rigged && app.stage === 'save')) e.preventDefault();
	});
	el.result.addEventListener('agent:error', (e) => {
		setStatus(`The preview could not load the avatar: ${e.detail?.message || e.detail?.error || 'unknown error'}. You can still save it.`, 'error');
	});
}

wire();
show('upload', { focus: false });
refreshSession();
