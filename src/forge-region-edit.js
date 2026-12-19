// Forge: Edit a part (roadmap G7).
//
// Select one region of the finished model (brush over it, or pick a whole
// part), say what it should become, and only that region is rebuilt; every
// other triangle keeps its exact bytes. The result is a new version in the
// Iterate strip (src/forge-conversational-refine.js), with its parent
// recorded, so Undo and the version list work as they do for Iterate.
//
// The selection runs on the model itself in a small three.js editor of its
// own (the main viewer is <model-viewer>, which does not expose triangles).
// GLTFLoader's parser.associations names the glTF node and primitive of every
// mesh, so the face numbers sent are the file's own and the server cuts
// exactly the triangles that were painted (api/_lib/glb-region-replace.js).
// The selection logic itself is DOM-free in src/shared/region-select.js.
//
// The job runs at POST/GET /api/forge-region-edit (api/forge-region-edit.js);
// every GET runs the next step and answers the real stage, so the progress
// shown is the server's, never a timer.
//
// Touch screens get part picking only: a finger cannot brush and turn the
// model at once, and the panel says so.

import { escapeHtml } from './shared/coin-format.js';
import { t as ft, plural as fplural, formatNumber, locale } from './forge-i18n.js';
import {
	buildRegionIndex,
	createSelection,
	brushAt,
	connectedFaces,
	grow,
	shrink,
	partsOf,
	partOfFace,
	toWire,
	selectedByPiece,
	globalFace,
} from './shared/region-select.js';

const actions = document.querySelector('#state-result .result-bar .actions');
const resultBar = document.getElementById('state-result');
const viewer = document.getElementById('viewer');

const ENDPOINT = '/api/forge-region-edit';
const BRUSH_DEFAULT = 6; // percent of the model's diagonal
// Copy goes through the Forge bridge (src/forge-i18n.js): every string has a
// key under forge.region_edit in public/locales/en.json with the same English.
const localOnlyNote = () =>
	ft(
		'forge.region_edit.local_only',
		'Edit a part works on a saved model, and this one only exists in this tab. Save it to your account or generate it on three.ws first.',
	);
const nothingSelected = (touch) =>
	touch
		? ft('forge.region_edit.nothing_selected_touch', 'Nothing selected yet. Tap the part to rebuild, or pick it from the list.')
		: ft(
				'forge.region_edit.nothing_selected',
				'Nothing selected yet. Brush over the part to rebuild (drag; hold Shift to erase), or pick a whole part from the list.',
			);
const notAvailable = () => ft('forge.region_edit.not_available', 'Edit a part is not available on this server yet.');

// The pipeline's stages by id. The server sends English labels too; these are
// shown so the reader sees them in their own language.
const stageWords = (id) =>
	({
		reference: () => ft('forge.region_edit.stage_reference', 'Drawing the new part'),
		generating: () => ft('forge.region_edit.stage_generating', 'Building the part in 3D'),
		fitting: () => ft('forge.region_edit.stage_fitting', 'Fitting it into your model'),
	})[id]?.() || '';
const stoppedWhile = (id) =>
	({
		reference: () => ft('forge.region_edit.stopped_reference', 'The edit stopped while drawing the new part.'),
		generating: () => ft('forge.region_edit.stopped_generating', 'The edit stopped while building the part in 3D.'),
		fitting: () => ft('forge.region_edit.stopped_fitting', 'The edit stopped while fitting it into your model.'),
	})[id]?.() || ft('forge.region_edit.stopped', 'The edit stopped.');
const stageState = (state) =>
	({
		done: () => ft('forge.region_edit.state_done', 'done'),
		active: () => ft('forge.region_edit.state_active', 'in progress'),
		failed: () => ft('forge.region_edit.state_failed', 'failed'),
	})[state]?.() || ft('forge.region_edit.state_pending', 'not started');

// One decimal, so a small pick reads "0.4%" rather than "0%".
function sharePercent(fraction) {
	try {
		return new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1 }).format(Math.max(0.001, fraction));
	} catch {
		return `${Math.max(0.1, Math.round(fraction * 1000) / 10)}%`;
	}
}

