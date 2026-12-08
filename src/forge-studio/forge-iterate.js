// Iterate: conversational, versioned 3D iteration on the Forge Studio result.
//
// Describe a change and POST /api/forge-iterate decides what it is, with the
// same plan (src/shared/iterate-plan.js) this panel uses to say so BEFORE the
// request is sent, so every label is true:
//   - a surface change ("make it metallic", "less shiny") restyles the current
//     version's materials and keeps the exact shape (no geometry job),
//   - a shape change ("add wings", "bigger helmet") rebuilds from the current
//     version's prompt plus the change,
//   - More like this makes another take on the same subject with a new seed.
// The user can override the look/shape call with one click.
//
// Every result is a version with a parent. The strip shows them all, the chain
// line shows how the selected one was reached and what made it (prompt, seed,
// engine), and any version can be shown, branched from, tried again (same
// change, new seed, as a sibling) or compared side by side with another.
// Nothing is overwritten. History is kept per original model in localStorage
// under the same key the /forge panel uses (src/shared/iterate-versions.js),
// so a reload, or opening the same model on either page, keeps it.
//
// A failed step leaves the last good version on screen with a retry for that
// exact step, and each guard (same change twice, a different object, no
// language model for a surface change) answers with the action that fixes it.
//
// A shape or variation result is a real owned creation: the endpoint forwards
// this browser's x-forge-client to /api/forge. Each result is re-broadcast as
// forge:model-ready so Stylize, Optimize, Refine, Embed, AR and Remix treat the
// new version as the live model.

import { escapeHtml } from '../shared/coin-format.js';
import { planIteration } from '../shared/iterate-plan.js';
import { iterateKey, postIterate } from '../shared/iterate-request.js';
import { ensureModelViewer } from '../shared/model-viewer-loader.js';
import {
	KIND_COPY,
	IDLE_HINT,
	EMPTY_INSTRUCTION,
	NO_SUBJECT_REASON,
	versionName,
	versionLabel,
	versionKind,
	chainOf,
	inputsSummary,
	tryAgainRequest,
	failureMessage,
	recoveryFor,
	successMessage,
	loadHistory,
	saveHistory,
	restoredMessage,
} from '../shared/iterate-versions.js';

const LOCAL_ONLY_NOTE =
	'Iterate works on a saved model, and this one only exists in this tab. Save it or generate it on three.ws, then describe your change.';
const isTabLocal = (url) => typeof url === 'string' && url.startsWith('blob:');

const resultPanel = document.getElementById('state-result');
const viewer = document.getElementById('viewer');
const viewerShell = document.getElementById('viewer-shell');