if (actions && resultBar && viewer) {
	injectStyles();
	const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

	const CLIENT_ID = (() => {
		try {
			return localStorage.getItem('forge:cid') || null;
		} catch {
			return null;
		}
	})();

	// ── toolbar button ──────────────────────────────────────────────────────
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.classList.add('btn', 'btn--ghost');
	btn.id = 'forge-region-btn';
	btn.setAttribute('aria-expanded', 'false');
	btn.setAttribute('aria-controls', 'region-panel');
	btn.title = ft(
		'forge.region_edit.button_title',
		'Select one part of this model and rebuild only that part ("make the handle a curved wooden grip")',
	);
	btn.innerHTML = `
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" stroke-dasharray="2 2" />
		</svg>
		${escapeHtml(ft('forge.region_edit.button', 'Edit a part'))}`;
	const iterateBtn = document.getElementById('forge-iterate-btn');
	if (iterateBtn && iterateBtn.parentNode === actions) iterateBtn.after(btn);
	else actions.appendChild(btn);

	// ── panel ───────────────────────────────────────────────────────────────
	const panel = document.createElement('section');
	panel.classList.add('regionp', 'is-hidden');
	panel.id = 'region-panel';
	panel.setAttribute('aria-labelledby', 'region-title');
	panel.innerHTML = `
		<div class="regionp-head">
			<div>
				<h3 id="region-title">${escapeHtml(ft('forge.region_edit.title', 'Edit a part'))}</h3>
				<p class="regionp-sub">${escapeHtml(ft('forge.region_edit.intro', 'Select the part to rebuild and say what it should become. Only that part changes; the rest of the model stays exactly as it is, and the result is a new version.'))}</p>
			</div>
			<button type="button" class="regionp-link" data-act="close">${escapeHtml(ft('forge.region_edit.close', 'Close'))}</button>
		</div>
		<div class="regionp-body">
			<div class="regionp-stage">
				<canvas class="regionp-canvas" tabindex="0" aria-label="${escapeHtml(ft('forge.region_edit.canvas_label', 'The model. Brush over the part to rebuild, or pick a part. Arrow keys move the view.'))}"></canvas>
				<div class="regionp-overlay" data-state="loading" aria-live="polite">
					<div class="regionp-skeleton" aria-hidden="true"></div>
					<p class="regionp-overlay-text"></p>
					<button type="button" class="btn btn--ghost regionp-retry-load is-hidden">${escapeHtml(ft('forge.region_edit.retry_load', 'Try loading again'))}</button>
				</div>
				<div class="regionp-compare is-hidden" role="group" aria-label="${escapeHtml(ft('forge.region_edit.compare_label', 'Before and after'))}">
					<button type="button" data-view="before" aria-pressed="false">${escapeHtml(ft('forge.region_edit.before', 'Before'))}</button>
					<button type="button" data-view="after" aria-pressed="true">${escapeHtml(ft('forge.region_edit.after', 'After'))}</button>
				</div>
			</div>
			<div class="regionp-side">
				<div class="regionp-select">
					<div class="regionp-modes" role="group" aria-label="${escapeHtml(ft('forge.region_edit.tool_label', 'Selection tool'))}">
						<button type="button" data-mode="brush" aria-pressed="true" title="${escapeHtml(ft('forge.region_edit.brush_title', 'Drag over the model to select (B). Hold Shift to erase.'))}">${escapeHtml(ft('forge.region_edit.brush', 'Brush'))}</button>
						<button type="button" data-mode="part" aria-pressed="false" title="${escapeHtml(ft('forge.region_edit.pick_title', 'Click a part to select all of it (P)'))}">${escapeHtml(ft('forge.region_edit.pick', 'Pick part'))}</button>
						<button type="button" data-mode="orbit" aria-pressed="false" title="${escapeHtml(ft('forge.region_edit.turn_title', 'Drag to turn the model (T)'))}">${escapeHtml(ft('forge.region_edit.turn', 'Turn'))}</button>
					</div>
					<label class="regionp-size">
						<span>${escapeHtml(ft('forge.region_edit.brush_size', 'Brush size'))}</span>
						<input type="range" min="1" max="30" value="${BRUSH_DEFAULT}" aria-describedby="region-size-note" />
					</label>
					<p class="regionp-note" id="region-size-note">${escapeHtml(ft('forge.region_edit.size_note', 'Right-drag turns the model while brushing; the wheel zooms.'))}</p>
					<p class="regionp-note regionp-touch-note">${escapeHtml(ft('forge.region_edit.touch_note', 'On a touch screen, tap a part to pick it. Brushing needs a mouse, pen or trackpad.'))}</p>
					<div class="regionp-sel-actions">
						<button type="button" class="regionp-link" data-act="grow">${escapeHtml(ft('forge.region_edit.grow', 'Grow'))}</button>
						<button type="button" class="regionp-link" data-act="shrink">${escapeHtml(ft('forge.region_edit.shrink', 'Shrink'))}</button>
						<button type="button" class="regionp-link" data-act="clear">${escapeHtml(ft('forge.region_edit.clear', 'Clear'))}</button>
					</div>
					<p class="regionp-count" role="status" aria-live="polite"></p>
					<div class="regionp-parts">
						<span class="regionp-label" id="region-parts-label">${escapeHtml(ft('forge.region_edit.whole_parts', 'Whole parts'))}</span>
						<div class="regionp-part-list" role="group" aria-labelledby="region-parts-label"></div>
					</div>
					<form class="regionp-form">
						<label class="regionp-label" for="region-instruction">${escapeHtml(ft('forge.region_edit.instruction_label', 'What should it become?'))}</label>
						<input id="region-instruction" type="text" maxlength="500" autocomplete="off" placeholder="${escapeHtml(ft('forge.region_edit.instruction_placeholder', 'e.g. "a curved wooden handle"'))}" />
						<button type="submit" class="btn btn--primary regionp-go" disabled>${escapeHtml(ft('forge.region_edit.go', 'Rebuild this part'))}</button>
						<p class="regionp-drawer regionp-note"></p>
					</form>
					<p class="regionp-error" role="alert"></p>
				</div>
				<div class="regionp-work is-hidden" aria-live="polite">
					<p class="regionp-work-title"><strong>${escapeHtml(ft('forge.region_edit.working_title', 'Rebuilding the part'))}</strong> <span class="regionp-elapsed"></span></p>
					<ol class="regionp-stages"></ol>
					<p class="regionp-note regionp-work-note"></p>
					<div class="regionp-refs"></div>
				</div>
				<div class="regionp-done is-hidden">
					<p class="regionp-done-title"><strong></strong></p>
					<p class="regionp-note">${escapeHtml(ft('forge.region_edit.done_note', 'It is in your version strip under Iterate. The model you had is still there: Undo goes back to it.'))}</p>
					<div class="regionp-done-actions">
						<button type="button" class="btn btn--primary" data-act="show">${escapeHtml(ft('forge.region_edit.show', 'Show it in the viewer'))}</button>
						<button type="button" class="btn btn--ghost" data-act="undo">${escapeHtml(ft('forge.region_edit.undo', 'Undo'))}</button>
						<button type="button" class="btn btn--ghost" data-act="again">${escapeHtml(ft('forge.region_edit.again', 'Edit another part'))}</button>
						<a class="btn btn--ghost regionp-download" download>${escapeHtml(ft('forge.region_edit.download', 'Download GLB'))}</a>
					</div>
				</div>
				<div class="regionp-fail is-hidden" role="alert">
					<p class="regionp-fail-title"><strong></strong></p>
					<p class="regionp-fail-message"></p>
					<p class="regionp-note regionp-fail-hint"></p>
					<div class="regionp-done-actions">
						<button type="button" class="btn btn--primary" data-act="retry">${escapeHtml(ft('forge.region_edit.retry', 'Try again'))}</button>
						<button type="button" class="btn btn--ghost" data-act="reselect">${escapeHtml(ft('forge.region_edit.reselect', 'Change the selection'))}</button>
					</div>
				</div>
			</div>
		</div>
	`;
	(document.getElementById('iterate-panel') || resultBar).after(panel);

	const q = (sel) => panel.querySelector(sel);
	const canvas = q('.regionp-canvas');
	const overlay = q('.regionp-overlay');
	const overlayText = q('.regionp-overlay-text');
	const retryLoadBtn = q('.regionp-retry-load');
	const compareGroup = q('.regionp-compare');
	const selectBox = q('.regionp-select');
	const workBox = q('.regionp-work');
	const doneBox = q('.regionp-done');
	const failBox = q('.regionp-fail');
	const modeBtns = [...panel.querySelectorAll('[data-mode]')];
	const sizeInput = q('.regionp-size input');
	const countLine = q('.regionp-count');
	const partList = q('.regionp-part-list');
	const form = q('.regionp-form');
	const input = q('#region-instruction');
	const goBtn = q('.regionp-go');
	const drawerNote = q('.regionp-drawer');
	const errorLine = q('.regionp-error');
	const stagesList = q('.regionp-stages');
	const elapsedLine = q('.regionp-elapsed');
	const workNote = q('.regionp-work-note');
	const refsBox = q('.regionp-refs');
	const downloadLink = q('.regionp-download');

	if (coarse) {
		panel.classList.add('is-touch');
		modeBtns.find((b) => b.dataset.mode === 'brush').hidden = true;
		q('.regionp-size').hidden = true;
		q('#region-size-note').hidden = true;
	}

	// ── state ─────────────────────────────────────────────────────────────
	let history = { lineage: null, activeIndex: -1, originalPrompt: '' };
	let sourceUrl = '';
	let mode = coarse ? 'part' : 'brush';
	let stage = null; // the three.js editor, built on first open
	let selection = createSelection();
	let parts = [];
	let job = null; // { id, timer, clock, request }
	let lastResult = null;

	document.addEventListener('forge:lineage-changed', (e) => {
		const d = e.detail || {};
		history = { lineage: Array.isArray(d.lineage) ? d.lineage : null, activeIndex: d.activeIndex ?? -1, originalPrompt: d.originalPrompt || '' };
	});

	function currentModelUrl() {
		const v = history.lineage?.[history.activeIndex];
		return v?.glbUrl || viewer.getAttribute('src') || '';
	}

	function show(box) {
		for (const b of [selectBox, workBox, doneBox, failBox]) b.classList.toggle('is-hidden', b !== box);
	}

	function setOverlay(state, text) {
		overlay.dataset.state = state;
		overlay.hidden = state === 'none';
		overlayText.textContent = text || '';
		retryLoadBtn.classList.toggle('is-hidden', state !== 'error');
	}

	// ── selection feedback ──────────────────────────────────────────────────
	function renderCount() {
		const n = selection.size;
		const total = stage?.index?.total || 0;
		if (!n) {
			countLine.textContent = nothingSelected(coarse);
			countLine.dataset.kind = 'empty';
		} else if (total && n >= total) {
			countLine.textContent = ft(
				'forge.region_edit.whole_model',
				'That is the whole model. Select one part to rebuild, or generate a new model instead.',
			);
			countLine.dataset.kind = 'warn';
		} else {
			countLine.textContent = fplural(
				'forge.region_edit.selected',
				n,
				'{{count}} face selected ({{share}} of the model).',
				'{{count}} faces selected ({{share}} of the model).',
				{ share: sharePercent(total ? n / total : 0) },
			);
			countLine.dataset.kind = 'ok';
		}
		goBtn.disabled = !n || (total && n >= total) || !input.value.trim() || input.value.trim().length < 3;
		for (const b of partList.querySelectorAll('button')) {
			const part = parts[Number(b.dataset.part)];
			const all = part && [...part.faces].every((g) => selection.has(g));
			b.setAttribute('aria-pressed', String(Boolean(all)));
		}
		stage?.drawSelection();
	}

	function renderParts() {
		partList.innerHTML = '';
		if (!parts.length) {
			const note = coarse
				? ft(
						'forge.region_edit.one_piece_touch',
						'This model is one piece, so there are no separate parts to pick. Tap to pick the area under your finger, then Grow or Shrink it.',
					)
				: ft('forge.region_edit.one_piece', 'This model is one piece, so there are no separate parts to pick. Brush over the area instead.');
			partList.innerHTML = `<p class="regionp-note">${escapeHtml(note)}</p>`;
			return;
		}
		partList.innerHTML = parts
			.map((p, i) => `<button type="button" class="regionp-part" data-part="${i}" aria-pressed="false">${escapeHtml(p.label)} <span>${formatNumber(p.faces.size)}</span></button>`)
			.join('');
	}

	partList.addEventListener('click', (e) => {
		const b = e.target.closest('button[data-part]');
		if (!b) return;
		togglePart(parts[Number(b.dataset.part)].faces);
	});

	function togglePart(faces) {
		const all = [...faces].every((g) => selection.has(g));
		for (const g of faces) (all ? selection.delete(g) : selection.add(g));
		errorLine.textContent = '';
		renderCount();
	}

	function setMode(next) {
		mode = next;
		for (const b of modeBtns) b.setAttribute('aria-pressed', String(b.dataset.mode === next));
		stage?.setMode(next);
	}

	modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
	sizeInput.addEventListener('input', () => stage?.setBrushSize(Number(sizeInput.value) / 100));
	input.addEventListener('input', () => renderCount());

	panel.addEventListener('click', (e) => {
		const act = e.target.closest('[data-act]')?.dataset.act;
		if (!act) return;
		if (act === 'close') return closePanel();
		if (act === 'grow' && stage) grow(stage.index, selection);
		if (act === 'shrink' && stage) shrink(stage.index, selection);
		if (act === 'clear') selection.clear();
		if (['grow', 'shrink', 'clear'].includes(act)) return renderCount();
		if (act === 'retry' && job?.request) return submit(job.request);
		if (act === 'reselect') {
			show(selectBox);
			return renderCount();
		}
		if (act === 'show') {
			closePanel();
			viewer.scrollIntoView({ behavior: 'smooth', block: 'center' });
			return;
		}
		if (act === 'undo' && lastResult) {
			const parentIndex = lastResult.lineage[lastResult.active_index]?.parentIndex ?? 0;
			adopt(lastResult.lineage, parentIndex);
			doneBox.querySelector('.regionp-done-title strong').textContent = ft(
				'forge.region_edit.undone',
				'Back to the version you had. The edited one stays in the strip.',
			);
			return;
		}
		if (act === 'again' && lastResult) {
			lastResult = null;
			startEditing(currentModelUrl());
		}
	});

	panel.addEventListener('keydown', (e) => {
		if (e.target === input || e.altKey || e.ctrlKey || e.metaKey) return;
		const key = e.key.toLowerCase();
		if (key === 'b' && !coarse) setMode('brush');
		else if (key === 'p') setMode('part');
		else if (key === 't') setMode('orbit');
		else if (key === 'escape') closePanel();
		else return;
		e.preventDefault();
	});

	retryLoadBtn.addEventListener('click', () => startEditing(sourceUrl));

	// ── the editor ──────────────────────────────────────────────────────────

	async function startEditing(url) {
		show(selectBox);
		errorLine.textContent = '';
		selection = createSelection();
		parts = [];
		compareGroup.classList.add('is-hidden');
		renderParts();
		if (!url || url.startsWith('blob:')) {
			setOverlay('error', localOnlyNote());
			retryLoadBtn.classList.add('is-hidden');
			return;
		}
		sourceUrl = url;
		setOverlay('loading', ft('forge.region_edit.loading', 'Loading the model into the editor'));
		try {
			if (!stage) stage = await createEditorStage(canvas, { onPaint: renderCount, onPick: pickAt, getSelection: () => selection });
			await stage.load(url);
			parts = partsOf(stage.index);
			renderParts();
			stage.setMode(mode);
			stage.setBrushSize(Number(sizeInput.value) / 100);
			setOverlay('none');
			renderCount();
		} catch (err) {
			if (err?.name === 'WebGLUnavailableError') {
				setOverlay(
					'error',
					ft('forge.region_edit.no_webgl', 'This browser cannot show 3D here (WebGL is off), so parts cannot be selected. Try another browser.'),
				);
				retryLoadBtn.classList.add('is-hidden');
				return;
			}
			setOverlay('error', ft('forge.region_edit.load_failed', 'The model could not be loaded into the editor: {{reason}}', { reason: err?.message || String(err) }));
		}
	}

	// A click in "Pick part" mode, or a tap: the named part or the connected
	// piece under the pointer.
	function pickAt(pieceIndex, face) {
		const g = globalFace(stage.index, pieceIndex, face);
		const part = partOfFace(parts, g);
		const faces = part ? part.faces : connectedFaces(stage.index, g);
		if (faces.size >= stage.index.total) {
			errorLine.textContent = coarse
				? ft(
						'forge.region_edit.pick_whole_touch',
						'This model is one piece, so a tap picks all of it. Use Grow and Shrink on a smaller pick, or brush on a computer.',
					)
				: ft(
						'forge.region_edit.pick_whole',
						'This model is one piece, so a click picks all of it. Use the brush to select just the area to rebuild.',
					);
			return;
		}
		togglePart(faces);
	}

	// ── submit and follow the job ───────────────────────────────────────────

	form.addEventListener('submit', (e) => {
		e.preventDefault();
		const instruction = input.value.trim();
		if (instruction.length < 3) {
			errorLine.textContent = ft(
				'forge.region_edit.describe_first',
				'Describe the change in a few words first, for example "a curved wooden handle".',
			);
			input.focus();
			return;
		}
		if (!selection.size) {
			errorLine.textContent = nothingSelected(coarse);
			return;
		}
		const parentIndex = history.lineage?.[history.activeIndex]?.glbUrl === sourceUrl ? history.activeIndex : undefined;
		submit({
			glb_url: sourceUrl,
			instruction,
			face_ids: toWire(stage.index, selection),
			...(parentIndex !== undefined ? { parent_lineage: history.lineage, parent_index: parentIndex } : {}),
			parent_prompt: history.lineage?.[parentIndex ?? -1]?.prompt || history.originalPrompt || document.getElementById('result-label')?.textContent?.trim() || undefined,
		});
	});

	function headers(extra = {}) {
		return { accept: 'application/json', ...(CLIENT_ID ? { 'x-forge-client': CLIENT_ID } : {}), ...extra };
	}

	async function submit(request) {
		stopFollowing();
		errorLine.textContent = '';
		goBtn.disabled = true;
		const key = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
		let res;
		let data = {};
		try {
			res = await fetch(ENDPOINT, {
				method: 'POST',
				credentials: 'same-origin',
				headers: headers({ 'content-type': 'application/json', 'idempotency-key': key }),
				body: JSON.stringify(request),
			});
			data = await res.json().catch(() => ({}));
		} catch {
			goBtn.disabled = false;
			errorLine.textContent = ft(
				'forge.region_edit.offline',
				'The request did not reach three.ws. Check your connection and press Rebuild again; nothing was changed.',
			);
			return;
		}
		goBtn.disabled = false;
		if (res.status === 202 && data.job_id) {
			job = { id: data.job_id, request, timer: null, clock: null, started: Date.now() };
			renderWork(data);
			show(workBox);
			follow(data.poll_after || 2);
			return;
		}
		if (res.status === 401) {
			errorLine.textContent = ft('forge.region_edit.sign_in', 'Sign in to edit a part, then press Rebuild again.') + ' ';
			const link = document.createElement('a');
			link.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
			link.textContent = ft('forge.region_edit.sign_in_link', 'Sign in');
			errorLine.append(link);
			return;
		}
		if (res.status === 404 && !data.error) {
			errorLine.textContent = notAvailable();
			return;
		}
		if (res.status === 429) {
			const wait = Number(data.retry_after) || Number(res.headers.get('retry-after')) || 60;
			errorLine.textContent = ft('forge.region_edit.rate_limited', 'You have reached the hourly limit for editing tools. Try again in about {{minutes}} min.', {
				minutes: formatNumber(Math.ceil(wait / 60)),
			});
			return;
		}
		errorLine.textContent = data.message || ft('forge.region_edit.start_failed', 'The edit could not start ({{status}}). Nothing was changed.', { status: res.status });
	}

	function follow(seconds) {
		job.timer = setTimeout(pollOnce, Math.max(1, seconds) * 1000);
		if (!job.clock) {
			const tick = () => {
				const s = Math.round((Date.now() - job.started) / 1000);
				elapsedLine.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
			};
			tick();
			job.clock = setInterval(tick, 1000);
		}
	}

	function stopFollowing() {
		if (!job) return;
		clearTimeout(job.timer);
		clearInterval(job.clock);
		job.timer = null;
		job.clock = null;
	}

	async function pollOnce() {
		if (!job) return;
		const id = job.id;
		let view;
		try {
			const res = await fetch(`${ENDPOINT}?job=${encodeURIComponent(id)}`, { credentials: 'same-origin', headers: headers() });
			view = await res.json().catch(() => ({}));
			if (!res.ok) {
				if (res.status >= 500 || res.status === 429) {
					workNote.textContent = ft('forge.region_edit.check_retry', 'three.ws did not answer that check; trying again.');
					return follow(5);
				}
				return fail({
					code: view.error,
					message: view.message || ft('forge.region_edit.job_unreadable', 'The job could not be read ({{status}}).', { status: res.status }),
					hint: ft('forge.region_edit.start_again', 'Start the edit again.'),
				});
			}
		} catch {
			workNote.textContent = ft('forge.region_edit.connection_blip', 'Lost the connection for a moment; still checking.');
			return follow(5);
		}
		if (!job || job.id !== id) return;
		if (view.status === 'done') return finish(view);
		if (view.status === 'failed') return fail(view.error);
		renderWork(view);
		follow(view.poll_after || 3);
	}

	function renderWork(view) {
		stagesList.innerHTML = (view.stages || [])
			.map(
				(s) =>
					`<li data-state="${escapeHtml(s.state)}"><span class="regionp-dot" aria-hidden="true"></span>${escapeHtml(stageWords(s.id) || s.label)}<span class="sr-only">: ${escapeHtml(stageState(s.state))}</span></li>`,
			)
			.join('');
		const bits = [];
		if (view.region?.faces) {
			bits.push(fplural('forge.region_edit.faces_in_edit', view.region.faces, '{{count}} face selected', '{{count}} faces selected'));
		}
		if (view.forge?.status && view.stage === 'generating') {
			bits.push(
				Number.isFinite(view.forge.progress)
					? ft('forge.region_edit.engine_progress', '3D engine {{status}}, {{percent}}%', { status: view.forge.status, percent: formatNumber(view.forge.progress) })
					: ft('forge.region_edit.engine_status', '3D engine: {{status}}', { status: view.forge.status }),
			);
		}
		if (view.retry_after) bits.push(ft('forge.region_edit.engine_wait', 'the generator asked to wait {{seconds}} s', { seconds: formatNumber(view.retry_after) }));
		workNote.textContent = [bits.join(', '), ...(view.notes || [])].filter(Boolean).join('. ');
		const refs = [
			...(view.crops || []).map((u, i) => [u, ft('forge.region_edit.crop_alt', 'Your selection, view {{n}}', { n: formatNumber(i + 1) })]),
			...(view.reference_url ? [[view.reference_url, ft('forge.region_edit.reference_alt', 'The new part, drawn')]] : []),
		];
		refsBox.innerHTML = refs.map(([u, alt]) => `<figure><img src="${escapeHtml(u)}" alt="${escapeHtml(alt)}" loading="lazy" /><figcaption>${escapeHtml(alt)}</figcaption></figure>`).join('');
	}

	async function finish(view) {
		stopFollowing();
		const r = view.result;
		lastResult = r;
		job = null;
		doneBox.querySelector('.regionp-done-title strong').textContent = fplural(
			'forge.region_edit.done_title',
			view.region.faces,
			'Part rebuilt: {{count}} face replaced, the rest kept exactly.',
			'Part rebuilt: {{count}} faces replaced, the rest kept exactly.',
		);
		downloadLink.href = r.glb_url;
		show(doneBox);
		adopt(r.lineage, r.active_index);
		try {
			await stage.showAfter(r.glb_url);
			compareGroup.classList.remove('is-hidden');
			setCompare('after');
		} catch {
			compareGroup.classList.add('is-hidden');
		}
	}

	function fail(error = {}) {
		stopFollowing();
		failBox.querySelector('.regionp-fail-title strong').textContent = stoppedWhile(error.stage);
		failBox.querySelector('.regionp-fail-message').textContent = ft('forge.region_edit.fail_message', '{{reason}} Your model is unchanged.', {
			reason: error.message || ft('forge.region_edit.fail_unknown', 'Something went wrong.'),
		});
		failBox.querySelector('.regionp-fail-hint').textContent = error.hint || '';
		failBox.querySelector('[data-act="retry"]').hidden = !job?.request || error.code === 'refused';
		show(failBox);
	}

	// Hand the version to the Iterate strip; without it, show it directly.
	function adopt(lineage, activeIndex) {
		let taken = false;
		const probe = () => {
			taken = true;
		};
		document.addEventListener('forge:lineage-changed', probe, { once: true });
		document.dispatchEvent(new CustomEvent('forge:version-adopt', { detail: { lineage, activeIndex } }));
		document.removeEventListener('forge:lineage-changed', probe);
		if (!taken) viewer.setAttribute('src', lineage[activeIndex].glbUrl);
		history = { ...history, lineage, activeIndex };
	}

	function setCompare(which) {
		for (const b of compareGroup.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === which));
		stage?.showVersion(which);
	}
	compareGroup.addEventListener('click', (e) => {
		const b = e.target.closest('button[data-view]');
		if (b) setCompare(b.dataset.view);
	});

	// ── open / close ────────────────────────────────────────────────────────

	function openPanel() {
		panel.classList.remove('is-hidden');
		btn.setAttribute('aria-expanded', 'true');
		document.dispatchEvent(new CustomEvent('forge:lineage-request'));
		fetch(`${ENDPOINT}?health=1`, { headers: headers() })
			.then((r) => (r.ok ? r.json() : null))
			.then((h) => {
				drawerNote.textContent = !h?.available
					? notAvailable()
					: h.drawer === 'grok-byok'
						? ft(
								'forge.region_edit.drawer_grok_byok',
								'The new part is drawn by Grok on your own xAI key, from views of your selection, then built in 3D. Usually 2 to 4 minutes.',
							)
						: h.drawer === 'grok'
							? ft('forge.region_edit.drawer_grok', 'The new part is drawn by Grok from views of your selection, then built in 3D. Usually 2 to 4 minutes.')
							: ft('forge.region_edit.drawer_words', 'The new part is drawn from your words, then built in 3D. Usually 2 to 4 minutes.');
			})
			.catch(() => {});
		// A job in progress, or a finished edit still on screen, is shown as it
		// is; otherwise the editor loads whichever version the viewer shows now.
		const url = currentModelUrl();
		const showingResult = lastResult && (url === lastResult.glb_url || url === sourceUrl);
		if (!job && !showingResult && (url !== sourceUrl || !stage)) startEditing(url);
		requestAnimationFrame(() => (modeBtns.find((b) => !b.hidden) || canvas).focus({ preventScroll: true }));
		stage?.resume();
	}

	function closePanel() {
		panel.classList.add('is-hidden');
		btn.setAttribute('aria-expanded', 'false');
		stage?.pause();
		btn.focus({ preventScroll: true });
	}

	btn.addEventListener('click', () => (panel.classList.contains('is-hidden') ? openPanel() : closePanel()));

	// A new model on the page (a fresh generation, a gallery open) starts over.
	document.addEventListener('forge:model-ready', (e) => {
		const url = e.detail?.glbUrl;
		if (!url || url === sourceUrl || history.lineage?.some((v) => v.glbUrl === url)) return;
		stopFollowing();
		job = null;
		lastResult = null;
		sourceUrl = '';
		if (!panel.classList.contains('is-hidden')) startEditing(url);
	});
}