if (resultPanel && viewer) {
	// Reuse the forge anonymous client id (set by forge.js) so an iteration is
	// attributed to the same owner as the model it started from.
	const CLIENT_HEADERS = (() => {
		try {
			const id = localStorage.getItem('forge:cid');
			return id ? { 'x-forge-client': id } : {};
		} catch {
			return {};
		}
	})();

	injectStyles();
	const ui = injectPanel();

	let originalGlbUrl = '';
	let originalPrompt = '';
	let currentGlbUrl = '';
	let lineage = null; // immutable version array from the last response
	let activeIndex = -1;
	let modeOverride = null; // null (auto), 'look' or 'shape'
	let busy = false;
	let runToken = 0;
	let elapsedTimer = null;

	const activeVersion = () => (Array.isArray(lineage) ? lineage[activeIndex] : null);
	const activePrompt = () => activeVersion()?.prompt || originalPrompt;

	function setStatus(text, kind = '') {
		ui.status.textContent = text || '';
		ui.status.dataset.kind = kind;
	}

	function stopElapsed() {
		if (elapsedTimer) clearInterval(elapsedTimer);
		elapsedTimer = null;
	}

	function setBusy(next) {
		busy = next;
		ui.panel.dataset.busy = next ? 'true' : 'false';
		ui.input.disabled = next;
		ui.applyBtn.disabled = next;
		ui.againBtn.disabled = next;
		for (const b of ui.strip.querySelectorAll('button')) b.disabled = next;
		renderMore();
	}

	// A real cross-fade, not a pop: the current model stays visible (dimmed)
	// until the next one has loaded or failed, never a blank or frozen frame.
	function crossfadeViewer(url) {
		viewerShell?.classList.add('is-loading');
		viewer.style.transition = 'opacity .22s ease';
		const restore = () => {
			viewer.style.opacity = '1';
			viewerShell?.classList.remove('is-loading');
		};
		viewer.addEventListener('load', restore, { once: true });
		viewer.addEventListener('error', restore, { once: true });
		viewer.style.opacity = '0.35';
		viewer.setAttribute('src', url);
	}

	function showDownload(url) {
		ui.downloadLink.href = url;
		ui.downloadLink.hidden = !url || url === originalGlbUrl;
	}

	// ── versions ────────────────────────────────────────────────────────────

	function renderVersions() {
		const hasHistory = Array.isArray(lineage) && lineage.length > 1;
		ui.history.hidden = !hasHistory;
		ui.strip.innerHTML = '';
		if (!hasHistory) return;
		lineage.forEach((v, i) => {
			const kind = versionKind(v);
			const from = i > 0 && Number.isInteger(v.parentIndex) ? `, from ${versionName(v.parentIndex)}` : '';
			const chip = document.createElement('button');
			chip.type = 'button';
			chip.className = 'iterate-chip';
			chip.dataset.index = String(i);
			chip.setAttribute('aria-pressed', String(i === activeIndex));
			chip.title = versionLabel(v) + from;
			chip.disabled = busy;
			chip.innerHTML = `<span>${versionName(i)}</span>${kind ? `<span class="iterate-kind iterate-kind--${kind}">${KIND_COPY[kind].badge}</span>` : ''}`;
			chip.addEventListener('click', () => jumpTo(i));
			ui.strip.appendChild(chip);
		});
		const v = activeVersion();
		ui.chain.innerHTML = chainOf(lineage, activeIndex)
			.map((c) => `<span>${escapeHtml(versionName(c.index))}${c.index ? `: ${escapeHtml(versionLabel(c))}` : ''}</span>`)
			.join('<span class="iterate-chain-sep" aria-hidden="true">›</span>');
		ui.inputs.textContent = inputsSummary(v);
		ui.againBtn.hidden = !(v && v.index > 0);
		ui.againBtn.title = v?.index
			? `Run "${versionLabel(v)}" again from ${versionName(v.parentIndex)} with a new seed, next to ${versionName(v.index)}`
			: '';
	}

	function renderMore() {
		const prompt = activePrompt();
		ui.moreBtn.disabled = busy || !prompt || isTabLocal(currentGlbUrl);
		ui.moreBtn.title = prompt
			? 'Another take on the same subject with a new seed. Lands as a new version here.'
			: NO_SUBJECT_REASON;
	}

	// An instant, no-network swap: history is immutable, so this only moves the
	// pointer. A change applied from an earlier version starts a branch.
	function jumpTo(index) {
		if (busy || !lineage?.[index] || index === activeIndex) return;
		activeIndex = index;
		const v = lineage[index];
		currentGlbUrl = v.glbUrl;
		crossfadeViewer(v.glbUrl);
		showDownload(v.glbUrl);
		renderVersions();
		renderMore();
		renderHint();
		saveHistory(originalGlbUrl, lineage, activeIndex);
		clearRecover();
		setStatus(
			index === lineage.length - 1
				? `Showing ${versionName(index)}. Describe another change to keep going.`
				: `Showing ${versionName(index)}. A change from here starts a new branch; later versions stay in the strip.`,
		);
	}

	// ── hint and mode override ──────────────────────────────────────────────

	function renderHint() {
		const text = ui.input.value.trim();
		const plan = text
			? planIteration({
					instruction: text,
					mode: modeOverride || 'auto',
					parentInstruction: activeVersion()?.instruction || null,
					parentPrompt: activePrompt(),
				})
			: null;
		if (!plan?.ok) {
			ui.hintText.textContent = text ? '' : IDLE_HINT;
			ui.modeToggle.hidden = true;
			return;
		}
		ui.hintText.textContent = KIND_COPY[plan.kind].hint;
		ui.modeToggle.hidden = false;
		ui.modeToggle.textContent = plan.kind === 'look' ? 'Rebuild the shape instead' : 'Change the surface only';
		ui.modeToggle.dataset.target = plan.kind === 'look' ? 'shape' : 'look';
	}

	ui.modeToggle.addEventListener('click', () => {
		modeOverride = ui.modeToggle.dataset.target === 'shape' ? 'shape' : 'look';
		renderHint();
		ui.input.focus();
	});

	// ── recovery ────────────────────────────────────────────────────────────

	function clearRecover() {
		ui.recover.innerHTML = '';
		ui.recover.hidden = true;
	}

	function offerRecover(res, data, request) {
		const materialsBtn = document.getElementById('forge-materials-btn');
		const handlers = {
			generate: () => document.dispatchEvent(new CustomEvent('forge:run-prompt', { detail: { prompt: data.suggested_prompt } })),
			anyway: () => send({ ...request, allowNewSubject: true }),
			again: tryAgain,
			rebuild: () => send({ ...request, mode: 'shape' }),
			materials: () => materialsBtn?.click(),
			retry: () => send(request),
		};
		const actions = recoveryFor(res.status, data, { active: activeVersion(), hasMaterials: Boolean(materialsBtn) });
		ui.recover.innerHTML = '';
		for (const a of actions) {
			const el = document.createElement('button');
			el.type = 'button';
			el.className = a.primary ? 'btn' : 'btn btn-ghost';
			el.textContent = a.label;
			el.addEventListener('click', handlers[a.id]);
			ui.recover.appendChild(el);
		}
		ui.recover.hidden = actions.length === 0;
	}

	// ── run ─────────────────────────────────────────────────────────────────

	function request({ instruction = '', mode = 'auto', parentIndex = activeIndex, allowNewSubject = false }) {
		return { instruction, mode, parentIndex, allowNewSubject };
	}

	async function send(req) {
		if (busy) return;
		const parent = Array.isArray(lineage) ? lineage[req.parentIndex] : null;
		const glbUrl = parent?.glbUrl || currentGlbUrl;
		if (!glbUrl || isTabLocal(glbUrl)) {
			setStatus(LOCAL_ONLY_NOTE, 'error');
			return;
		}
		const kind =
			req.mode === 'variation'
				? 'variation'
				: planIteration({ instruction: req.instruction, mode: req.mode, allowNewSubject: true }).kind || 'shape';
		const token = ++runToken;
		clearRecover();
		setBusy(true);
		const started = Date.now();
		const tick = () =>
			setStatus(`${KIND_COPY[kind].busy}, ${Math.round((Date.now() - started) / 1000)} s. Your current version stays on screen.`, 'busy');
		tick();
		stopElapsed();
		elapsedTimer = setInterval(tick, 1000);
		try {
			const { res, data } = await postIterate({
				key: iterateKey(req),
				headers: CLIENT_HEADERS,
				isCurrent: () => token === runToken,
				body: {
					glb_url: glbUrl,
					instruction: req.instruction || undefined,
					mode: req.mode,
					parent_prompt: parent?.prompt || originalPrompt,
					parent_lineage: Array.isArray(lineage) ? lineage : undefined,
					parent_index: Array.isArray(lineage) && req.parentIndex >= 0 ? req.parentIndex : undefined,
					...(req.allowNewSubject ? { allow_new_subject: true } : {}),
				},
			});
			if (token !== runToken) return;
			stopElapsed();
			if (!res.ok || !data.glbUrl) {
				setStatus(failureMessage(res.status, data), 'error');
				offerRecover(res, data, req);
				return;
			}
			lineage = Array.isArray(data.lineage) ? data.lineage : lineage;
			activeIndex = Number.isInteger(data.activeIndex) ? data.activeIndex : (lineage?.length || 1) - 1;
			currentGlbUrl = data.glbUrl;
			crossfadeViewer(data.glbUrl);
			showDownload(data.glbUrl);
			ui.input.value = '';
			modeOverride = null;
			renderVersions();
			renderHint();
			saveHistory(originalGlbUrl, lineage, activeIndex);
			setStatus(successMessage(data.kind, activeIndex), 'done');
			// Hand the new version to every other result-panel tool as the live
			// model. Our own listener ignores it (it is already in the lineage).
			document.dispatchEvent(
				new CustomEvent('forge:model-ready', {
					detail: {
						glbUrl: data.glbUrl,
						label: versionLabel(activeVersion()),
						prompt: data.prompt,
						creationId: data.creationId ?? null,
					},
				}),
			);
		} catch {
			if (token !== runToken) return;
			setStatus('Network hiccup. Your current version is unchanged.', 'error');
			offerRecover({ status: 0 }, {}, req);
		} finally {
			if (token === runToken) {
				stopElapsed();
				setBusy(false);
			}
		}
	}

	function tryAgain() {
		const req = tryAgainRequest(activeVersion());
		if (req) send(req);
	}

	function submitInstruction() {
		if (busy) return;
		const text = ui.input.value.trim();
		if (!text) {
			setStatus(EMPTY_INSTRUCTION, 'error');
			ui.input.focus();
			return;
		}
		send(request({ instruction: text, mode: modeOverride || 'auto' }));
	}

	ui.input.addEventListener('input', () => {
		if (!ui.input.value.trim()) modeOverride = null;
		renderHint();
	});
	ui.input.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			submitInstruction();
		}
	});
	ui.applyBtn.addEventListener('click', submitInstruction);
	ui.againBtn.addEventListener('click', tryAgain);
	ui.moreBtn.addEventListener('click', () => send(request({ mode: 'variation', allowNewSubject: true })));

	// Other result tools can ask for an iteration so it lands in this history.
	document.addEventListener('forge:iterate-request', (e) => {
		const mode = e.detail?.mode;
		if (!['variation', 'look', 'shape'].includes(mode)) return;
		if (busy) {
			setStatus('One change at a time: wait for the current one to finish.', 'error');
			return;
		}
		send(request({ instruction: typeof e.detail.instruction === 'string' ? e.detail.instruction : '', mode, allowNewSubject: true }));
	});

	// ── compare ─────────────────────────────────────────────────────────────

	let syncing = false;
	function syncCamera(from, to) {
		if (syncing || typeof from.getCameraOrbit !== 'function') return;
		syncing = true;
		const o = from.getCameraOrbit();
		to.cameraOrbit = `${o.theta}rad ${o.phi}rad ${o.radius}m`;
		requestAnimationFrame(() => {
			syncing = false;
		});
	}
	ui.viewA.addEventListener('camera-change', () => syncCamera(ui.viewA, ui.viewB));
	ui.viewB.addEventListener('camera-change', () => syncCamera(ui.viewB, ui.viewA));

	function fillCompareSelect(select, selected) {
		select.innerHTML = lineage
			.map((v, i) => `<option value="${i}"${i === selected ? ' selected' : ''}>${escapeHtml(`${versionName(i)}: ${versionLabel(v)}`)}</option>`)
			.join('');
	}

	function showCompared() {
		const a = lineage?.[Number(ui.compareA.value)];
		const b = lineage?.[Number(ui.compareB.value)];
		if (a) ui.viewA.setAttribute('src', a.glbUrl);
		if (b) ui.viewB.setAttribute('src', b.glbUrl);
	}

	ui.compareOpen.addEventListener('click', async () => {
		if (!Array.isArray(lineage) || lineage.length < 2) return;
		const v = activeVersion();
		const other = v && Number.isInteger(v.parentIndex) ? v.parentIndex : activeIndex === 0 ? 1 : 0;
		fillCompareSelect(ui.compareA, other);
		fillCompareSelect(ui.compareB, activeIndex);
		ui.compare.hidden = false;
		showCompared();
		ui.compareA.focus();
		ui.compareNote.textContent = 'Loading the 3D viewer…';
		try {
			await ensureModelViewer();
			ui.compareNote.textContent = 'Drag either model: both turn together.';
		} catch (err) {
			ui.compareNote.textContent = err?.message || 'The 3D viewer could not load. Reload the page to compare.';
		}
	});
	ui.compareA.addEventListener('change', showCompared);
	ui.compareB.addEventListener('change', showCompared);
	function closeCompare() {
		ui.compare.hidden = true;
		ui.compareOpen.focus();
	}
	ui.compareClose.addEventListener('click', closeCompare);
	ui.compare.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') closeCompare();
	});

	// ── source tracking ─────────────────────────────────────────────────────

	function onNewSource(detail) {
		const glbUrl = detail?.glbUrl;
		if (!glbUrl) return;
		const prompt = typeof detail.prompt === 'string' ? detail.prompt.trim() : '';
		// Our own result echoed back, or a version already in this history.
		if (glbUrl === currentGlbUrl || lineage?.some((v) => v.glbUrl === glbUrl)) {
			if (glbUrl === originalGlbUrl && prompt && !originalPrompt) {
				originalPrompt = prompt;
				renderMore();
			}
			return;
		}
		originalGlbUrl = glbUrl;
		originalPrompt = prompt;
		currentGlbUrl = glbUrl;
		lineage = loadHistory(glbUrl);
		// Reopening a model starts on the model that was opened; every later
		// version is one tap away in the strip.
		activeIndex = lineage ? 0 : -1;
		if (!originalPrompt && lineage?.[0]?.prompt) originalPrompt = lineage[0].prompt;
		runToken++;
		stopElapsed();
		modeOverride = null;
		ui.input.value = '';
		ui.compare.hidden = true;
		clearRecover();
		showDownload('');
		setBusy(false);
		renderVersions();
		renderHint();
		setStatus(lineage ? restoredMessage(lineage) : '');
		ui.panel.hidden = false;
	}

	document.addEventListener('forge:model-ready', (e) => onNewSource(e.detail));
	if (viewer.getAttribute('src')) {
		onNewSource({ glbUrl: viewer.getAttribute('src'), prompt: '' });
	}

	// ── markup + styles (self-contained so the panel survives template edits) ──

	function injectPanel() {
		const el = document.createElement('section');
		el.className = 'iterate-panel';
		el.id = 'iterate-panel';
		el.dataset.busy = 'false';
		el.hidden = true;
		el.setAttribute('aria-labelledby', 'iterate-title');
		el.innerHTML = `
			<div class="iterate-head">
				<h3 id="iterate-title">Iterate <span class="iterate-badge">Free</span></h3>
				<p class="iterate-sub">
					Describe a change. Colours and materials restyle this exact shape; new parts or
					proportions rebuild it. Every result is a new version with its parent recorded,
					and nothing overwrites a version you have.
				</p>
			</div>
			<div class="iterate-history" id="iterate-history" hidden>
				<div class="iterate-strip" id="iterate-strip" role="group" aria-label="Version history"></div>
				<p class="iterate-chain" id="iterate-chain"></p>
				<p class="iterate-inputs" id="iterate-inputs"></p>
				<div class="iterate-links">
					<button type="button" class="iterate-link" id="iterate-again" hidden>Try again</button>
					<button type="button" class="iterate-link" id="iterate-compare-open">Compare versions</button>
				</div>
			</div>
			<div class="iterate-row">
				<input
					type="text"
					id="iterate-input"
					class="iterate-input"
					placeholder='e.g. "make it metallic", "bigger helmet", "add wings"'
					maxlength="500"
					autocomplete="off"
					aria-label="Describe the change to make"
					aria-describedby="iterate-hint"
				/>
				<button class="btn" type="button" id="iterate-apply">Apply</button>
				<button class="btn btn-ghost" type="button" id="iterate-more">More like this</button>
			</div>
			<div class="iterate-hint" id="iterate-hint" aria-live="polite">
				<span id="iterate-hint-text">${escapeHtml(IDLE_HINT)}</span>
				<button type="button" class="iterate-link" id="iterate-mode-toggle" hidden></button>
			</div>
			<div class="iterate-status" id="iterate-status" role="status" aria-live="polite"></div>
			<div class="iterate-recover" id="iterate-recover" hidden></div>
			<div class="iterate-compare" id="iterate-compare" role="region" aria-label="Compare two versions" hidden>
				<div class="iterate-compare-head">
					<strong>Compare versions</strong>
					<button type="button" class="iterate-link" id="iterate-compare-close" aria-label="Close comparison">Close</button>
				</div>
				<div class="iterate-compare-grid">
					<figure class="iterate-compare-cell">
						<label><span class="iterate-sr">Left version</span><select id="iterate-compare-a"></select></label>
						<model-viewer id="iterate-compare-view-a" camera-controls interaction-prompt="none" shadow-intensity="1" exposure="1.5" tone-mapping="aces"></model-viewer>
					</figure>
					<figure class="iterate-compare-cell">
						<label><span class="iterate-sr">Right version</span><select id="iterate-compare-b"></select></label>
						<model-viewer id="iterate-compare-view-b" camera-controls interaction-prompt="none" shadow-intensity="1" exposure="1.5" tone-mapping="aces"></model-viewer>
					</figure>
				</div>
				<p class="iterate-compare-note" id="iterate-compare-note">Drag either model: both turn together.</p>
			</div>
			<div class="iterate-foot">
				<a class="btn btn-ghost" id="iterate-download" download hidden>Download this version</a>
			</div>
		`;
		// Sits above Stylize/Optimize/Refine: talking to the model is the primary
		// interaction, the mesh-cleanup tools are secondary polish.
		const anchor = document.getElementById('stylize-panel');
		if (anchor && anchor.parentElement === resultPanel) anchor.before(el);
		else resultPanel.appendChild(el);
		const q = (id) => el.querySelector(`#${id}`);
		return {
			panel: el,
			history: q('iterate-history'),
			strip: q('iterate-strip'),
			chain: q('iterate-chain'),
			inputs: q('iterate-inputs'),
			againBtn: q('iterate-again'),
			compareOpen: q('iterate-compare-open'),
			input: q('iterate-input'),
			applyBtn: q('iterate-apply'),
			moreBtn: q('iterate-more'),
			hintText: q('iterate-hint-text'),
			modeToggle: q('iterate-mode-toggle'),
			status: q('iterate-status'),
			recover: q('iterate-recover'),
			compare: q('iterate-compare'),
			compareA: q('iterate-compare-a'),
			compareB: q('iterate-compare-b'),
			viewA: q('iterate-compare-view-a'),
			viewB: q('iterate-compare-view-b'),
			compareNote: q('iterate-compare-note'),
			compareClose: q('iterate-compare-close'),
			downloadLink: q('iterate-download'),
		};
	}

	function injectStyles() {
		if (document.getElementById('iterate-panel-styles')) return;
		const style = document.createElement('style');
		style.id = 'iterate-panel-styles';
		style.textContent = `
			.iterate-panel { margin-top: var(--space-lg, 24px); padding-top: var(--space-md, 16px); border-top: 1px solid var(--stroke, rgba(255,255,255,.08)); }
			.iterate-panel[hidden], .iterate-panel [hidden] { display: none !important; }
			.iterate-panel[data-busy="true"] .iterate-row { opacity: .75; }
			.iterate-head h3 { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin:0 0 4px; font-family: var(--font-display, inherit); font-size: var(--text-lg, 1.1rem); color: var(--ink, #fff); }
			.iterate-badge { font-family: var(--font-mono, monospace); font-size: 10px; letter-spacing:.04em; text-transform:uppercase; color: var(--accent, #7c9cff); background: var(--accent-soft, rgba(124,156,255,.12)); border:1px solid var(--stroke, rgba(255,255,255,.1)); border-radius: 999px; padding: 2px 8px; }
			.iterate-sub { margin:0 0 var(--space-md,16px); font-size: var(--text-sm, .85rem); color: var(--ink-dim, #9aa); line-height: var(--leading-normal, 1.5); max-width: 62ch; }
			.iterate-history { margin-bottom: var(--space-md, 14px); }
			.iterate-strip { display:flex; gap: var(--space-xs, 6px); flex-wrap: wrap; }
			.iterate-chip { display:inline-flex; align-items:center; gap:6px; min-height: 32px; padding: 4px 10px; font-size: var(--text-xs, .72rem); border-radius: 999px; border: 1px solid var(--stroke, rgba(255,255,255,.1)); background: var(--surface-1, rgba(255,255,255,.03)); color: var(--ink-dim, #9aa); cursor: pointer; transition: border-color .15s, background .15s, color .15s; }
			.iterate-chip:hover:not(:disabled) { border-color: var(--stroke-strong, rgba(255,255,255,.25)); color: var(--ink, #fff); }
			.iterate-chip:active:not(:disabled) { background: var(--surface-2, rgba(255,255,255,.07)); }
			.iterate-chip[aria-pressed="true"] { border-color: var(--accent, #7c9cff); background: var(--accent-soft, rgba(124,156,255,.12)); color: var(--ink, #fff); }
			.iterate-chip:disabled { opacity: .5; cursor: progress; }
			.iterate-kind { font-size: 9.5px; letter-spacing: .05em; text-transform: uppercase; padding: 0 6px; border-radius: 999px; border: 1px solid currentColor; opacity: .8; }
			.iterate-chain { display:flex; flex-wrap:wrap; align-items:center; gap:5px; margin: 10px 0 2px; font-size: var(--text-xs, .78rem); color: var(--ink, #fff); }
			.iterate-chain-sep { color: var(--ink-dim, #9aa); }
			.iterate-inputs { margin: 0; font-size: var(--text-xs, .74rem); color: var(--ink-dim, #9aa); overflow-wrap: anywhere; }
			.iterate-inputs:empty { display: none; }
			.iterate-links { display:flex; flex-wrap:wrap; gap: 16px; margin-top: 6px; }
			.iterate-link { padding: 3px 0; border: 0; background: none; color: var(--accent, #7c9cff); font: inherit; font-size: var(--text-xs, .78rem); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: transparent; transition: text-decoration-color .15s, opacity .15s; }
			.iterate-link:hover:not(:disabled) { text-decoration-color: currentColor; }
			.iterate-link:active:not(:disabled) { opacity: .7; }
			.iterate-link:disabled { opacity: .5; cursor: progress; }
			.iterate-row { display:flex; gap: var(--space-sm, 10px); flex-wrap: wrap; }
			.iterate-input { flex: 1 1 240px; min-width: 0; padding: var(--space-sm,10px) var(--space-md,14px); background: var(--surface-1, rgba(255,255,255,.03)); border:1px solid var(--stroke, rgba(255,255,255,.1)); border-radius: var(--radius-md, 10px); color: var(--ink, #fff); font-size: var(--text-sm, .9rem); transition: border-color .15s; }
			.iterate-input:hover:not(:disabled) { border-color: var(--stroke-strong, rgba(255,255,255,.25)); }
			.iterate-input:focus-visible, .iterate-chip:focus-visible, .iterate-link:focus-visible, .iterate-compare select:focus-visible { outline: 2px solid var(--accent, #7c9cff); outline-offset: 2px; }
			.iterate-input:disabled { opacity: .6; }
			.iterate-row .btn:disabled { opacity: .5; cursor: not-allowed; }
			.iterate-panel[data-busy="true"] .iterate-row .btn:disabled { cursor: progress; }
			.iterate-hint { display:flex; flex-wrap:wrap; align-items:baseline; gap: 4px 10px; margin-top: 8px; font-size: var(--text-xs, .78rem); color: var(--ink-dim, #9aa); min-height: 1.2em; }
			.iterate-status { margin-top: var(--space-sm,10px); font-size: var(--text-xs,.78rem); min-height: 1.2em; color: var(--ink-dim,#9aa); }
			.iterate-status[data-kind="busy"] { color: var(--accent, #7c9cff); }
			.iterate-status[data-kind="done"] { color: var(--success, #5fd38a); }
			.iterate-status[data-kind="error"] { color: var(--danger, #ff6b6b); }
			.iterate-recover { display:flex; flex-wrap:wrap; gap: 8px; margin-top: 8px; }
			.iterate-compare { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--stroke, rgba(255,255,255,.08)); }
			.iterate-compare-head { display:flex; justify-content:space-between; align-items:center; margin-bottom: 8px; font-size: var(--text-sm, .85rem); color: var(--ink, #fff); }
			.iterate-compare-grid { display:grid; grid-template-columns: 1fr 1fr; gap: 10px; }
			.iterate-compare-cell { margin:0; display:flex; flex-direction:column; gap:6px; min-width:0; }
			.iterate-compare select { width:100%; padding: 6px 8px; border: 1px solid var(--stroke, rgba(255,255,255,.1)); border-radius: var(--radius-md, 10px); background: var(--surface-2, #15171c); color: var(--ink, #fff); font-size: var(--text-xs, .78rem); }
			.iterate-compare select:hover { border-color: var(--stroke-strong, rgba(255,255,255,.25)); }
			.iterate-compare model-viewer { width:100%; aspect-ratio: 1 / 1; border: 1px solid var(--stroke, rgba(255,255,255,.1)); border-radius: var(--radius-md, 10px); background: var(--surface-1, rgba(255,255,255,.03)); }
			.iterate-compare-note { margin: 8px 0 0; font-size: var(--text-xs, .74rem); color: var(--ink-dim, #9aa); }
			.iterate-foot { margin-top: var(--space-sm, 8px); }
			.iterate-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip: rect(0 0 0 0); white-space:nowrap; }
			@media (max-width: 560px) { .iterate-compare-grid { grid-template-columns: 1fr; } .iterate-row .btn { flex: 1 1 auto; } }
			@media (prefers-reduced-motion: reduce) { .iterate-chip, .iterate-link, .iterate-input { transition: none; } }
		`;
		document.head.appendChild(style);
	}
}