// ── three.js editor stage ───────────────────────────────────────────────────

const SELECTION_COLOR = '#38bdf8';

async function createEditorStage(canvas, { onPaint, onPick, getSelection }) {
	const [THREE, { GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }, { OrbitControls }, bvh, webgl, look] = await Promise.all([
		import('three'),
		import('three/addons/loaders/GLTFLoader.js'),
		import('three/addons/loaders/DRACOLoader.js'),
		import('three/addons/libs/meshopt_decoder.module.js'),
		import('three/addons/controls/OrbitControls.js'),
		import('three-mesh-bvh'),
		import('./webgl-support.js'),
		import('./render/index.js'),
	]);
	const { STAGE, EXPOSURE, LENS, ORBIT, applyStudioLook, createRenderLoop } = look;

	const renderer = webgl.createRenderer({ canvas, antialias: true });
	const scene = new THREE.Scene();
	scene.background = new THREE.Color(STAGE.lift);
	applyStudioLook(renderer, scene, { exposure: EXPOSURE.neutral });
	const camera = new THREE.PerspectiveCamera(LENS.portrait, 1, 0.01, 1000);
	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = true;
	controls.dampingFactor = ORBIT.dampingFactor;
	controls.listenToKeyEvents(canvas);

	// The site accent is near white in the dark theme, which reads as a smear on
	// a textured model; a saturated sky blue stands out on almost every texture
	// a generator produces.
	const accent = new THREE.Color(SELECTION_COLOR);
	const highlight = new THREE.MeshBasicMaterial({
		color: accent,
		transparent: true,
		opacity: 0.55,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -2,
		polygonOffsetUnits: -2,
		side: THREE.DoubleSide,
	});
	const ring = new THREE.Mesh(
		new THREE.RingGeometry(0.92, 1, 48),
		new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide }),
	);
	ring.renderOrder = 10;
	ring.visible = false;
	scene.add(ring);

	const loader = new GLTFLoader();
	const draco = new DRACOLoader();
	draco.setDecoderPath('/three/draco/gltf/');
	loader.setDRACOLoader(draco);
	loader.setMeshoptDecoder(MeshoptDecoder);

	let root = null;
	let afterRoot = null;
	let meshes = [];
	let overlays = [];
	let index = null;
	let mode = 'brush';
	let brushFrac = 0.06;
	let painting = null;
	let down = null;
	let drawQueued = false;
	// The scene only changes on input, so a frame is drawn only after something
	// moved: the camera (including damping), the selection, the brush cursor,
	// the canvas size or the model.
	let dirty = true;
	const invalidate = () => {
		dirty = true;
	};
	controls.addEventListener('change', invalidate);

	const resize = () => {
		const w = canvas.clientWidth || 1;
		const h = canvas.clientHeight || 1;
		renderer.setSize(w, h, false);
		camera.aspect = w / h;
		camera.updateProjectionMatrix();
		invalidate();
	};
	const ro = new ResizeObserver(resize);
	ro.observe(canvas);

	const loop = createRenderLoop({
		renderer,
		frame: () => {
			controls.update();
			if (!dirty) return;
			dirty = false;
			renderer.render(scene, camera);
		},
		onPixelRatioChange: invalidate,
		onContextRestored: invalidate,
	});
	loop.start();

	function disposeRoot(obj) {
		obj?.traverse((o) => {
			if (o.geometry) {
				o.geometry.disposeBoundsTree?.();
				o.geometry.dispose();
			}
		});
		if (obj) scene.remove(obj);
	}

	function frame(obj) {
		const box = new THREE.Box3().setFromObject(obj);
		const size = box.getSize(new THREE.Vector3());
		const center = box.getCenter(new THREE.Vector3());
		const radius = Math.max(size.length() / 2, 1e-3);
		// The bounding sphere is loose around most models, so frame a little
		// inside it; the model then fills the canvas the way the viewer shows it.
		const dist = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 0.85;
		camera.near = dist / 100;
		camera.far = dist * 100;
		camera.position.copy(center).add(new THREE.Vector3(0.35, 0.25, 1).normalize().multiplyScalar(dist));
		camera.updateProjectionMatrix();
		controls.target.copy(center);
		controls.update();
		invalidate();
	}

	async function load(url) {
		const gltf = await loader.loadAsync(url);
		disposeRoot(root);
		disposeRoot(afterRoot);
		afterRoot = null;
		root = gltf.scene;
		scene.add(root);
		root.updateMatrixWorld(true);
		const assoc = gltf.parser.associations;
		const json = gltf.parser.json;
		meshes = [];
		overlays = [];
		const pieces = [];
		const found = [];
		root.traverse((o) => {
			if (o.isMesh) found.push(o);
		});
		found.forEach((o) => {
			const a = assoc.get(o) || {};
			const node = a.nodes ?? assoc.get(o.parent)?.nodes;
			const prim = a.primitives ?? 0;
			const meshDef = json.meshes?.[a.meshes ?? assoc.get(o.parent)?.meshes];
			const primMode = meshDef?.primitives?.[prim]?.mode;
			if (node === undefined || (primMode !== undefined && primMode !== 4)) return;
			const geo = o.geometry;
			const pos = geo.getAttribute('position');
			const world = new Float32Array(pos.count * 3);
			const v = new THREE.Vector3();
			for (let i = 0; i < pos.count; i++) {
				v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
				world[i * 3] = v.x;
				world[i * 3 + 1] = v.y;
				world[i * 3 + 2] = v.z;
			}
			geo.boundsTree = new bvh.MeshBVH(geo, { indirect: true });
			o.raycast = bvh.acceleratedRaycast;
			const overlayGeo = new THREE.BufferGeometry();
			overlayGeo.setAttribute('position', pos);
			const overlay = new THREE.Mesh(overlayGeo, highlight);
			overlay.renderOrder = 5;
			overlay.raycast = () => {};
			o.add(overlay);
			o.userData.pieceIndex = pieces.length;
			meshes.push(o);
			overlays.push({ mesh: overlay, indexed: Boolean(geo.index), source: geo.index?.array || null });
			pieces.push({ node, primitive: prim, name: json.nodes?.[node]?.name || '', positions: world, index: geo.index ? geo.index.array : null });
		});
		if (!pieces.length) throw new Error(ft('forge.region_edit.no_triangles', 'it has no triangle meshes to select'));
		index = buildRegionIndex(pieces);
		frame(root);
		ring.scale.setScalar(brushFrac * index.diag);
	}

	function drawSelection() {
		if (drawQueued || !index) return;
		drawQueued = true;
		requestAnimationFrame(() => {
			drawQueued = false;
			const lists = selectedByPiece(index, getSelection());
			lists.forEach((faces, pi) => {
				const { mesh, source } = overlays[pi];
				const arr = new Uint32Array(faces.length * 3);
				faces.forEach((f, i) => {
					for (let c = 0; c < 3; c++) arr[i * 3 + c] = source ? source[f * 3 + c] : f * 3 + c;
				});
				mesh.geometry.setIndex(new THREE.BufferAttribute(arr, 1));
				mesh.visible = faces.length > 0;
			});
			invalidate();
		});
	}

	// ── pointer ───────────────────────────────────────────────────────────
	const raycaster = new THREE.Raycaster();
	raycaster.firstHitOnly = true;
	const ndc = new THREE.Vector2();
	function hitAt(e) {
		const r = canvas.getBoundingClientRect();
		ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
		raycaster.setFromCamera(ndc, camera);
		return raycaster.intersectObjects(meshes, false)[0] || null;
	}

	function placeRing(hit) {
		invalidate();
		if (!hit || mode !== 'brush') {
			ring.visible = false;
			return;
		}
		ring.visible = true;
		ring.position.copy(hit.point);
		const n = hit.face?.normal?.clone().transformDirection(hit.object.matrixWorld) || new THREE.Vector3(0, 0, 1);
		ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
	}

	function paint(e) {
		const hit = hitAt(e);
		placeRing(hit);
		if (!hit) return;
		const changed = brushAt(index, getSelection(), hit.point.toArray(), brushFrac * index.diag, { erase: painting.erase });
		if (changed) onPaint();
	}

	canvas.addEventListener('pointerdown', (e) => {
		if (!index || e.button !== 0) return;
		down = { x: e.clientX, y: e.clientY };
		if (mode === 'brush' && e.pointerType !== 'touch') {
			painting = { erase: e.shiftKey || e.altKey };
			canvas.setPointerCapture(e.pointerId);
			paint(e);
		}
	});
	canvas.addEventListener('pointermove', (e) => {
		if (!index) return;
		if (painting) return paint(e);
		if (mode === 'brush' && e.pointerType !== 'touch') placeRing(hitAt(e));
	});
	const endPaint = (e) => {
		if (painting) {
			painting = null;
			if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
			return;
		}
		if (!down || !index || mode === 'orbit') return;
		const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
		down = null;
		if (moved > 6) return;
		const hit = hitAt(e);
		if (hit) onPick(hit.object.userData.pieceIndex, hit.faceIndex);
	};
	canvas.addEventListener('pointerup', endPaint);
	canvas.addEventListener('pointercancel', () => {
		painting = null;
		down = null;
	});
	canvas.addEventListener('pointerleave', () => {
		if (!painting) ring.visible = false;
		invalidate();
	});

	function setMode(next) {
		mode = next;
		ring.visible = false;
		controls.mouseButtons = {
			LEFT: next === 'brush' ? null : THREE.MOUSE.ROTATE,
			MIDDLE: THREE.MOUSE.DOLLY,
			RIGHT: next === 'brush' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
		};
		canvas.dataset.mode = next;
		invalidate();
	}

	return {
		get index() {
			return index;
		},
		load,
		drawSelection,
		setMode,
		setBrushSize(frac) {
			brushFrac = frac;
			if (index) ring.scale.setScalar(brushFrac * index.diag);
			invalidate();
		},
		async showAfter(url) {
			const gltf = await loader.loadAsync(url);
			disposeRoot(afterRoot);
			afterRoot = gltf.scene;
			scene.add(afterRoot);
			invalidate();
		},
		showVersion(which) {
			if (root) root.visible = which !== 'after' || !afterRoot;
			if (afterRoot) afterRoot.visible = which === 'after';
			ring.visible = false;
			invalidate();
		},
		pause: () => loop.stop(),
		resume: () => {
			invalidate();
			loop.start();
		},
	};
}

function injectStyles() {
	if (document.getElementById('forge-region-styles')) return;
	const style = document.createElement('style');
	style.id = 'forge-region-styles';
	style.textContent = `
		.regionp {
			margin: 0 var(--space-md, 1rem) var(--space-md, 1rem);
			padding: 0.9rem 1rem;
			border: 1px solid var(--stroke);
			border-radius: var(--radius-sm, 8px);
			background: var(--surface, rgba(255,255,255,0.03));
		}
		.regionp.is-hidden, .regionp .is-hidden { display: none; }
		.regionp-head { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; }
		.regionp-head h3 { margin: 0 0 0.15rem; font-size: var(--text-md, 1rem); }
		.regionp-sub { margin: 0 0 0.7rem; font-size: var(--text-sm, 0.85rem); color: var(--ink-dim); max-width: 60ch; }
		.regionp-body { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(240px, 1fr); gap: 1rem; }
		.regionp-stage { position: relative; min-height: 320px; border: 1px solid var(--stroke); border-radius: var(--radius-sm, 8px); overflow: hidden; background: var(--surface-2, #0d0d0d); }
		.regionp-canvas { display: block; width: 100%; height: 100%; min-height: 320px; aspect-ratio: 4 / 3; touch-action: none; cursor: grab; }
		.regionp-canvas[data-mode='brush'] { cursor: crosshair; }
		.regionp-canvas[data-mode='part'] { cursor: pointer; }
		.regionp-canvas:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
		.regionp-overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6rem; padding: 1rem; text-align: center; background: var(--scrim, rgba(10,10,10,.72)); color: var(--on-scrim, var(--ink)); font-size: var(--text-sm, 0.85rem); transition: opacity .2s ease; }
		.regionp-overlay[hidden] { display: none; }
		.regionp-skeleton { width: 56%; height: 56%; border-radius: 12px; background: linear-gradient(100deg, rgba(255,255,255,.04) 30%, rgba(255,255,255,.10) 50%, rgba(255,255,255,.04) 70%); background-size: 300% 100%; animation: regionp-shimmer 1.4s linear infinite; }
		.regionp-overlay[data-state='error'] .regionp-skeleton { display: none; }
		.regionp-overlay[data-state='error'] .regionp-overlay-text { color: var(--danger); max-width: 40ch; }
		@keyframes regionp-shimmer { to { background-position: -150% 0; } }
		.regionp-compare { position: absolute; top: 0.6rem; left: 0.6rem; display: inline-flex; background: var(--scrim, rgba(10,10,10,.72)); border-radius: 999px; padding: 2px; }
		.regionp-compare button, .regionp-modes button {
			border: 0; background: transparent; color: var(--ink-dim); font: inherit; font-size: var(--text-xs, 0.78rem);
			padding: 0.35rem 0.8rem; border-radius: 999px; cursor: pointer; transition: background .15s ease, color .15s ease;
		}
		.regionp-compare button:hover, .regionp-modes button:hover { color: var(--ink); }
		.regionp-compare button:active, .regionp-modes button:active { opacity: .75; }
		.regionp-compare button[aria-pressed='true'], .regionp-modes button[aria-pressed='true'] { background: var(--surface-3, rgba(255,255,255,.12)); color: var(--ink); }
		.regionp-compare button:focus-visible, .regionp-modes button:focus-visible, .regionp-link:focus-visible, .regionp-part:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
		.regionp-side { display: flex; flex-direction: column; gap: 0.7rem; min-width: 0; }
		.regionp-select, .regionp-work, .regionp-done, .regionp-fail { display: flex; flex-direction: column; gap: 0.6rem; }
		.regionp-modes { display: inline-flex; flex-wrap: wrap; gap: 2px; border: 1px solid var(--stroke); border-radius: 999px; padding: 2px; align-self: flex-start; }
		.regionp-size { display: flex; align-items: center; gap: 0.6rem; font-size: var(--text-xs, 0.78rem); color: var(--ink-dim); }
		.regionp-size input { flex: 1; accent-color: var(--accent); }
		.regionp-note { margin: 0; font-size: var(--text-xs, 0.76rem); color: var(--ink-dim); }
		.regionp-touch-note { display: none; }
		.regionp.is-touch .regionp-touch-note { display: block; }
		.regionp-sel-actions { display: flex; gap: 1rem; }
		.regionp-link {
			padding: 0.2rem 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: var(--text-xs, 0.78rem); cursor: pointer;
			text-decoration: underline; text-underline-offset: 3px; text-decoration-color: transparent; transition: text-decoration-color .15s ease, opacity .15s ease;
		}
		.regionp-link:hover { text-decoration-color: currentColor; }
		.regionp-link:active { opacity: .7; }
		.regionp-count { margin: 0; font-size: var(--text-xs, 0.8rem); color: var(--ink-dim); min-height: 1.2em; }
		.regionp-count[data-kind='ok'] { color: var(--ink); }
		.regionp-count[data-kind='warn'] { color: var(--warning, var(--danger)); }
		.regionp-label { font-size: var(--text-xs, 0.74rem); color: var(--ink-dim); text-transform: uppercase; letter-spacing: .04em; font-family: var(--font-mono, monospace); }
		.regionp-part-list { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.35rem; max-height: 9rem; overflow: auto; }
		.regionp-part {
			display: inline-flex; gap: 0.4rem; align-items: center; min-height: 32px; padding: 0.25rem 0.65rem;
			border: 1px solid var(--stroke); border-radius: 999px; background: transparent; color: var(--ink-dim);
			font-size: var(--text-xs, 0.75rem); cursor: pointer; transition: border-color .15s ease, color .15s ease, background .15s ease;
		}
		.regionp-part span { opacity: .7; font-family: var(--font-mono, monospace); }
		.regionp-part:hover { border-color: var(--stroke-strong, var(--ink-dim)); color: var(--ink); }
		.regionp-part:active { background: var(--surface-2, rgba(255,255,255,.06)); }
		.regionp-part[aria-pressed='true'] { border-color: var(--accent); color: var(--accent); }
		.regionp-form { display: flex; flex-direction: column; gap: 0.45rem; }
		.regionp-form input {
			padding: 0.5rem 0.7rem; border: 1px solid var(--stroke); border-radius: var(--radius-sm, 8px);
			background: transparent; color: var(--ink); font-size: var(--text-sm, 0.85rem);
		}
		.regionp-form input:hover { border-color: var(--stroke-strong, var(--ink-dim)); }
		.regionp-form input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
		.regionp-go { align-self: flex-start; }
		.regionp-go:disabled { opacity: .5; cursor: not-allowed; }
		.regionp-error { margin: 0; font-size: var(--text-xs, 0.8rem); color: var(--danger); min-height: 1em; }
		.regionp-error a { color: var(--accent); }
		.regionp-work-title, .regionp-done-title, .regionp-fail-title { margin: 0; font-size: var(--text-sm, 0.88rem); }
		.regionp-elapsed { font-family: var(--font-mono, monospace); color: var(--ink-dim); margin-left: 0.4rem; }
		.regionp-stages { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.45rem; font-size: var(--text-sm, 0.85rem); }
		.regionp-stages li { display: flex; align-items: center; gap: 0.55rem; color: var(--ink-dim); }
		.regionp-stages li[data-state='active'] { color: var(--ink); }
		.regionp-stages li[data-state='done'] { color: var(--success); }
		.regionp-stages li[data-state='failed'] { color: var(--danger); }
		.regionp-dot { width: 10px; height: 10px; border-radius: 50%; border: 2px solid currentColor; flex: 0 0 auto; }
		.regionp-stages li[data-state='done'] .regionp-dot { background: currentColor; }
		.regionp-stages li[data-state='active'] .regionp-dot { border-color: var(--accent); animation: regionp-pulse 1.2s ease-in-out infinite; }
		@keyframes regionp-pulse { 50% { transform: scale(1.35); opacity: .6; } }
		.regionp-refs { display: flex; flex-wrap: wrap; gap: 0.5rem; }
		.regionp-refs figure { margin: 0; width: 88px; }
		.regionp-refs img { width: 88px; height: 88px; object-fit: contain; border: 1px solid var(--stroke); border-radius: 6px; background: #fff; }
		.regionp-refs figcaption { font-size: 0.66rem; color: var(--ink-dim); line-height: 1.2; margin-top: 0.2rem; }
		.regionp-fail-message { margin: 0; font-size: var(--text-sm, 0.85rem); }
		.regionp-done-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
		.regionp .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
		@media (max-width: 760px) { .regionp-body { grid-template-columns: 1fr; } }
		@media (prefers-reduced-motion: reduce) {
			.regionp-skeleton, .regionp-stages li[data-state='active'] .regionp-dot { animation: none; }
			.regionp-part, .regionp-link, .regionp-overlay { transition: none; }
		}
	`;
	document.head.appendChild(style);
}
